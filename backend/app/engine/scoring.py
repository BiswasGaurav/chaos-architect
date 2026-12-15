from app.models.graph import ArchitectureGraph
from app.models.simulation import Finding, SimulationTick

_SEVERITY_PENALTY = {
    "critical": 18,
    "high": 11,
    "medium": 6,
    "low": 3,
}


def compute_resilience_score(
    graph: ArchitectureGraph,
    findings: list[Finding],
    ticks: list[SimulationTick],
) -> int:
    """Compute a deterministic 0-100 resilience score from topology and simulation trace."""
    score = 100.0

    for finding in findings:
        score -= _SEVERITY_PENALTY.get(finding.severity, 5)

    node_map = {n.id: n for n in graph.nodes}
    internet_ids = {n.id for n in graph.nodes if n.kind == "internet"}
    non_internet_nodes = [n for n in graph.nodes if n.kind != "internet"]
    denom = max(len(non_internet_nodes), 1)

    if ticks:
        peak_crashed = max(
            sum(1 for nid, m in t.metrics.items() if nid not in internet_ids and m.status == "crashed")
            for t in ticks
        )
        peak_degraded = max(
            sum(1 for nid, m in t.metrics.items() if nid not in internet_ids and m.status == "degraded")
            for t in ticks
        )
        score -= (peak_crashed / denom) * 38.0
        score -= (peak_degraded / denom) * 14.0

    # Defense credit for explicit resilience controls
    has_rl = any(n.kind == "rate_limiter" or n.config.has_rate_limit for n in non_internet_nodes)
    has_queue = any(n.kind == "queue" for n in non_internet_nodes)
    all_sync_bounded = all(
        e.timeout_ms is not None
        for e in graph.edges
        if e.kind == "sync_http" and e.source in node_map and node_map[e.source].kind != "internet"
    )
    if has_rl:
        score += 4.0
    if has_queue:
        score += 4.0
    if all_sync_bounded and graph.edges:
        score += 4.0

    return int(max(5, min(100, round(score))))
