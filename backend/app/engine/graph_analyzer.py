import networkx as nx
from app.models.graph import ArchitectureGraph
from app.models.simulation import Finding


def build_nx_graph(graph: ArchitectureGraph) -> nx.MultiDiGraph:
    """Convert an ArchitectureGraph into a NetworkX MultiDiGraph."""
    g = nx.MultiDiGraph()
    for node in graph.nodes:
        g.add_node(node.id, spec=node)
    for edge in graph.edges:
        if edge.source in g and edge.target in g:
            g.add_edge(edge.source, edge.target, spec=edge)
    return g


def _has_upstream_public_ingress(g: nx.MultiDiGraph, node_map: dict, node_id: str) -> bool:
    """Return True when internet/public ingress reaches node_id through unauthenticated hops."""
    if node_id not in g:
        return False
    visited = {node_id}
    stack = list(g.predecessors(node_id))
    while stack:
        curr = stack.pop()
        if curr in visited:
            continue
        visited.add(curr)
        curr_node = node_map.get(curr)
        if not curr_node:
            continue
        if curr_node.kind == "internet":
            return True
        if curr_node.kind == "load_balancer" and not curr_node.config.has_auth:
            if curr_node.config.is_public:
                return True
            stack.extend(g.predecessors(curr))
    return False


def _has_upstream_rate_limiter(g: nx.MultiDiGraph, node_map: dict, node_id: str) -> bool:
    if node_id not in g:
        return False
    visited = set()
    stack = list(g.predecessors(node_id))
    while stack:
        curr = stack.pop()
        if curr in visited:
            continue
        visited.add(curr)
        curr_node = node_map.get(curr)
        if curr_node and (curr_node.kind == "rate_limiter" or curr_node.config.has_rate_limit):
            return True
        stack.extend(g.predecessors(curr))
    return False


def analyze_structure(graph: ArchitectureGraph) -> list[Finding]:
    """Run deterministic NetworkX structural security and reliability rules."""
    g = build_nx_graph(graph)
    findings: list[Finding] = []
    node_map = {n.id: n for n in graph.nodes}
    internet_ids = [n.id for n in graph.nodes if n.kind == "internet"]

    def _direct_internet_edges(target_id: str) -> list[str]:
        return [
            e.id
            for e in graph.edges
            if e.target == target_id and e.source in node_map and node_map[e.source].kind == "internet"
        ]

    # Rule 1: Directly exposed database or cache
    for node in graph.nodes:
        direct_edge_ids = _direct_internet_edges(node.id)
        if node.kind in ("database", "cache") and (node.config.is_public or direct_edge_ids):
            findings.append(
                Finding(
                    id=f"exposed-{node.id}",
                    severity="critical",
                    title=f"{node.label} is directly exposed to the Internet",
                    description="Databases and caches must remain on private networks behind an authenticated API or gateway.",
                    affected_node_ids=[node.id],
                    affected_edge_ids=direct_edge_ids,
                )
            )

    # Rule 2: Public API service without rate limiting
    for node in graph.nodes:
        is_internet_facing = node.config.is_public or _has_upstream_public_ingress(g, node_map, node.id)
        if node.kind == "api_service" and is_internet_facing and not node.config.has_rate_limit:
            if not _has_upstream_rate_limiter(g, node_map, node.id):
                findings.append(
                    Finding(
                        id=f"no-ratelimit-{node.id}",
                        severity="high",
                        title=f"No rate limiting protecting {node.label}",
                        description="A bot flood or retry storm can exhaust service workers or amplify downstream AI and database spend.",
                        affected_node_ids=[node.id],
                    )
                )

    # Rule 3: Unbounded synchronous HTTP edges (missing timeout -> cascading hang)
    for edge in graph.edges:
        target = node_map.get(edge.target)
        source = node_map.get(edge.source)
        if (
            edge.kind == "sync_http"
            and edge.timeout_ms is None
            and target is not None
            and source is not None
            and source.kind != "internet"
            and target.kind in ("external_ai", "external_api", "api_service", "worker")
        ):
            findings.append(
                Finding(
                    id=f"no-timeout-{edge.id}",
                    severity="high",
                    title=f"Unbounded synchronous call from {source.label} to {target.label}",
                    description="Without an explicit timeout_ms, a downstream hang blocks caller threads indefinitely and cascades upstream.",
                    affected_node_ids=[edge.source, edge.target],
                    affected_edge_ids=[edge.id],
                )
            )

    # Rule 4: Unauthenticated public service reaching sensitive data or paid AI APIs
    for node in graph.nodes:
        is_internet_facing = node.config.is_public or _has_upstream_public_ingress(g, node_map, node.id)
        if node.kind == "api_service" and is_internet_facing and not node.config.has_auth:
            reachable = nx.descendants(g, node.id) if node.id in g else set()
            sensitive = [
                nid
                for nid in reachable
                if nid in node_map and node_map[nid].kind in ("database", "external_ai", "external_api")
            ]
            if sensitive:
                findings.append(
                    Finding(
                        id=f"unauth-path-{node.id}",
                        severity="high",
                        title=f"Unauthenticated public access on {node.label}",
                        description="Anonymous traffic can trigger expensive AI/API calls or query sensitive downstream stores without verification.",
                        affected_node_ids=[node.id, *sensitive],
                    )
                )

    # Rule 5: Single Point of Failure (articulation points or single-replica primary databases)
    root_ids = internet_ids or [n.id for n in graph.nodes if n.config.is_public]
    if root_ids:
        undirected = nx.Graph(g)
        cut_vertices = set(nx.articulation_points(undirected))
        reachable = set(root_ids) | set().union(*(nx.descendants(g, rid) for rid in root_ids if rid in g))
        spof_candidates = {
            nid
            for nid in reachable
            if (nid in cut_vertices)
            or (
                nid in node_map
                and node_map[nid].kind in ("database", "api_service", "load_balancer")
            )
        }
        for node_id in sorted(spof_candidates):
            node = node_map.get(node_id)
            if node and node.kind not in ("internet", "external_ai", "external_api") and node.config.replicas == 1:
                findings.append(
                    Finding(
                        id=f"spof-{node.id}",
                        severity="medium",
                        title=f"{node.label} is a Single Point of Failure (1 replica)",
                        description="Crashing or overloading this single-replica node impacts service availability.",
                        affected_node_ids=[node.id],
                    )
                )

    # Rule 6: Synchronous heavy AI calls without async queue decoupling
    for edge in graph.edges:
        target = node_map.get(edge.target)
        source = node_map.get(edge.source)
        if (
            edge.kind == "sync_http"
            and target
            and target.kind == "external_ai"
            and source
            and source.kind != "worker"
            and edge.timeout_ms is None
        ):
            findings.append(
                Finding(
                    id=f"sync-ai-{edge.id}",
                    severity="medium",
                    title=f"Synchronous AI dependency ({source.label} -> {target.label})",
                    description="Long-latency LLM inference on the request path ties up HTTP workers under burst traffic.",
                    affected_node_ids=[edge.source, edge.target],
                    affected_edge_ids=[edge.id],
                )
            )

    return findings
