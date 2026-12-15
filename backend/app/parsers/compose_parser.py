from collections import defaultdict, deque
import difflib
import re
from typing import Any
import yaml
from app.models.graph import ArchEdge, ArchNode, ArchitectureGraph, NodeConfig, NodeKind
from app.models.simulation import ComposeExportResponse


def infer_node_kind(name: str, image: str = "") -> NodeKind:
    """Infer architecture node role from Docker Compose service name and image."""
    text = f"{name} {image}".lower()
    if any(k in text for k in ("postgres", "mysql", "mongo", "mariadb", "sqlite", "cockroach")):
        return "database"
    if any(k in text for k in ("redis", "memcached", "dragonfly", "valkey")):
        return "cache"
    if any(k in text for k in ("rabbitmq", "kafka", "nats", "sqs", "bullmq")):
        return "queue"
    if any(k in text for k in ("nginx", "traefik", "caddy", "haproxy", "envoy", "gateway")):
        return "load_balancer"
    if any(k in text for k in ("ratelimit", "rate-limit", "rate_limit", "throttle")):
        return "rate_limiter"
    if any(k in text for k in ("worker", "celery", "sidekiq", "consumer")):
        return "worker"
    if any(k in text for k in ("openai", "anthropic", "ollama", "vllm", "llm")):
        return "external_ai"
    if any(k in text for k in ("stripe", "twilio", "sendgrid", "webhook")):
        return "external_api"
    return "api_service"


def _default_config_for_kind(kind: NodeKind, is_public: bool, replicas: int = 1) -> NodeConfig:
    if kind == "internet":
        return NodeConfig(max_rps=100_000, latency_ms=5, is_public=True, has_auth=False, replicas=1)
    if kind == "load_balancer":
        return NodeConfig(max_rps=2500, latency_ms=4, is_public=is_public, has_auth=False, replicas=replicas)
    if kind == "rate_limiter":
        return NodeConfig(max_rps=900, latency_ms=3, is_public=is_public, has_auth=True, has_rate_limit=True, replicas=replicas)
    if kind == "database":
        return NodeConfig(max_rps=350, latency_ms=18, is_public=is_public, has_auth=True, replicas=replicas)
    if kind == "cache":
        return NodeConfig(max_rps=2000, latency_ms=2, is_public=is_public, has_auth=True, replicas=replicas)
    if kind == "queue":
        return NodeConfig(max_rps=1500, latency_ms=5, is_public=False, has_auth=True, replicas=replicas)
    if kind == "worker":
        return NodeConfig(max_rps=300, latency_ms=120, is_public=False, has_auth=True, replicas=replicas)
    if kind == "external_ai":
        return NodeConfig(
            max_rps=180,
            latency_ms=850,
            cost_per_1k_calls=18.0,
            is_public=False,
            has_auth=True,
            replicas=1,
        )
    if kind == "external_api":
        return NodeConfig(
            max_rps=400,
            latency_ms=240,
            cost_per_1k_calls=1.5,
            is_public=False,
            has_auth=True,
            replicas=1,
        )
    return NodeConfig(
        max_rps=500,
        latency_ms=25,
        is_public=is_public,
        has_auth=not is_public,
        has_rate_limit=False,
        replicas=replicas,
    )


def _extract_env_dict(env_raw: Any) -> dict[str, str]:
    parsed: dict[str, str] = {}
    if isinstance(env_raw, dict):
        for k, v in env_raw.items():
            parsed[str(k).upper()] = str(v) if v is not None else ""
    elif isinstance(env_raw, list):
        for item in env_raw:
            raw = str(item)
            if "=" in raw:
                k, v = raw.split("=", 1)
                parsed[k.strip().upper()] = v.strip()
            else:
                parsed[raw.strip().upper()] = ""
    return parsed


def _extract_env_text(env_raw: Any) -> str:
    if isinstance(env_raw, dict):
        return " ".join(f"{k}={v}" for k, v in env_raw.items()).lower()
    if isinstance(env_raw, list):
        return " ".join(str(item) for item in env_raw).lower()
    return str(env_raw or "").lower()


def _extract_replicas(svc_cfg: dict[str, Any]) -> int:
    deploy = svc_cfg.get("deploy")
    if isinstance(deploy, dict):
        rep = deploy.get("replicas")
        if isinstance(rep, int) and not isinstance(rep, bool):
            return max(1, rep)
    scale = svc_cfg.get("scale")
    if isinstance(scale, int) and not isinstance(scale, bool):
        return max(1, scale)
    return 1


_MAX_YAML_CHARS = 256_000
_MAX_YAML_NODES = 5000


def _check_yaml_expansion(root: yaml.Node) -> None:
    """Reject YAML anchor/alias DAG bombs in O(|V|+|E|) time via memoized node weight."""
    weights: dict[int, int] = {}
    visiting: set[int] = set()

    def _weight(node: yaml.Node) -> int:
        nid = id(node)
        if nid in visiting:
            raise yaml.YAMLError("Cyclic YAML alias structure is not allowed.")
        if nid in weights:
            return weights[nid]
        visiting.add(nid)
        total = 1
        if isinstance(node, yaml.SequenceNode):
            for item in node.value:
                total += _weight(item)
                if total > _MAX_YAML_NODES:
                    raise yaml.YAMLError("YAML expanded node count exceeds safety limit (5000).")
        elif isinstance(node, yaml.MappingNode):
            for k_node, v_node in node.value:
                total += _weight(k_node) + _weight(v_node)
                if total > _MAX_YAML_NODES:
                    raise yaml.YAMLError("YAML expanded node count exceeds safety limit (5000).")
        visiting.remove(nid)
        weights[nid] = total
        return total

    _weight(root)


def _safe_load_bounded(yaml_text: str) -> Any:
    if len(yaml_text) > _MAX_YAML_CHARS:
        raise ValueError("YAML payload exceeds 256 KB maximum size.")
    loader = yaml.SafeLoader(yaml_text)
    try:
        node = loader.get_single_node()
        if node is None:
            return None
        _check_yaml_expansion(node)
        return loader.construct_document(node)
    finally:
        loader.dispose()


def _env_safe_key(target: str) -> str:
    cleaned = re.sub(r"[^A-Z0-9_]", "_", target.upper()).strip("_")
    return cleaned or "SERVICE"


def _layout_nodes_by_depth(nodes: list[ArchNode], edges: list[ArchEdge]) -> None:
    adj: dict[str, list[str]] = defaultdict(list)
    for edge in edges:
        adj[edge.source].append(edge.target)

    depth: dict[str, int] = {}
    queue: deque[str] = deque()
    for node in nodes:
        if node.kind == "internet":
            depth[node.id] = 0
            queue.append(node.id)

    visits = 0
    max_visits = max(len(nodes) * 6, 200)
    while queue and visits < max_visits:
        curr = queue.popleft()
        visits += 1
        for nxt in adj.get(curr, []):
            candidate = depth[curr] + 1
            if nxt not in depth or (candidate > depth[nxt] and candidate <= len(nodes)):
                depth[nxt] = candidate
                queue.append(nxt)

    layers: dict[int, list[ArchNode]] = defaultdict(list)
    for node in nodes:
        node_depth = depth.get(node.id, 1 if node.kind != "internet" else 0)
        layers[node_depth].append(node)

    for col, col_nodes in sorted(layers.items()):
        total_height = (len(col_nodes) - 1) * 175
        start_y = 240 - total_height / 2
        for idx, node in enumerate(col_nodes):
            node.x = float(40 + col * 360)
            node.y = float(round(start_y + idx * 175, 1))


def parse_compose_to_graph(yaml_text: str, name: str | None = None) -> ArchitectureGraph:
    """Parse a docker-compose.yml payload into a positioned ArchitectureGraph."""
    try:
        data = _safe_load_bounded(yaml_text)
    except yaml.YAMLError as exc:
        raise ValueError(f"Invalid YAML syntax: {exc}") from exc

    if not isinstance(data, dict) or not isinstance(data.get("services"), dict) or not data["services"]:
        raise ValueError("docker-compose YAML must define a non-empty 'services' mapping.")

    services: dict[Any, Any] = data["services"]
    raw_services_by_key: dict[str, Any] = {str(k): v for k, v in services.items()}
    nodes: list[ArchNode] = [
        ArchNode(
            id="internet",
            label="Public Internet",
            kind="internet",
            config=_default_config_for_kind("internet", is_public=True),
        )
    ]
    edges: list[ArchEdge] = []
    seen_nodes: set[str] = {"internet"}
    ai_consumers: list[str] = []
    env_maps: dict[str, dict[str, str]] = {}

    def _next_service_id(raw_name: str) -> str:
        candidate = f"{raw_name}-service" if raw_name in seen_nodes else raw_name
        suffix = 2
        while candidate in seen_nodes:
            candidate = f"{raw_name}-{suffix}"
            suffix += 1
        return candidate

    svc_id_map: dict[str, str] = {}
    for svc_name, raw_cfg in services.items():
        svc_key = str(svc_name)
        svc_id = _next_service_id(svc_key)
        svc_id_map[svc_key] = svc_id
        svc_cfg = raw_cfg if isinstance(raw_cfg, dict) else {}
        image = str(svc_cfg.get("image", ""))
        ports = svc_cfg.get("ports") or []
        is_public = bool(ports)
        kind = infer_node_kind(svc_key, image)
        replicas = _extract_replicas(svc_cfg)
        env_raw = svc_cfg.get("environment")
        env_text = _extract_env_text(env_raw)
        env_dict = _extract_env_dict(env_raw)
        env_maps[svc_key] = env_dict

        config = _default_config_for_kind(kind, is_public=is_public, replicas=replicas)
        if env_dict.get("AUTH_REQUIRED", "").lower() == "false" or env_dict.get("DISABLE_AUTH", "").lower() == "true":
            config.has_auth = False
        elif "REQUIRE_AUTH" in env_dict:
            config.has_auth = env_dict["REQUIRE_AUTH"].lower() in ("true", "1", "yes")
        if "RATE_LIMIT_RPS" in env_dict:
            config.has_rate_limit = True
            try:
                config.max_rps = max(1, int(env_dict["RATE_LIMIT_RPS"]))
            except ValueError:
                pass

        nodes.append(
            ArchNode(
                id=svc_id,
                label=svc_key,
                kind=kind,
                config=config,
            )
        )
        seen_nodes.add(svc_id)

        if is_public:
            public_edge_kind = "sync_http"
            if kind == "database":
                public_edge_kind = "db_query"
            elif kind == "cache":
                public_edge_kind = "cache_lookup"
            edges.append(
                ArchEdge(
                    id=f"internet->{svc_id}",
                    source="internet",
                    target=svc_id,
                    kind=public_edge_kind,
                    timeout_ms=None,
                )
            )

        if kind == "api_service" and any(token in env_text for token in ("openai", "anthropic", "llm", "gemini")):
            ai_consumers.append(svc_key)

    def _timeout_from_env(source: str, target: str) -> int | None:
        key = f"{target.upper().replace('-', '_')}_TIMEOUT_MS"
        raw_val = env_maps.get(source, {}).get(key, "").strip()
        if raw_val and raw_val.isascii() and raw_val.isdigit():
            try:
                return max(50, int(raw_val))
            except ValueError:
                return None
        return None

    seen_edges: set[str] = {e.id for e in edges}

    for svc_name, raw_cfg in services.items():
        svc_key = str(svc_name)
        src_id = svc_id_map[svc_key]
        svc_cfg = raw_cfg if isinstance(raw_cfg, dict) else {}
        depends_on = svc_cfg.get("depends_on") or []
        if isinstance(depends_on, dict):
            raw_deps = [str(k) for k in depends_on.keys()]
        elif isinstance(depends_on, list):
            raw_deps = [str(d) for d in depends_on]
        else:
            raw_deps = []
        dep_names = list(dict.fromkeys(raw_deps))
        for dep in dep_names:
            if dep in svc_id_map and dep != svc_key:
                dst_id = svc_id_map[dep]
                dep_raw = raw_services_by_key.get(dep)
                dep_cfg = dep_raw if isinstance(dep_raw, dict) else {}
                dep_kind = infer_node_kind(dep, str(dep_cfg.get("image", "")))
                edge_kind = "sync_http"
                if dep_kind == "database":
                    edge_kind = "db_query"
                elif dep_kind == "cache":
                    edge_kind = "cache_lookup"
                elif dep_kind == "queue":
                    edge_kind = "async_queue"

                edge_id = f"{src_id}->{dst_id}"
                if edge_id not in seen_edges:
                    seen_edges.add(edge_id)
                    edges.append(
                        ArchEdge(
                            id=edge_id,
                            source=src_id,
                            target=dst_id,
                            kind=edge_kind,
                            timeout_ms=_timeout_from_env(svc_key, dep),
                        )
                    )

    if ai_consumers:
        ai_target_id = svc_id_map.get("openai-llm", "openai-llm")
        if ai_target_id not in seen_nodes:
            nodes.append(
                ArchNode(
                    id=ai_target_id,
                    label="OpenAI API",
                    kind="external_ai",
                    config=_default_config_for_kind("external_ai", is_public=False),
                )
            )
            seen_nodes.add(ai_target_id)
        for caller_key in ai_consumers:
            caller_id = svc_id_map[caller_key]
            edge_id = f"{caller_id}->{ai_target_id}"
            if edge_id not in seen_edges:
                seen_edges.add(edge_id)
                edges.append(
                    ArchEdge(
                        id=edge_id,
                        source=caller_id,
                        target=ai_target_id,
                        kind="sync_http",
                        timeout_ms=_timeout_from_env(caller_key, ai_target_id),
                    )
                )

    _layout_nodes_by_depth(nodes, edges)
    return ArchitectureGraph(
        name=name or "Imported Compose Stack",
        nodes=nodes,
        edges=edges,
    )


def _default_image_for_kind(kind: NodeKind) -> str:
    return {
        "load_balancer": "nginx:1.27-alpine",
        "rate_limiter": "ghcr.io/chaos-architect/edge-rate-limiter:1.0",
        "api_service": "python:3.14-slim",
        "worker": "python:3.14-slim",
        "queue": "rabbitmq:3.13-management-alpine",
        "cache": "redis:7.4-alpine",
        "database": "postgres:16-alpine",
    }.get(kind, "alpine:3.20")


def _default_port_for_kind(kind: NodeKind) -> str | None:
    return {
        "load_balancer": "80:80",
        "rate_limiter": "8080:8080",
        "api_service": "8000:8000",
    }.get(kind)


def _preserve_env_map(env_raw: Any) -> dict[str, str]:
    """Preserve original environment variable names and values from dict or list."""
    parsed: dict[str, str] = {}
    if isinstance(env_raw, dict):
        for k, v in env_raw.items():
            parsed[str(k)] = "" if v is None else str(v)
    elif isinstance(env_raw, list):
        for item in env_raw:
            raw = str(item)
            if "=" in raw:
                k, v = raw.split("=", 1)
                parsed[k.strip()] = v.strip()
            else:
                parsed[raw.strip()] = ""
    return parsed


def graph_to_compose_yaml(
    graph: ArchitectureGraph,
    hardened: bool = True,
    original_services: dict[str, Any] | None = None,
) -> str:
    """Serialize an ArchitectureGraph back into a docker-compose.yml document."""
    node_map = {n.id: n for n in graph.nodes}
    outgoing: dict[str, list[ArchEdge]] = defaultdict(list)
    for edge in graph.edges:
        outgoing[edge.source].append(edge)

    orig_map = {str(k): v for k, v in original_services.items()} if isinstance(original_services, dict) else {}
    services: dict[str, Any] = {}
    for node in graph.nodes:
        if node.kind == "internet":
            continue
        if node.kind in ("external_ai", "external_api") and node.id not in orig_map and node.label not in orig_map:
            continue

        raw_orig = orig_map.get(node.id) or orig_map.get(node.label)
        orig_svc = raw_orig if isinstance(raw_orig, dict) else {}

        svc: dict[str, Any] = {}
        if "build" in orig_svc:
            svc["build"] = orig_svc["build"]
        if "image" in orig_svc:
            svc["image"] = orig_svc["image"]
        elif "build" not in orig_svc:
            svc["image"] = _default_image_for_kind(node.kind)
        for passthrough_key in ("command", "entrypoint", "volumes", "working_dir"):
            if passthrough_key in orig_svc:
                svc[passthrough_key] = orig_svc[passthrough_key]
        svc["restart"] = orig_svc.get("restart", "unless-stopped")

        if node.config.is_public:
            port_mapping = orig_svc.get("ports") or _default_port_for_kind(node.kind)
            if isinstance(port_mapping, list):
                svc["ports"] = port_mapping
            elif port_mapping:
                svc["ports"] = [port_mapping]
            elif node.kind == "database":
                svc["ports"] = ["5432:5432"]
            elif node.kind == "cache":
                svc["ports"] = ["6379:6379"]

        deps = list(
            dict.fromkeys(
                edge.target
                for edge in outgoing.get(node.id, [])
                if edge.target in node_map
                and node_map[edge.target].kind != "internet"
                and (
                    node_map[edge.target].kind not in ("external_ai", "external_api")
                    or edge.target in orig_map
                    or node_map[edge.target].label in orig_map
                )
            )
        )
        if deps:
            svc["depends_on"] = deps

        env: dict[str, str] = _preserve_env_map(orig_svc.get("environment"))
        if node.config.has_auth:
            env.pop("AUTH_REQUIRED", None)
            env.pop("DISABLE_AUTH", None)
            env["REQUIRE_AUTH"] = "true"
        if node.config.has_rate_limit or node.kind == "rate_limiter":
            env["RATE_LIMIT_RPS"] = str(node.config.max_rps)
        for edge in outgoing.get(node.id, []):
            if edge.timeout_ms is not None:
                safe_key = _env_safe_key(edge.target)
                env[f"{safe_key}_TIMEOUT_MS"] = str(edge.timeout_ms)
        if env:
            svc["environment"] = env

        if node.config.replicas > 1:
            deploy_cfg = dict(orig_svc["deploy"]) if isinstance(orig_svc.get("deploy"), dict) else {}
            deploy_cfg["replicas"] = node.config.replicas
            svc["deploy"] = deploy_cfg

        if hardened and node.kind in ("api_service", "database", "cache", "rate_limiter", "load_balancer", "worker", "queue"):
            if node.config.is_public:
                svc["networks"] = ["public_edge", "private_mesh"]
            else:
                svc["networks"] = ["private_mesh"]

        services[node.id] = svc

    doc: dict[str, Any] = {"services": services}
    if hardened:
        doc["networks"] = {
            "public_edge": {"driver": "bridge"},
            "private_mesh": {"driver": "bridge", "internal": True},
        }

    return yaml.safe_dump(doc, sort_keys=False, default_flow_style=False)


def export_hardened_compose(
    graph: ArchitectureGraph,
    original_yaml: str | None = None,
) -> ComposeExportResponse:
    """Produce hardened docker-compose.yml and unified diff against baseline YAML."""
    original_services: dict[str, Any] | None = None
    if original_yaml and original_yaml.strip():
        try:
            parsed_orig = _safe_load_bounded(original_yaml)
            if isinstance(parsed_orig, dict) and isinstance(parsed_orig.get("services"), dict):
                original_services = {str(k): v for k, v in parsed_orig["services"].items()}
        except (yaml.YAMLError, ValueError):
            original_services = None

    hardened_yaml = graph_to_compose_yaml(graph, hardened=True, original_services=original_services)
    baseline_yaml = original_yaml.strip() + "\n" if original_yaml and original_yaml.strip() else graph_to_compose_yaml(graph, hardened=False)

    diff_lines = list(
        difflib.unified_diff(
            baseline_yaml.splitlines(keepends=True),
            hardened_yaml.splitlines(keepends=True),
            fromfile="docker-compose.before.yml",
            tofile="docker-compose.hardened.yml",
        )
    )
    unified_diff = "".join(diff_lines) if diff_lines else "# No configuration changes detected.\n"

    changes_summary: list[str] = []
    for node in graph.nodes:
        if node.kind in ("database", "cache") and not node.config.is_public:
            changes_summary.append(f"Isolated '{node.label}' on internal 'private_mesh' network with no public host ports.")
        if node.kind == "rate_limiter" or node.config.has_rate_limit:
            changes_summary.append(f"Enforced {node.config.max_rps} RPS rate limit on '{node.label}'.")
        if node.config.replicas > 1:
            changes_summary.append(f"Scaled '{node.label}' to {node.config.replicas} replicas.")
    for edge in graph.edges:
        if edge.timeout_ms is not None:
            changes_summary.append(f"Bounded '{edge.source} -> {edge.target}' call timeout to {edge.timeout_ms}ms.")

    if not changes_summary:
        changes_summary.append("Generated isolated bridge networks and restart policies.")

    return ComposeExportResponse(
        hardened_yaml=hardened_yaml,
        unified_diff=unified_diff,
        changes_summary=changes_summary,
    )
