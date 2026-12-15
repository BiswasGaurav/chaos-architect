from fastapi import APIRouter
from app.models.graph import ArchEdge, ArchNode, ArchitectureGraph, NodeConfig
from app.models.simulation import TemplateItem

router = APIRouter(prefix="/api/templates", tags=["templates"])


def _naive_ai_wrapper() -> TemplateItem:
    graph = ArchitectureGraph(
        name="Naive AI Wrapper",
        nodes=[
            ArchNode(
                id="internet",
                label="Public Internet",
                kind="internet",
                x=40,
                y=220,
                config=NodeConfig(max_rps=100_000, latency_ms=5, is_public=True, has_auth=False, replicas=1),
            ),
            ArchNode(
                id="fastapi-api",
                label="FastAPI Gateway",
                kind="api_service",
                x=400,
                y=220,
                config=NodeConfig(max_rps=450, latency_ms=24, is_public=True, has_auth=False, has_rate_limit=False, replicas=1),
            ),
            ArchNode(
                id="redis-cache",
                label="Redis Cache",
                kind="cache",
                x=770,
                y=60,
                config=NodeConfig(max_rps=1800, latency_ms=2, is_public=False, has_auth=True, replicas=1),
            ),
            ArchNode(
                id="postgres-db",
                label="Postgres DB",
                kind="database",
                x=770,
                y=220,
                config=NodeConfig(max_rps=340, latency_ms=18, is_public=False, has_auth=True, replicas=1),
            ),
            ArchNode(
                id="openai-llm",
                label="OpenAI API",
                kind="external_ai",
                x=770,
                y=380,
                config=NodeConfig(max_rps=360, latency_ms=850, cost_per_1k_calls=18.0, is_public=False, has_auth=True, replicas=1),
            ),
        ],
        edges=[
            ArchEdge(id="internet->fastapi-api", source="internet", target="fastapi-api", kind="sync_http"),
            ArchEdge(id="fastapi-api->redis-cache", source="fastapi-api", target="redis-cache", kind="cache_lookup", timeout_ms=250),
            ArchEdge(id="fastapi-api->postgres-db", source="fastapi-api", target="postgres-db", kind="db_query", traffic_multiplier=1.2),
            ArchEdge(id="fastapi-api->openai-llm", source="fastapi-api", target="openai-llm", kind="sync_http", timeout_ms=None),
        ],
    )
    compose_yaml = """services:
  fastapi-api:
    image: python:3.14-slim
    ports:
      - "8000:8000"
    environment:
      OPENAI_API_KEY: ${OPENAI_API_KEY}
      AUTH_REQUIRED: "false"
    depends_on:
      - redis-cache
      - postgres-db
  redis-cache:
    image: redis:7.4-alpine
  postgres-db:
    image: postgres:16-alpine
"""
    return TemplateItem(
        id="naive-ai-wrapper",
        name="Naive AI Wrapper",
        subtitle="Unthrottled FastAPI + Redis + Postgres + OpenAI",
        description="No rate limiter, no upstream authentication, and unbounded synchronous LLM calls susceptible to bot floods and cache stampedes.",
        recommended_scenario="traffic_spike",
        graph=graph,
        compose_yaml=compose_yaml,
    )


def _fragile_ecommerce() -> TemplateItem:
    graph = ArchitectureGraph(
        name="Fragile E-Commerce Checkout",
        nodes=[
            ArchNode(
                id="internet",
                label="Public Internet",
                kind="internet",
                x=40,
                y=230,
                config=NodeConfig(max_rps=100_000, latency_ms=5, is_public=True, has_auth=False, replicas=1),
            ),
            ArchNode(
                id="nginx-edge",
                label="Nginx Edge",
                kind="load_balancer",
                x=380,
                y=230,
                config=NodeConfig(max_rps=2000, latency_ms=4, is_public=True, has_auth=False, replicas=1),
            ),
            ArchNode(
                id="checkout-api",
                label="Checkout API",
                kind="api_service",
                x=720,
                y=230,
                config=NodeConfig(max_rps=420, latency_ms=35, is_public=True, has_auth=True, has_rate_limit=False, replicas=1),
            ),
            ArchNode(
                id="session-redis",
                label="Session Redis",
                kind="cache",
                x=1070,
                y=70,
                config=NodeConfig(max_rps=1600, latency_ms=2, is_public=False, has_auth=True, replicas=1),
            ),
            ArchNode(
                id="orders-postgres",
                label="Orders Postgres",
                kind="database",
                x=1070,
                y=230,
                config=NodeConfig(max_rps=360, latency_ms=22, is_public=False, has_auth=True, replicas=1),
            ),
            ArchNode(
                id="stripe-gateway",
                label="Stripe Gateway",
                kind="external_api",
                x=1070,
                y=390,
                config=NodeConfig(max_rps=320, latency_ms=260, cost_per_1k_calls=2.5, is_public=False, has_auth=True, replicas=1),
            ),
        ],
        edges=[
            ArchEdge(id="internet->nginx-edge", source="internet", target="nginx-edge", kind="sync_http"),
            ArchEdge(id="nginx-edge->checkout-api", source="nginx-edge", target="checkout-api", kind="sync_http", timeout_ms=None),
            ArchEdge(id="checkout-api->session-redis", source="checkout-api", target="session-redis", kind="cache_lookup", timeout_ms=150),
            ArchEdge(id="checkout-api->orders-postgres", source="checkout-api", target="orders-postgres", kind="db_query", traffic_multiplier=1.3),
            ArchEdge(id="checkout-api->stripe-gateway", source="checkout-api", target="stripe-gateway", kind="sync_http", timeout_ms=None),
        ],
    )
    compose_yaml = """services:
  nginx-edge:
    image: nginx:1.27-alpine
    ports:
      - "80:80"
    depends_on:
      - checkout-api
  checkout-api:
    image: python:3.14-slim
    depends_on:
      - session-redis
      - orders-postgres
  session-redis:
    image: redis:7.4-alpine
  orders-postgres:
    image: postgres:16-alpine
"""
    return TemplateItem(
        id="fragile-ecommerce",
        name="Fragile E-Commerce Checkout",
        subtitle="Checkout API + Session Cache + Orders DB + Payment API",
        description="Losing Redis triggers a 4x query stampede onto Orders Postgres while unbounded Stripe calls stall checkout threads.",
        recommended_scenario="kill_cache",
        graph=graph,
        compose_yaml=compose_yaml,
    )


def _exposed_admin_db() -> TemplateItem:
    graph = ArchitectureGraph(
        name="Exposed Admin + DB",
        nodes=[
            ArchNode(
                id="internet",
                label="Public Internet",
                kind="internet",
                x=40,
                y=210,
                config=NodeConfig(max_rps=100_000, latency_ms=5, is_public=True, has_auth=False, replicas=1),
            ),
            ArchNode(
                id="admin-portal",
                label="Admin Portal",
                kind="api_service",
                x=400,
                y=100,
                config=NodeConfig(max_rps=350, latency_ms=30, is_public=True, has_auth=False, has_rate_limit=False, replicas=1),
            ),
            ArchNode(
                id="postgres-primary",
                label="Postgres Primary",
                kind="database",
                x=770,
                y=210,
                config=NodeConfig(max_rps=300, latency_ms=18, is_public=True, has_auth=True, replicas=1),
            ),
            ArchNode(
                id="report-worker",
                label="PDF Report Worker",
                kind="worker",
                x=400,
                y=330,
                config=NodeConfig(max_rps=150, latency_ms=220, is_public=False, has_auth=True, replicas=1),
            ),
        ],
        edges=[
            ArchEdge(id="internet->admin-portal", source="internet", target="admin-portal", kind="sync_http"),
            ArchEdge(id="internet->postgres-primary", source="internet", target="postgres-primary", kind="db_query"),
            ArchEdge(id="admin-portal->postgres-primary", source="admin-portal", target="postgres-primary", kind="db_query"),
            ArchEdge(id="admin-portal->report-worker", source="admin-portal", target="report-worker", kind="sync_http", timeout_ms=None),
            ArchEdge(id="report-worker->postgres-primary", source="report-worker", target="postgres-primary", kind="db_query"),
        ],
    )
    compose_yaml = """services:
  admin-portal:
    image: python:3.14-slim
    ports:
      - "8000:8000"
    environment:
      AUTH_REQUIRED: "false"
    depends_on:
      - postgres-primary
      - report-worker
  report-worker:
    image: celery:latest
    depends_on:
      - postgres-primary
  postgres-primary:
    image: postgres:16-alpine
    ports:
      - "5432:5432"
"""
    return TemplateItem(
        id="exposed-admin-db",
        name="Exposed Admin + DB",
        subtitle="Public Postgres 5432 + Unauthenticated Admin Portal",
        description="Direct public internet edge into Postgres port 5432 combined with an unauthenticated admin portal and synchronous PDF worker.",
        recommended_scenario="security_red_team",
        graph=graph,
        compose_yaml=compose_yaml,
    )


@router.get("", response_model=list[TemplateItem])
def list_templates() -> list[TemplateItem]:
    """Return curated starter architectures for immediate chaos testing."""
    return [_naive_ai_wrapper(), _fragile_ecommerce(), _exposed_admin_db()]
