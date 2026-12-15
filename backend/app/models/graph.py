from typing import Literal
from pydantic import BaseModel, Field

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

    max_rps: int = Field(default=500, ge=1)
    latency_ms: int = Field(default=20, ge=0)
    cost_per_1k_calls: float = Field(default=0.0, ge=0.0)
    is_public: bool = False
    has_auth: bool = True
    has_rate_limit: bool = False
    replicas: int = Field(default=1, ge=1)


class ArchNode(BaseModel):
    """Single node on the interactive architecture canvas."""

    id: str
    label: str
    kind: NodeKind
    x: float = 0.0
    y: float = 0.0
    config: NodeConfig = Field(default_factory=NodeConfig)


class ArchEdge(BaseModel):
    """Directed dependency edge connecting two architecture nodes."""

    id: str
    source: str
    target: str
    kind: EdgeKind = "sync_http"
    timeout_ms: int | None = Field(default=None, ge=1)
    retries: int = Field(default=0, ge=0)
    traffic_multiplier: float = Field(default=1.0, gt=0.0)


class ArchitectureGraph(BaseModel):
    """Complete system topology graph."""

    name: str = "Untitled Architecture"
    nodes: list[ArchNode]
    edges: list[ArchEdge]
