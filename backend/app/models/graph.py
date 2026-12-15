import math
from typing import Literal
from pydantic import BaseModel, Field, field_validator

NodeKind = Literal[
    "internet",
    "load_balancer",
    "rate_limiter",
    "api_service",
    "worker",
    "queue",
    "cache",
    "database",
    "external_ai",
    "external_api",
]

EdgeKind = Literal["sync_http", "async_queue", "cache_lookup", "db_query"]


class NodeConfig(BaseModel):
    """Operational and security configuration for an architecture node."""

    max_rps: int = Field(default=500, ge=1, le=10_000_000)
    latency_ms: int = Field(default=20, ge=0, le=300_000)
    cost_per_1k_calls: float = Field(default=0.0, ge=0.0, le=100_000.0)
    is_public: bool = False
    has_auth: bool = True
    has_rate_limit: bool = False
    replicas: int = Field(default=1, ge=1, le=1000)

    @field_validator("cost_per_1k_calls")
    @classmethod
    def validate_finite_cost(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("cost_per_1k_calls must be finite")
        return value


class ArchNode(BaseModel):
    """Single node on the interactive architecture canvas."""

    id: str = Field(min_length=1, max_length=120)
    label: str = Field(min_length=1, max_length=160)
    kind: NodeKind
    x: float = 0.0
    y: float = 0.0
    config: NodeConfig = Field(default_factory=NodeConfig)

    @field_validator("id")
    @classmethod
    def validate_node_id(cls, value: str) -> str:
        trimmed = value.strip()
        if not trimmed:
            raise ValueError("Node id cannot be blank")
        return trimmed

    @field_validator("label")
    @classmethod
    def validate_node_label(cls, value: str) -> str:
        trimmed = value.strip()
        return trimmed or "Unnamed Service"

    @field_validator("x", "y")
    @classmethod
    def validate_finite_coords(cls, value: float) -> float:
        return value if math.isfinite(value) else 0.0


class ArchEdge(BaseModel):
    """Directed dependency edge connecting two architecture nodes."""

    id: str = Field(min_length=1, max_length=260)
    source: str = Field(min_length=1, max_length=120)
    target: str = Field(min_length=1, max_length=120)
    kind: EdgeKind = "sync_http"
    timeout_ms: int | None = Field(default=None, ge=1, le=600_000)
    retries: int = Field(default=0, ge=0, le=20)
    traffic_multiplier: float = Field(default=1.0, gt=0.0, le=1000.0)

    @field_validator("traffic_multiplier")
    @classmethod
    def validate_finite_multiplier(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("traffic_multiplier must be finite")
        return value


class ArchitectureGraph(BaseModel):
    """Complete system topology graph."""

    name: str = Field(default="Untitled Architecture", max_length=200)
    nodes: list[ArchNode] = Field(default_factory=list, max_length=250)
    edges: list[ArchEdge] = Field(default_factory=list, max_length=1000)

    @field_validator("name")
    @classmethod
    def validate_graph_name(cls, value: str) -> str:
        trimmed = value.strip()
        return trimmed or "Untitled Architecture"
