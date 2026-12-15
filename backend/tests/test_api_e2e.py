from pathlib import Path
from fastapi.testclient import TestClient
import pytest
from sqlmodel import SQLModel, create_engine
import app.config as config_mod
import app.db as db_mod
import app.routes.simulations as sim_mod
from app.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "test_chaos.db"
    test_engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    monkeypatch.setattr(db_mod, "engine", test_engine)
    monkeypatch.setattr(sim_mod, "engine", test_engine)
    monkeypatch.setattr(config_mod.settings, "tick_delay_seconds", 0.0)
    monkeypatch.setattr(config_mod.settings, "openai_api_key", None)
    SQLModel.metadata.create_all(test_engine)
    with TestClient(app) as test_client:
        yield test_client


def test_templates_and_full_simulation_sse_flow(client: TestClient):
    templates_resp = client.get("/api/templates")
    assert templates_resp.status_code == 200
    templates = templates_resp.json()
    assert len(templates) == 3

    naive_graph = templates[0]["graph"]
    create_resp = client.post(
        "/api/simulations",
        json={"graph": naive_graph, "scenario": "traffic_spike", "base_rps": 200},
    )
    assert create_resp.status_code == 200
    sim_id = create_resp.json()["simulation_id"]

    with client.stream("GET", f"/api/simulations/{sim_id}/stream") as stream_resp:
        assert stream_resp.status_code == 200
        body = "".join(stream_resp.iter_text())

    assert "event: stage_started" in body
    assert "event: finding" in body
    assert "event: tick" in body
    assert "event: attack_step" in body
    assert "event: remediation" in body
    assert "event: complete" in body

    saved_resp = client.get(f"/api/simulations/{sim_id}")
    assert saved_resp.status_code == 200
    saved = saved_resp.json()
    assert saved["resilience_score"] is not None
    assert len(saved["ticks"]) == 8
    assert len(saved["report"]["suggested_patches"]) >= 1


def test_projects_crud_and_compose_parse_export(client: TestClient):
    compose = """
services:
  web:
    image: python:3.14-slim
    ports:
      - "8000:8000"
    depends_on:
      - db
  db:
    image: postgres:16
"""
    parse_resp = client.post("/api/parse/compose", json={"yaml_text": compose, "name": "Demo Stack"})
    assert parse_resp.status_code == 200
    graph = parse_resp.json()
    assert graph["name"] == "Demo Stack"

    save_resp = client.post(
        "/api/projects",
        json={"name": "Demo Stack", "graph": graph, "compose_yaml": compose},
    )
    assert save_resp.status_code == 200
    project_id = save_resp.json()["id"]

    list_resp = client.get("/api/projects")
    assert list_resp.status_code == 200
    assert any(item["id"] == project_id for item in list_resp.json())

    export_resp = client.post("/api/export/compose", json={"graph": graph, "original_yaml": compose})
    assert export_resp.status_code == 200
    assert "private_mesh" in export_resp.json()["hardened_yaml"]

    report_resp = client.post(
        "/api/export/report",
        json={"graph": graph, "scenario": "traffic_spike", "findings": [], "ticks": []},
    )
    assert report_resp.status_code == 200
    assert "ChaosArchitect Pre-Mortem Report" in report_resp.json()["markdown"]


def test_all_three_templates_harden_cleanly_after_applying_patches(client: TestClient):
    templates = client.get("/api/templates").json()
    assert len(templates) == 3

    for tpl in templates:
        graph = tpl["graph"]
        scenario = tpl["recommended_scenario"]
        create_before = client.post(
            "/api/simulations",
            json={"graph": graph, "scenario": scenario, "base_rps": 200},
        )
        sim_before_id = create_before.json()["simulation_id"]
        with client.stream("GET", f"/api/simulations/{sim_before_id}/stream") as resp:
            assert resp.status_code == 200
            _ = "".join(resp.iter_text())
        before = client.get(f"/api/simulations/{sim_before_id}").json()
        assert before["resilience_score"] < 65

        nodes = {n["id"]: n for n in graph["nodes"]}
        edges = list(graph["edges"])
        for p in before["report"]["suggested_patches"]:
            if p["action"] == "set_edge_timeout":
                exact = any(e["id"] == p["target_id"] for e in edges)
                if exact:
                    for e in edges:
                        if e["id"] == p["target_id"]:
                            e["timeout_ms"] = p["timeout_ms"] or 5000
                elif "->" in p["target_id"]:
                    src, dst = p["target_id"].split("->", 1)
                    mids = {
                        e["target"]
                        for e in edges
                        if e["source"] == src and any(e2["source"] == e["target"] and e2["target"] == dst for e2 in edges)
                    }
                    for e in edges:
                        if (e["source"] == src and e["target"] in mids) or (e["source"] in mids and e["target"] == dst):
                            e["timeout_ms"] = p["timeout_ms"] or 5000
            elif p["action"] == "increase_replicas":
                nodes[p["target_id"]]["config"]["replicas"] = max(
                    nodes[p["target_id"]]["config"]["replicas"], p["replicas"] or 3
                )
            elif p["action"] == "enable_auth":
                nodes[p["target_id"]]["config"]["has_auth"] = True
            elif p["action"] == "make_private":
                nodes[p["target_id"]]["config"]["is_public"] = False
                edges = [e for e in edges if not (e["source"] == "internet" and e["target"] == p["target_id"])]
            elif p["action"] == "insert_node_before":
                rl_id = "rate-limiter-1"
                nodes[rl_id] = {
                    "id": rl_id,
                    "label": "Rate Limiter",
                    "kind": "rate_limiter",
                    "x": 200,
                    "y": 220,
                    "config": {
                        "max_rps": 115,
                        "latency_ms": 2,
                        "cost_per_1k_calls": 0,
                        "is_public": True,
                        "has_auth": True,
                        "has_rate_limit": True,
                        "replicas": 2,
                    },
                }
                for e in edges:
                    if e["target"] == p["target_id"]:
                        e["target"] = rl_id
                        e["id"] = f"{e['source']}->{rl_id}"
                edges.append({
                    "id": f"{rl_id}->{p['target_id']}",
                    "source": rl_id,
                    "target": p["target_id"],
                    "kind": "sync_http",
                    "timeout_ms": 3000,
                    "retries": 1,
                    "traffic_multiplier": 1.0,
                })

        hardened = {"name": graph["name"], "nodes": list(nodes.values()), "edges": edges}
        create_after = client.post(
            "/api/simulations",
            json={"graph": hardened, "scenario": scenario, "base_rps": 200},
        )
        sim_after_id = create_after.json()["simulation_id"]
        with client.stream("GET", f"/api/simulations/{sim_after_id}/stream") as resp:
            assert resp.status_code == 200
            _ = "".join(resp.iter_text())
        after = client.get(f"/api/simulations/{sim_after_id}").json()
        assert after["findings"] == [], f"Unexpected remaining findings for {tpl['id']}: {after['findings']}"
        assert after["resilience_score"] >= 85


def test_regression_edge_cases_404_sse_validation_dangling_edge_and_markdown_escape(client: TestClient):
    missing_stream = client.get("/api/simulations/nonexistent-id/stream")
    assert missing_stream.status_code == 404

    blank_project = client.post(
        "/api/projects",
        json={"name": "   ", "graph": {"name": "Empty", "nodes": [], "edges": []}},
    )
    assert blank_project.status_code == 422

    bad_timeout = client.post(
        "/api/simulations",
        json={
            "graph": {
                "name": "Bad Timeout",
                "nodes": [{"id": "a", "label": "A", "kind": "api_service"}],
                "edges": [{"id": "e1", "source": "a", "target": "b", "timeout_ms": -5}],
            },
            "scenario": "traffic_spike",
            "base_rps": 100,
        },
    )
    assert bad_timeout.status_code == 422

    dangling_graph = {
        "name": "Report | Line1\nLine2",
        "nodes": [
            {"id": "internet", "label": "Internet", "kind": "internet"},
            {"id": "ai", "label": "OpenAI", "kind": "external_ai"},
        ],
        "edges": [
            {"id": "ghost->ai", "source": "ghost", "target": "ai", "kind": "sync_http", "timeout_ms": None}
        ],
    }
    create_resp = client.post(
        "/api/simulations",
        json={"graph": dangling_graph, "scenario": "traffic_spike", "base_rps": 100},
    )
    assert create_resp.status_code == 200
    sim_id = create_resp.json()["simulation_id"]
    with client.stream("GET", f"/api/simulations/{sim_id}/stream") as stream_resp:
        assert stream_resp.status_code == 200
        body = "".join(stream_resp.iter_text())
    assert "event: complete" in body

    report_resp = client.post(
        "/api/export/report",
        json={
            "graph": dangling_graph,
            "scenario": "traffic_spike",
            "findings": [],
            "ticks": [
                {
                    "tick": 1,
                    "total_rps": 100,
                    "estimated_daily_cost_usd": 10,
                    "metrics": {
                        "n|1": {
                            "node_id": "n|1",
                            "status": "healthy",
                            "incoming_rps": 10,
                            "utilization_pct": 5,
                            "reason": "a|b\nc",
                        }
                    },
                }
            ],
        },
    )
    assert report_resp.status_code == 200
    md = report_resp.json()["markdown"]
    assert "# ChaosArchitect Pre-Mortem Report: Report | Line1 Line2" in md
    assert "`n\\|1`" in md
    assert "a\\|b c" in md

