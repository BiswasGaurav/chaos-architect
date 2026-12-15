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

