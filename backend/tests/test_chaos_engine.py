import pytest
from app.engine.chaos_engine import run_chaos_simulation
from app.engine.graph_analyzer import analyze_structure
from app.engine.scoring import compute_resilience_score
from app.models.graph import ArchEdge, ArchNode, ArchitectureGraph, NodeConfig


def _build_fragile_stack() -> ArchitectureGraph:
    return ArchitectureGraph(
        name="Fragile Stack",
        nodes=[
            ArchNode(id="internet", label="Internet", kind="internet", config=NodeConfig(is_public=True, max_rps=100_000)),
            ArchNode(id="api", label="FastAPI", kind="api_service", config=NodeConfig(max_rps=400, is_public=True, has_auth=False, replicas=1)),
            ArchNode(id="cache", label="Redis", kind="cache", config=NodeConfig(max_rps=1500, replicas=1)),
            ArchNode(id="db", label="Postgres", kind="database", config=NodeConfig(max_rps=300, replicas=1)),
            ArchNode(id="ai", label="OpenAI", kind="external_ai", config=NodeConfig(max_rps=300, cost_per_1k_calls=18.0, replicas=1)),
        ],
        edges=[
            ArchEdge(id="internet->api", source="internet", target="api", kind="sync_http"),
            ArchEdge(id="api->cache", source="api", target="cache", kind="cache_lookup", timeout_ms=200),
            ArchEdge(id="api->db", source="api", target="db", kind="db_query"),
            ArchEdge(id="api->ai", source="api", target="ai", kind="sync_http", timeout_ms=None),
        ],
    )


@pytest.mark.asyncio
async def test_kill_cache_causes_4x_db_stampede():
    graph = _build_fragile_stack()
    ticks = [
        t async for t in run_chaos_simulation(graph, scenario="kill_cache", base_rps=200, step_delay_s=0)
    ]
    assert len(ticks) == 8
    assert ticks[0].metrics["db"].incoming_rps == 200.0
    assert ticks[1].metrics["cache"].status == "crashed"
    assert ticks[1].metrics["db"].incoming_rps == 800.0
    assert ticks[1].metrics["db"].status == "crashed"


@pytest.mark.asyncio
async def test_external_hang_cascades_without_timeout_and_stays_isolated_with_timeout():
    fragile = _build_fragile_stack()
    fragile_ticks = [
        t async for t in run_chaos_simulation(fragile, scenario="external_hang", base_rps=100, step_delay_s=0)
    ]
    assert fragile_ticks[1].metrics["ai"].status == "crashed"
    assert fragile_ticks[1].metrics["api"].status == "crashed"
    assert "no timeout" in (fragile_ticks[1].metrics["api"].reason or "")

    hardened = _build_fragile_stack()
    for edge in hardened.edges:
        if edge.id == "api->ai":
            edge.timeout_ms = 5000
    hardened_ticks = [
        t async for t in run_chaos_simulation(hardened, scenario="external_hang", base_rps=100, step_delay_s=0)
    ]
    assert hardened_ticks[1].metrics["ai"].status == "crashed"
    assert hardened_ticks[1].metrics["api"].status == "degraded"
    assert "5000ms timeout" in (hardened_ticks[1].metrics["api"].reason or "")


@pytest.mark.asyncio
async def test_rate_limiter_and_replicas_protect_under_traffic_spike():
    fragile = _build_fragile_stack()
    fragile_findings = analyze_structure(fragile)
    fragile_ticks = [
        t async for t in run_chaos_simulation(fragile, scenario="traffic_spike", base_rps=200, step_delay_s=0)
    ]
    fragile_score = compute_resilience_score(fragile, fragile_findings, fragile_ticks)
    assert fragile_ticks[-1].metrics["api"].status == "crashed"

    hardened = ArchitectureGraph(
        name="Hardened Stack",
        nodes=[
            ArchNode(id="internet", label="Internet", kind="internet", config=NodeConfig(is_public=True, max_rps=100_000)),
            ArchNode(id="rl", label="Rate Limiter", kind="rate_limiter", config=NodeConfig(max_rps=250, is_public=True, has_rate_limit=True, replicas=2)),
            ArchNode(id="api", label="FastAPI", kind="api_service", config=NodeConfig(max_rps=400, is_public=True, has_auth=True, has_rate_limit=True, replicas=3)),
            ArchNode(id="cache", label="Redis", kind="cache", config=NodeConfig(max_rps=1500, replicas=2)),
            ArchNode(id="db", label="Postgres", kind="database", config=NodeConfig(max_rps=300, replicas=3)),
            ArchNode(id="ai", label="OpenAI", kind="external_ai", config=NodeConfig(max_rps=450, cost_per_1k_calls=18.0, replicas=2)),
        ],
        edges=[
            ArchEdge(id="internet->rl", source="internet", target="rl", kind="sync_http", timeout_ms=2000),
            ArchEdge(id="rl->api", source="rl", target="api", kind="sync_http", timeout_ms=3000),
            ArchEdge(id="api->cache", source="api", target="cache", kind="cache_lookup", timeout_ms=200),
            ArchEdge(id="api->db", source="api", target="db", kind="db_query"),
            ArchEdge(id="api->ai", source="api", target="ai", kind="sync_http", timeout_ms=5000),
        ],
    )
    hardened_findings = analyze_structure(hardened)
    hardened_ticks = [
        t async for t in run_chaos_simulation(hardened, scenario="traffic_spike", base_rps=200, step_delay_s=0)
    ]
    hardened_score = compute_resilience_score(hardened, hardened_findings, hardened_ticks)

    assert all(m.status == "healthy" for m in hardened_ticks[-1].metrics.values())
    assert hardened_score >= 90
    assert hardened_score > fragile_score + 40


@pytest.mark.asyncio
async def test_retry_storm_amplifies_load_and_target_node_id_crashes_node():
    graph = ArchitectureGraph(
        name="No Internet Root + Retries",
        nodes=[
            ArchNode(id="api", label="API", kind="api_service", config=NodeConfig(max_rps=500, is_public=True, replicas=1)),
            ArchNode(id="worker", label="Worker", kind="worker", config=NodeConfig(max_rps=150, replicas=1)),
        ],
        edges=[
            ArchEdge(id="api->worker", source="api", target="worker", kind="sync_http", timeout_ms=1000, retries=3),
        ],
    )
    ticks = [
        t async for t in run_chaos_simulation(graph, scenario="traffic_spike", base_rps=120, step_delay_s=0)
    ]
    # Root entry node received baseline traffic even without an explicit internet node
    assert ticks[0].metrics["api"].incoming_rps > 0
    # Once worker degrades/crashes, retries=3 amplifies forwarded RPS on subsequent tick
    assert ticks[2].metrics["worker"].incoming_rps > ticks[2].metrics["api"].incoming_rps

    targeted = [
        t async for t in run_chaos_simulation(
            graph, scenario="kill_cache", base_rps=50, target_node_id="worker", step_delay_s=0
        )
    ]
    assert targeted[0].metrics["worker"].status == "healthy"
    assert targeted[1].metrics["worker"].status == "crashed"
    assert targeted[1].metrics["api"].status == "degraded"


@pytest.mark.asyncio
async def test_cyclic_graph_and_secondary_internet_node_simulate_cleanly():
    graph = ArchitectureGraph(
        name="Cyclic Stack",
        nodes=[
            ArchNode(id="internet-1", label="Secondary Ingress", kind="internet", config=NodeConfig(is_public=True)),
            ArchNode(id="api", label="API", kind="api_service", config=NodeConfig(max_rps=500, is_public=True, replicas=1)),
            ArchNode(id="worker", label="Worker", kind="worker", config=NodeConfig(max_rps=500, replicas=1)),
        ],
        edges=[
            ArchEdge(id="internet-1->api", source="internet-1", target="api", kind="sync_http"),
            ArchEdge(id="api->worker", source="api", target="worker", kind="sync_http", timeout_ms=1000),
            ArchEdge(id="worker->api", source="worker", target="api", kind="sync_http", timeout_ms=1000),
        ],
    )
    ticks = [
        t async for t in run_chaos_simulation(graph, scenario="traffic_spike", base_rps=100, step_delay_s=0)
    ]
    assert len(ticks) == 8
    assert ticks[0].metrics["api"].incoming_rps > 0
    assert ticks[0].metrics["worker"].incoming_rps > 0


@pytest.mark.asyncio
async def test_pure_cycle_without_internet_and_high_multiplier_no_overflow():
    graph = ArchitectureGraph(
        name="Pure Cycle",
        nodes=[
            ArchNode(id="a", label="A", kind="api_service", config=NodeConfig(max_rps=500, is_public=True, replicas=1)),
            ArchNode(id="b", label="B", kind="worker", config=NodeConfig(max_rps=500, replicas=1)),
        ],
        edges=[
            ArchEdge(id="a->b", source="a", target="b", kind="sync_http", timeout_ms=1000, traffic_multiplier=999.0),
            ArchEdge(id="b->a", source="b", target="a", kind="sync_http", timeout_ms=1000, traffic_multiplier=999.0),
        ],
    )
    ticks = [
        t async for t in run_chaos_simulation(graph, scenario="traffic_spike", base_rps=50000, step_delay_s=0)
    ]
    assert len(ticks) == 8
    assert ticks[0].metrics["a"].incoming_rps > 0
    assert ticks[-1].metrics["b"].incoming_rps <= 1_000_000_000.0

