from collections import defaultdict, deque
import difflib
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

    while queue:
        curr = queue.popleft()
        for nxt in adj.get(curr, []):
            candidate = depth[curr] + 1
            if nxt not in depth or candidate > depth[nxt]:
                if candidate <= len(nodes):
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
        data = yaml.safe_load(yaml_text)
    except yaml.YAMLError as exc:
        raise ValueError(f"Invalid YAML syntax: {exc}") from exc

    if not isinstance(data, dict) or not isinstance(data.get("services"), dict) or not data["services"]:
        raise ValueError("docker-compose YAML must define a non-empty 'services' mapping.")

    services: dict[str, Any] = data["services"]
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

    for svc_name, raw_cfg in services.items():
        svc_cfg = raw_cfg if isinstance(raw_cfg, dict) else {}
        image = str(svc_cfg.get("image", ""))
        ports = svc_cfg.get("ports") or []
        is_public = bool(ports)
        kind = infer_node_kind(svc_name, image)
        replicas = _extract_replicas(svc_cfg)
        env_raw = svc_cfg.get("environment")
        env_text = _extract_env_text(env_raw)
        env_dict = _extract_env_dict(env_raw)
        env_maps[svc_name] = env_dict

        config = _default_config_for_kind(kind, is_public=is_public, replicas=replicas)
        if env_dict.get("AUTH_REQUIRED", "").lower() == "false" or env_dict.get("DISABLE_AUTH", "").lower() == "true":
            config.has_auth = False
        if "RATE_LIMIT_RPS" in env_dict:
            config.has_rate_limit = True
            try:
                config.max_rps = max(1, int(env_dict["RATE_LIMIT_RPS"]))
            except ValueError:
                pass

        nodes.append(
            ArchNode(
                id=svc_name,
                label=svc_name,
                kind=kind,
                config=config,
            )
        )
        seen_nodes.add(svc_name)

        if is_public:
            public_edge_kind = "sync_http"
            if kind == "database":
                public_edge_kind = "db_query"
            elif kind == "cache":
                public_edge_kind = "cache_lookup"
            edges.append(
                ArchEdge(
                    id=f"internet->{svc_name}",
                    source="internet",
                    target=svc_name,
                    kind=public_edge_kind,
                    timeout_ms=None,
                )
            )

        if kind == "api_service" and any(token in env_text for token in ("openai", "anthropic", "llm", "gemini")):
            ai_consumers.append(svc_name)

    def _timeout_from_env(source: str, target: str) -> int | None:
        key = f"{target.upper().replace('-', '_')}_TIMEOUT_MS"
        raw_val = env_maps.get(source, {}).get(key)
        if raw_val and raw_val.isdigit():
            return max(50, int(raw_val))
        return None

    for svc_name, raw_cfg in services.items():
        svc_cfg = raw_cfg if isinstance(raw_cfg, dict) else {}
        depends_on = svc_cfg.get("depends_on") or []
        if isinstance(depends_on, dict):
            dep_names = list(depends_on.keys())
        elif isinstance(depends_on, list):
            dep_names = [str(d) for d in depends_on]
        else:
            dep_names = []
        for dep in dep_names:
            if dep in services:
                dep_kind = infer_node_kind(dep, str((services[dep] or {}).get("image", "")))
                edge_kind = "sync_http"
                if dep_kind == "database":
                    edge_kind = "db_query"
                elif dep_kind == "cache":
                    edge_kind = "cache_lookup"
                elif dep_kind == "queue":
                    edge_kind = "async_queue"

                edges.append(
                    ArchEdge(
                        id=f"{svc_name}->{dep}",
                        source=svc_name,
                        target=dep,
                        kind=edge_kind,
                        timeout_ms=_timeout_from_env(svc_name, dep),
                    )
                )

    if ai_consumers and "openai-llm" not in seen_nodes:
        nodes.append(
            ArchNode(
                id="openai-llm",
                label="OpenAI API",
                kind="external_ai",
                config=_default_config_for_kind("external_ai", is_public=False),
            )
        )
        for caller in ai_consumers:
            edges.append(
                ArchEdge(
                    id=f"{caller}->openai-llm",
                    source=caller,
                    target="openai-llm",
                    kind="sync_http",
                    timeout_ms=_timeout_from_env(caller, "openai-llm"),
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


def graph_to_compose_yaml(graph: ArchitectureGraph, hardened: bool = True) -> str:
    """Serialize an ArchitectureGraph back into a docker-compose.yml document."""
    node_map = {n.id: n for n in graph.nodes}
    outgoing: dict[str, list[ArchEdge]] = defaultdict(list)
    for edge in graph.edges:
        outgoing[edge.source].append(edge)

    services: dict[str, Any] = {}
    for node in graph.nodes:
        if node.kind in ("internet", "external_ai", "external_api"):
            continue

        svc: dict[str, Any] = {
            "image": _default_image_for_kind(node.kind),
            "restart": "unless-stopped",
        }

        if node.config.is_public:
            port_mapping = _default_port_for_kind(node.kind)
            if port_mapping:
                svc["ports"] = [port_mapping]
            elif node.kind == "database":
                svc["ports"] = ["5432:5432"]
            elif node.kind == "cache":
                svc["ports"] = ["6379:6379"]

        deps = [
            edge.target
            for edge in outgoing.get(node.id, [])
            if edge.target in node_map and node_map[edge.target].kind not in ("internet", "external_ai", "external_api")
        ]
        if deps:
            svc["depends_on"] = deps

        env: dict[str, str] = {}
        if node.config.has_auth:
            env["REQUIRE_AUTH"] = "true"
        if node.config.has_rate_limit or node.kind == "rate_limiter":
            env["RATE_LIMIT_RPS"] = str(node.config.max_rps)
        for edge in outgoing.get(node.id, []):
            if edge.timeout_ms is not None:
                safe_key = edge.target.upper().replace("-", "_")
                env[f"{safe_key}_TIMEOUT_MS"] = str(edge.timeout_ms)
        if env:
            svc["environment"] = env

        if node.config.replicas > 1:
            svc["deploy"] = {"replicas": node.config.replicas}

        if hardened and node.kind in ("api_service", "database", "cache", "rate_limiter", "load_balancer"):
            svc["networks"] = ["public_edge" if node.config.is_public else "private_mesh"]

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
    hardened_yaml = graph_to_compose_yaml(graph, hardened=True)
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
