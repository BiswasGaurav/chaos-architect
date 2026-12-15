import pytest
from app.parsers.compose_parser import (
    export_hardened_compose,
    infer_node_kind,
    parse_compose_to_graph,
)


def test_infer_node_kind_identifies_common_images():
    assert infer_node_kind("db", "postgres:16-alpine") == "database"
    assert infer_node_kind("session", "redis:7.4") == "cache"
    assert infer_node_kind("broker", "rabbitmq:3") == "queue"
    assert infer_node_kind("proxy", "nginx:latest") == "load_balancer"
    assert infer_node_kind("celery-worker", "python:3.14") == "worker"
    assert infer_node_kind("backend", "python:3.14") == "api_service"


def test_parse_compose_extracts_nodes_ports_depends_on_and_ai():
    yaml_text = """
services:
  api:
    image: python:3.14-slim
    ports:
      - "8000:8000"
    environment:
      OPENAI_API_KEY: test
      AUTH_REQUIRED: "false"
    depends_on:
      redis:
        condition: service_started
      postgres:
        condition: service_healthy
  redis:
    image: redis:7-alpine
  postgres:
    image: postgres:16
    ports:
      - "5432:5432"
"""
    graph = parse_compose_to_graph(yaml_text, name="Compose Test")
    node_map = {n.id: n for n in graph.nodes}

    assert graph.name == "Compose Test"
    assert {"internet", "api", "redis", "postgres", "openai-llm"}.issubset(node_map.keys())
    assert node_map["api"].config.is_public is True
    assert node_map["api"].config.has_auth is False
    assert node_map["postgres"].config.is_public is True
    assert node_map["redis"].config.is_public is False

    edge_ids = {e.id for e in graph.edges}
    assert "internet->api" in edge_ids
    assert "internet->postgres" in edge_ids
    assert "api->redis" in edge_ids
    assert "api->postgres" in edge_ids
    assert "api->openai-llm" in edge_ids


def test_parse_compose_rejects_invalid_yaml():
    with pytest.raises(ValueError):
        parse_compose_to_graph("not: [valid: yaml")

    with pytest.raises(ValueError):
        parse_compose_to_graph("version: '3.9'\n")


def test_export_hardened_compose_generates_diff():
    yaml_text = """
services:
  api:
    image: python:3.14-slim
    ports:
      - "8000:8000"
    depends_on:
      - db
  db:
    image: postgres:16
    ports:
      - "5432:5432"
"""
    graph = parse_compose_to_graph(yaml_text)
    for node in graph.nodes:
        if node.id == "db":
            node.config.is_public = False
            node.config.replicas = 3
        if node.id == "api":
            node.config.has_rate_limit = True

    exported = export_hardened_compose(graph, original_yaml=yaml_text)
    assert "private_mesh" in exported.hardened_yaml
    assert "5432:5432" not in exported.hardened_yaml
    assert "replicas: 3" in exported.hardened_yaml
    assert "--- docker-compose.before.yml" in exported.unified_diff
    assert len(exported.changes_summary) >= 2


def test_parse_compose_extracts_timeout_env_and_public_db_edge():
    yaml_text = """
services:
  api:
    image: python:3.14-slim
    ports:
      - "8000:8000"
    environment:
      DB_TIMEOUT_MS: "4500"
      RATE_LIMIT_RPS: "250"
    depends_on: invalid-scalar-ignored
  db:
    image: postgres:16
    ports:
      - "5432:5432"
"""
    graph = parse_compose_to_graph(yaml_text)
    node_map = {n.id: n for n in graph.nodes}
    edge_map = {e.id: e for e in graph.edges}

    assert node_map["api"].config.has_rate_limit is True
    assert node_map["api"].config.max_rps == 250
    assert edge_map["internet->db"].kind == "db_query"


def test_parse_compose_handles_internet_service_scalar_deps_dupes_and_unicode_timeout():
    yaml_text = """
services:
  internet:
    image: nginx:alpine
    ports:
      - "80:80"
    depends_on:
      - api
      - api
  api:
    image: python:3.14-slim
    environment:
      DB_TIMEOUT_MS: "²"
    depends_on:
      - db
      - db
  db: "postgres:16-alpine"
"""
    graph = parse_compose_to_graph(yaml_text)
    node_ids = [n.id for n in graph.nodes]
    edge_ids = [e.id for e in graph.edges]

    assert len(node_ids) == len(set(node_ids))
    assert "internet" in node_ids
    assert "internet-service" in node_ids
    assert len(edge_ids) == len(set(edge_ids))
    api_edges = [e for e in graph.edges if e.source == "api"]
    assert all(e.timeout_ms is None for e in api_edges)


def test_export_hardened_compose_preserves_original_images_and_env_vars():
    yaml_text = """
services:
  gateway:
    image: nginx:alpine
    ports:
      - "80:80"
    depends_on:
      - chat-api
  chat-api:
    image: myorg/chat-api:v2.4
    environment:
      OPENAI_API_KEY: "${OPENAI_API_KEY}"
      AUTH_REQUIRED: "false"
    volumes:
      - ./app:/app
"""
    graph = parse_compose_to_graph(yaml_text)
    for node in graph.nodes:
        if node.id == "chat-api":
            node.config.has_auth = True
    exported = export_hardened_compose(graph, original_yaml=yaml_text)
    assert "nginx:alpine" in exported.hardened_yaml
    assert "myorg/chat-api:v2.4" in exported.hardened_yaml
    assert "OPENAI_API_KEY" in exported.hardened_yaml
    assert "AUTH_REQUIRED" not in exported.hardened_yaml
    assert "REQUIRE_AUTH" in exported.hardened_yaml
    assert "./app:/app" in exported.hardened_yaml


def test_compose_parser_blocks_yaml_bomb_and_handles_openai_container_numeric_keys_and_require_auth():
    bomb = "a: &a [1,1,1,1,1]\nb: &b [*a,*a,*a,*a,*a]\nc: &c [*b,*b,*b,*b,*b]\nd: &d [*c,*c,*c,*c,*c]\ne: &e [*d,*d,*d,*d,*d]\nf: &f [*e,*e,*e,*e,*e]\nservices:\n  api:\n    environment: *f\n"
    with pytest.raises(ValueError):
        parse_compose_to_graph(bomb)

    yaml_text = """
services:
  123:
    image: postgres:16-alpine
  api:
    image: python:3.14-slim
    ports:
      - "8000:8000"
    environment:
      OPENAI_API_KEY: "test"
      REQUIRE_AUTH: "true"
    depends_on:
      - 123
  openai-llm:
    image: vllm/vllm-openai:latest
    ports:
      - "8080:8080"
"""
    graph = parse_compose_to_graph(yaml_text)
    node_map = {n.id: n for n in graph.nodes}
    edge_map = {e.id: e for e in graph.edges}

    assert node_map["api"].config.has_auth is True
    assert edge_map["api->123"].kind == "db_query"
    assert edge_map["api->openai-llm"].kind == "sync_http"

    exported = export_hardened_compose(graph, original_yaml=yaml_text)
    assert "vllm/vllm-openai:latest" in exported.hardened_yaml

