from typing import Literal
from pydantic import BaseModel, Field, ValidationInfo, field_validator
from app.models.graph import ArchitectureGraph, EdgeKind, NodeKind

ScenarioType = Literal[
    "traffic_spike",
    "kill_cache",
    "external_hang",
    "cost_abuse",
    "security_red_team",
]

HealthStatus = Literal["healthy", "degraded", "crashed"]
EdgeTrafficStatus = Literal["healthy", "bottleneck", "failed"]
FindingSeverity = Literal["critical", "high", "medium", "low"]
FindingSource = Literal["deterministic", "ai_red_team"]
PatchAction = Literal[
    "insert_node_before",
    "set_edge_timeout",
    "increase_replicas",
    "enable_rate_limit",
    "make_private",
    "enable_auth",
]


class Finding(BaseModel):
    """Static or adversarial structural vulnerability finding."""

    id: str
    severity: FindingSeverity
    title: str
    description: str
    affected_node_ids: list[str]
    affected_edge_ids: list[str] = Field(default_factory=list)
    source: FindingSource = "deterministic"


class NodeTickMetric(BaseModel):
    """Per-node telemetry snapshot at a given simulation tick."""

    node_id: str
    status: HealthStatus
    incoming_rps: float
    utilization_pct: float
    estimated_cost_per_hr: float = 0.0
    reason: str | None = None


class EdgeTickMetric(BaseModel):
    """Per-edge traffic and saturation snapshot at a given simulation tick."""

    edge_id: str
    status: EdgeTrafficStatus
    rps: float
    reason: str | None = None


class SimulationTick(BaseModel):
    """Full system telemetry frame for one discrete simulation tick."""

    tick: int
    total_rps: float = 0.0
    estimated_daily_cost_usd: float = 0.0
    metrics: dict[str, NodeTickMetric]
    edge_metrics: dict[str, EdgeTickMetric] = Field(default_factory=dict)


class AttackChain(BaseModel):
    """Multi-step adversarial exploit or failure narrative."""

    title: str
    severity: FindingSeverity = "high"
    attacker_entry_node: str
    compromised_nodes: list[str]
    step_by_step_exploit: list[str]
    estimated_impact: str


class GraphPatch(BaseModel):
    """Executable mutation applied to the React Flow canvas by Zustand."""

    id: str
    title: str
    explanation: str
    action: PatchAction
    target_id: str
    new_node_kind: NodeKind | None = None
    timeout_ms: int | None = Field(default=None, ge=1, le=600_000)
    replicas: int | None = Field(default=None, ge=1, le=1000)
    edge_kind: EdgeKind | None = None


class RedTeamReport(BaseModel):
    """Structured report combining score, attack paths, and remediation patches."""

    resilience_score: int = Field(ge=0, le=100)
    executive_summary: str
    attack_chains: list[AttackChain]
    suggested_patches: list[GraphPatch]


class CreateSimulationRequest(BaseModel):
    """Payload to enqueue a new simulation run."""

    graph: ArchitectureGraph
    scenario: ScenarioType
    base_rps: int = Field(default=200, ge=10, le=50000)
    target_node_id: str | None = None
    project_id: str | None = None

    @field_validator("graph")
    @classmethod
    def require_non_empty_graph(cls, value: ArchitectureGraph) -> ArchitectureGraph:
        if not value.nodes:
            raise ValueError("Architecture graph must contain at least one node.")
        return value

    @field_validator("target_node_id")
    @classmethod
    def validate_target_node_exists(
        cls, value: str | None, info: ValidationInfo
    ) -> str | None:
        if value is None:
            return None
        graph = info.data.get("graph")
        if graph and not any(n.id == value for n in graph.nodes):
            raise ValueError(f"target_node_id '{value}' does not exist in graph nodes.")
        return value


class CreateSimulationResponse(BaseModel):
    """Response containing the newly persisted simulation identifier."""

    simulation_id: str


class SimulationResult(BaseModel):
    """Stored simulation run including findings, ticks, and red-team report."""

    id: str
    project_id: str | None = None
    graph_name: str
    graph: ArchitectureGraph | None = None
    scenario: ScenarioType
    base_rps: int
    resilience_score: int | None = None
    findings: list[Finding] = Field(default_factory=list)
    ticks: list[SimulationTick] = Field(default_factory=list)
    report: RedTeamReport | None = None
    created_at: str


class TemplateItem(BaseModel):
    """Pre-built starter architecture template."""

    id: str
    name: str
    subtitle: str
    description: str
    recommended_scenario: ScenarioType
    graph: ArchitectureGraph
    compose_yaml: str


class ComposeParseRequest(BaseModel):
    """Input YAML string for docker-compose parsing."""

    yaml_text: str = Field(max_length=256_000)
    name: str | None = Field(default=None, max_length=200)


class ComposeExportRequest(BaseModel):
    """Graph and optional baseline YAML to synthesize hardened compose diff."""

    graph: ArchitectureGraph
    original_yaml: str | None = Field(default=None, max_length=256_000)


class ComposeExportResponse(BaseModel):
    """Hardened docker-compose output and unified diff."""

    hardened_yaml: str
    unified_diff: str
    changes_summary: list[str]


class ReportExportRequest(BaseModel):
    """Request payload for generating a Markdown pre-mortem report."""

    graph: ArchitectureGraph
    scenario: ScenarioType
    findings: list[Finding] = Field(default_factory=list)
    ticks: list[SimulationTick] = Field(default_factory=list)
    report: RedTeamReport | None = None


class ReportExportResponse(BaseModel):
    """Generated Markdown pre-mortem incident report."""

    markdown: str
