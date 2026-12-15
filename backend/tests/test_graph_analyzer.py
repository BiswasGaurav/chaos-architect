from app.engine.graph_analyzer import analyze_structure
from app.models.graph import ArchEdge, ArchNode, ArchitectureGraph, NodeConfig


def test_analyzer_catches_exposed_db_unbounded_call_ratelimit_and_spof():
    graph = ArchitectureGraph(
        name="Vulnerable Stack",
        nodes=[
            ArchNode(id="internet", label="Internet", kind="internet", config=NodeConfig(is_public=True, max_rps=100_000)),
            ArchNode(id="api", label="API", kind="api_service", config=NodeConfig(is_public=True, has_auth=False, has_rate_limit=False, replicas=1)),
            ArchNode(id="db", label="Postgres", kind="database", config=NodeConfig(is_public=True, replicas=1)),
            ArchNode(id="ai", label="OpenAI", kind="external_ai", config=NodeConfig(replicas=1)),
        ],
        edges=[
            ArchEdge(id="internet->api", source="internet", target="api", kind="sync_http"),
            ArchEdge(id="api->db", source="api", target="db", kind="db_query"),
            ArchEdge(id="api->ai", source="api", target="ai", kind="sync_http", timeout_ms=None),
        ],
    )

    findings = analyze_structure(graph)
    ids = {f.id for f in findings}

    assert "exposed-db" in ids
    assert "no-ratelimit-api" in ids
    assert "no-timeout-api->ai" in ids
    assert "unauth-path-api" in ids
    assert "spof-api" in ids


def test_analyzer_clears_hardened_topology():
    graph = ArchitectureGraph(
        name="Hardened Stack",
        nodes=[
            ArchNode(id="internet", label="Internet", kind="internet", config=NodeConfig(is_public=True, max_rps=100_000)),
            ArchNode(id="rl", label="Rate Limiter", kind="rate_limiter", config=NodeConfig(is_public=True, has_rate_limit=True, replicas=2)),
            ArchNode(id="api", label="API", kind="api_service", config=NodeConfig(is_public=True, has_auth=True, has_rate_limit=True, replicas=3)),
            ArchNode(id="db", label="Postgres", kind="database", config=NodeConfig(is_public=False, replicas=3)),
            ArchNode(id="ai", label="OpenAI", kind="external_ai", config=NodeConfig(replicas=1)),
        ],
        edges=[
            ArchEdge(id="internet->rl", source="internet", target="rl", kind="sync_http", timeout_ms=3000),
            ArchEdge(id="rl->api", source="rl", target="api", kind="sync_http", timeout_ms=3000),
            ArchEdge(id="api->db", source="api", target="db", kind="db_query"),
            ArchEdge(id="api->ai", source="api", target="ai", kind="sync_http", timeout_ms=5000),
        ],
    )

    findings = analyze_structure(graph)
    assert findings == []


def test_analyzer_detects_exposure_from_secondary_internet_node():
    graph = ArchitectureGraph(
        name="Multi-Ingress Stack",
        nodes=[
            ArchNode(id="internet-1", label="Edge Ingress", kind="internet", config=NodeConfig(is_public=True)),
            ArchNode(id="db", label="Postgres", kind="database", config=NodeConfig(is_public=False, replicas=1)),
        ],
        edges=[
            ArchEdge(id="internet-1->db", source="internet-1", target="db", kind="db_query"),
        ],
    )
    findings = analyze_structure(graph)
    ids = {f.id for f in findings}
    assert "exposed-db" in ids
    assert "spof-db" in ids
