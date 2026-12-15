import asyncio
from collections import deque
from collections.abc import AsyncIterator
import math
import networkx as nx
from app.engine.graph_analyzer import build_nx_graph
from app.models.graph import ArchitectureGraph
from app.models.simulation import (
    EdgeTickMetric,
    EdgeTrafficStatus,
    HealthStatus,
    NodeTickMetric,
    ScenarioType,
    SimulationTick,
)


_MAX_SIMULATED_RPS = 1_000_000_000.0


def _clamp_rps(value: float) -> float:
    if not math.isfinite(value):
        return _MAX_SIMULATED_RPS
    return min(max(0.0, value), _MAX_SIMULATED_RPS)


def _scenario_multiplier(scenario: ScenarioType, tick: int) -> float:
    if scenario == "traffic_spike":
        return 1.0 + tick * 1.15
    if scenario == "cost_abuse":
        return 1.0 + tick * 0.95
    if scenario == "security_red_team":
        return 1.0 + tick * 0.75
    return 1.0


async def run_chaos_simulation(
    graph: ArchitectureGraph,
    scenario: ScenarioType,
    base_rps: int = 200,
    target_node_id: str | None = None,
    step_delay_s: float = 0.22,
) -> AsyncIterator[SimulationTick]:
    """Execute an 8-tick discrete-event failure cascade simulation."""
    g = build_nx_graph(graph)
    node_map = {n.id: n for n in graph.nodes}

    try:
        order = list(nx.topological_sort(g))
    except nx.NetworkXUnfeasible:
        # Order cyclic graphs via BFS from ingress roots so upstream traffic still flows downstream first
        seeds = [n.id for n in graph.nodes if n.kind == "internet"] or [
            n.id for n in graph.nodes if n.config.is_public
        ]
        seen_order: set[str] = set()
        order = []
        queue: deque[str] = deque(seeds)
        while queue:
            curr = queue.popleft()
            if curr in seen_order or curr not in node_map:
                continue
            seen_order.add(curr)
            order.append(curr)
            for _, dst in g.out_edges(curr):
                if dst not in seen_order:
                    queue.append(dst)
        for n in graph.nodes:
            if n.id not in seen_order:
                order.append(n.id)

    # Track previous tick status so retries trigger storm amplification on struggling targets
    prev_status: dict[str, HealthStatus] = {}

    for tick in range(1, 9):
        multiplier = _scenario_multiplier(scenario, tick)
        internet_rps = round(base_rps * multiplier, 1)
        rps_map: dict[str, float] = {}
        internet_nodes = [n for n in graph.nodes if n.kind == "internet"]
        if internet_nodes:
            for node in internet_nodes:
                rps_map[node.id] = internet_rps
        else:
            # Fallback if user deleted the internet node: seed public/entry root nodes (including pure cycles)
            entry_nodes = (
                [n for n in graph.nodes if g.in_degree(n.id) == 0 and n.config.is_public]
                or [n for n in graph.nodes if g.in_degree(n.id) == 0]
                or [n for n in graph.nodes if n.config.is_public]
                or graph.nodes[:1]
            )
            for node in entry_nodes:
                rps_map[node.id] = internet_rps

        tick_metrics: dict[str, NodeTickMetric] = {}
        edge_metrics: dict[str, EdgeTickMetric] = {}
        edge_forwarded: dict[str, float] = {}
        crashed_caches: set[str] = {
            n.id
            for n in graph.nodes
            if n.kind == "cache"
            and (
                (scenario == "kill_cache" and tick >= 2)
                or (scenario == "security_red_team" and n.config.is_public and tick >= 2)
                or (target_node_id == n.id and tick >= 2)
            )
        }

        for node_id in order:
            node = node_map[node_id]
            in_rps = _clamp_rps(rps_map.get(node_id, 0.0))
            capacity = node.config.max_rps * node.config.replicas

            forced_crash = (
                (scenario == "kill_cache" and node.kind == "cache" and tick >= 2)
                or (scenario == "external_hang" and node.kind in ("external_ai", "external_api") and tick >= 2)
                or (scenario == "security_red_team" and node.kind in ("database", "cache") and node.config.is_public and tick >= 2)
                or (target_node_id == node_id and tick >= 2)
            )

            if node.kind == "internet":
                status: HealthStatus = "healthy"
                util = 0.0
                reason = None
            elif forced_crash:
                status = "crashed"
                util = 100.0
                if scenario == "security_red_team" and node.config.is_public:
                    reason = "Exploited via public exposure"
                else:
                    reason = f"Injected fault in '{scenario}'"
            elif node.kind == "rate_limiter":
                # Rate limiters shed excess traffic gracefully at the edge without collapsing
                shed_capacity = max(capacity * 12, 1)
                util = round(min((in_rps / shed_capacity) * 100, 100.0), 1)
                if in_rps > shed_capacity:
                    status = "degraded"
                    reason = f"Shedding extreme burst ({int(in_rps)} RPS -> capped at {capacity} RPS)"
                elif in_rps > capacity:
                    status = "healthy"
                    reason = f"Actively throttling {int(in_rps - capacity)} excess RPS"
                else:
                    status = "healthy"
                    reason = None
            else:
                util = round((in_rps / max(capacity, 1)) * 100, 1)
                if util >= 100.0:
                    status = "crashed"
                    reason = f"Overloaded: {int(in_rps)} RPS > {capacity} cap"
                elif util >= 75.0:
                    status = "degraded"
                    reason = f"High load: {util}% capacity"
                else:
                    status = "healthy"
                    reason = None

            if node.kind == "cache" and status == "crashed":
                crashed_caches.add(node_id)

            cost_per_hr = round((in_rps * 3600.0 / 1000.0) * node.config.cost_per_1k_calls, 2)
            tick_metrics[node_id] = NodeTickMetric(
                node_id=node_id,
                status=status,
                incoming_rps=round(in_rps, 1),
                utilization_pct=util,
                estimated_cost_per_hr=cost_per_hr,
                reason=reason,
            )

            # Propagate traffic downstream along outgoing edges
            caller_lost_cache = any(
                node_map.get(dst)
                and node_map[dst].kind == "cache"
                and (dst in crashed_caches or prev_status.get(dst) == "crashed")
                for _, dst in g.out_edges(node_id)
            )

            for _, dst, edge_data in g.out_edges(node_id, data=True):
                edge = edge_data["spec"]
                forwarded = in_rps * edge.traffic_multiplier

                # Abuse amplification when unauthenticated public AI traffic floods unthrottled callers
                if scenario == "cost_abuse" and not node.config.has_auth and node.kind == "api_service":
                    dst_node = node_map.get(dst)
                    if dst_node and dst_node.kind in ("external_ai", "external_api"):
                        forwarded *= 2.5

                # Retry storm amplification when target struggled on the previous tick
                if edge.retries > 0 and prev_status.get(dst) in ("degraded", "crashed"):
                    forwarded *= 1.0 + min(edge.retries, 5) * 0.5

                # Rate limiter caps outgoing spike (both dedicated node and inline node rate limit)
                if node.kind == "rate_limiter" or node.config.has_rate_limit:
                    forwarded = min(forwarded, float(capacity))

                # Queue absorbs burst smoothly for downstream workers
                if node.kind == "queue":
                    forwarded = min(forwarded, float(capacity) * 0.7)

                # Cache loss drives a 4.0x stampede directly or via caller DB queries
                if node.kind == "cache" and status == "crashed":
                    forwarded *= 4.0
                elif caller_lost_cache and edge.kind == "db_query":
                    forwarded *= 4.0

                edge_forwarded[edge.id] = round(_clamp_rps(forwarded), 1)
                rps_map[dst] = _clamp_rps(rps_map.get(dst, 0.0) + forwarded)

        # Reverse fixed-point convergence pass: propagate synchronous hangs upstream when timeout_ms is None
        changed = True
        while changed:
            changed = False
            for node_id in reversed(order):
                node = node_map[node_id]
                if node.kind == "internet" or tick_metrics[node_id].status == "crashed":
                    continue
                for _, dst, edge_data in g.out_edges(node_id, data=True):
                    edge = edge_data["spec"]
                    if (
                        edge.kind == "sync_http"
                        and edge.timeout_ms is None
                        and tick_metrics[dst].status == "crashed"
                    ):
                        tick_metrics[node_id].status = "crashed"
                        tick_metrics[node_id].utilization_pct = 100.0
                        tick_metrics[node_id].reason = f"Blocked waiting on {dst} (no timeout)"
                        changed = True
                        break
                    if (
                        edge.kind == "sync_http"
                        and edge.timeout_ms is not None
                        and tick_metrics[dst].status == "crashed"
                        and tick_metrics[node_id].status == "healthy"
                    ):
                        tick_metrics[node_id].status = "degraded"
                        tick_metrics[node_id].reason = f"Fast-failing on {dst} ({edge.timeout_ms}ms timeout)"

        # Compute edge health status from source/target metrics & throughput
        for edge in graph.edges:
            src_m = tick_metrics.get(edge.source)
            dst_m = tick_metrics.get(edge.target)
            if not src_m or not dst_m:
                continue
            edge_rps = edge_forwarded.get(edge.id, round(src_m.incoming_rps * edge.traffic_multiplier, 1))
            edge_status: EdgeTrafficStatus = "healthy"
            edge_reason: str | None = None
            if dst_m.status == "crashed" or src_m.status == "crashed":
                edge_status = "failed"
                edge_reason = dst_m.reason or src_m.reason
            elif dst_m.status == "degraded" or src_m.status == "degraded":
                edge_status = "bottleneck"
                edge_reason = dst_m.reason or src_m.reason
            edge_metrics[edge.id] = EdgeTickMetric(
                edge_id=edge.id,
                status=edge_status,
                rps=edge_rps,
                reason=edge_reason,
            )

        prev_status = {nid: m.status for nid, m in tick_metrics.items()}
        daily_cost = round(sum(m.estimated_cost_per_hr for m in tick_metrics.values()) * 24.0, 2)
        yield SimulationTick(
            tick=tick,
            total_rps=internet_rps,
            estimated_daily_cost_usd=daily_cost,
            metrics=tick_metrics,
            edge_metrics=edge_metrics,
        )
        if step_delay_s > 0:
            await asyncio.sleep(step_delay_s)
