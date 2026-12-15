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
