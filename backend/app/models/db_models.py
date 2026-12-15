from datetime import datetime, timezone
from uuid import uuid4
from pydantic import BaseModel, field_validator
from sqlmodel import Field, SQLModel
from app.models.graph import ArchitectureGraph
from app.models.simulation import ScenarioType


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class ProjectRecord(SQLModel, table=True):
    """Saved architecture project persisted in SQLite/PostgreSQL."""

    id: str = Field(default_factory=lambda: uuid4().hex[:12], primary_key=True)
    name: str = Field(index=True)
    graph_json: str
    compose_yaml: str | None = None
    created_at: str = Field(default_factory=utc_now_iso)
    updated_at: str = Field(default_factory=utc_now_iso)


class SimulationRunRecord(SQLModel, table=True):
    """Persisted chaos simulation run and final outputs."""

    id: str = Field(default_factory=lambda: uuid4().hex[:12], primary_key=True)
    project_id: str | None = Field(default=None, index=True)
    graph_name: str
    graph_json: str
    scenario: str
    base_rps: int = 200
    target_node_id: str | None = None
    resilience_score: int | None = None
    findings_json: str = "[]"
    ticks_json: str = "[]"
    report_json: str | None = None
    created_at: str = Field(default_factory=utc_now_iso)


class ProjectCreateRequest(BaseModel):
    """Payload to create or update a saved architecture project."""

    id: str | None = None
    name: str
    graph: ArchitectureGraph
    compose_yaml: str | None = None

    @field_validator("name")
    @classmethod
    def validate_non_empty_name(cls, value: str) -> str:
        """Require a non-blank project name."""
        trimmed = value.strip()
        if not trimmed:
            raise ValueError("Project name cannot be blank")
        return trimmed


class ProjectSummary(BaseModel):
    """Lightweight saved project metadata."""

    id: str
    name: str
    node_count: int
    edge_count: int
    updated_at: str


class ProjectDetail(BaseModel):
    """Full saved architecture project including graph and optional YAML."""

    id: str
    name: str
    graph: ArchitectureGraph
    compose_yaml: str | None = None
    created_at: str
    updated_at: str


class SimulationSummary(BaseModel):
    """Lightweight record of a past simulation run."""

    id: str
    project_id: str | None = None
    graph_name: str
    scenario: ScenarioType
    base_rps: int
    resilience_score: int | None = None
    created_at: str
