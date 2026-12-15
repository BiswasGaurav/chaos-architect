import asyncio
from collections.abc import AsyncIterable
import json
import logging
from typing import cast
from fastapi import APIRouter, Depends, HTTPException
from fastapi.sse import EventSourceResponse, ServerSentEvent
from pydantic import TypeAdapter, ValidationError
from sqlmodel import Session, select
from app.agents.red_team import run_red_team_analysis
from app.config import settings
from app.db import engine, get_session
from app.engine.chaos_engine import run_chaos_simulation
from app.engine.graph_analyzer import analyze_structure
from app.models.db_models import SimulationRunRecord, SimulationSummary
from app.models.graph import ArchitectureGraph
from app.models.simulation import (
    CreateSimulationRequest,
    CreateSimulationResponse,
    Finding,
    RedTeamReport,
    ScenarioType,
    SimulationResult,
    SimulationTick,
)

router = APIRouter(prefix="/api/simulations", tags=["simulations"])
logger = logging.getLogger(__name__)

_findings_adapter = TypeAdapter(list[Finding])
_ticks_adapter = TypeAdapter(list[SimulationTick])


@router.get("", response_model=list[SimulationSummary])
def list_simulations(session: Session = Depends(get_session)) -> list[SimulationSummary]:
    """Return recent simulation runs ordered newest first."""
    rows = session.exec(
        select(SimulationRunRecord).order_by(SimulationRunRecord.created_at.desc()).limit(25)
    ).all()
    summaries: list[SimulationSummary] = []
    for row in rows:
        if row.scenario not in (
            "traffic_spike",
            "kill_cache",
            "external_hang",
            "cost_abuse",
            "security_red_team",
        ):
            continue
        summaries.append(
            SimulationSummary(
                id=row.id,
                project_id=row.project_id,
                graph_name=row.graph_name,
                scenario=cast(ScenarioType, row.scenario),
                base_rps=row.base_rps,
                resilience_score=row.resilience_score,
                created_at=row.created_at,
            )
        )
    return summaries


@router.post("", response_model=CreateSimulationResponse)
def create_simulation(
    payload: CreateSimulationRequest,
    session: Session = Depends(get_session),
) -> CreateSimulationResponse:
    """Persist a simulation request and return its ID for SSE streaming."""
    record = SimulationRunRecord(
        project_id=payload.project_id,
        graph_name=payload.graph.name,
        graph_json=payload.graph.model_dump_json(),
        scenario=payload.scenario,
        base_rps=payload.base_rps,
        target_node_id=payload.target_node_id,
    )
    session.add(record)
    session.commit()
    session.refresh(record)
    return CreateSimulationResponse(simulation_id=record.id)


def _sanitize_json_payload(raw_json: str, default: Any, adapter: Any = None):
    try:
        if adapter is not None:
            return adapter.validate_json(raw_json)
        return ArchitectureGraph.model_validate_json(raw_json)
    except ValidationError:
        logger.warning("Corrupt JSON payload encountered in simulation DB record")
        return default


@router.get("/{simulation_id}", response_model=SimulationResult)
def get_simulation(simulation_id: str, session: Session = Depends(get_session)) -> SimulationResult:
    """Fetch a stored simulation run and its findings, ticks, and report."""
    record = session.get(SimulationRunRecord, simulation_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Simulation not found")
    report = None
    if record.report_json:
        try:
            report = RedTeamReport.model_validate_json(record.report_json)
        except ValidationError:
            logger.warning("Corrupt report_json in simulation %s", simulation_id)
    try:
        parsed_graph = ArchitectureGraph.model_validate_json(record.graph_json)
    except ValidationError as exc:
        raise HTTPException(status_code=500, detail="Stored simulation graph is corrupt") from exc
    return SimulationResult(
        id=record.id,
        project_id=record.project_id,
        graph_name=record.graph_name,
        graph=parsed_graph,
        scenario=cast(ScenarioType, record.scenario),
        base_rps=record.base_rps,
        resilience_score=record.resilience_score,
        findings=_sanitize_json_payload(record.findings_json, [], _findings_adapter),
        ticks=_sanitize_json_payload(record.ticks_json, [], _ticks_adapter),
        report=report,
        created_at=record.created_at,
    )


def _load_simulation_inputs(
    simulation_id: str,
) -> tuple[ArchitectureGraph, ScenarioType, int, str | None]:
    """Validate and load simulation inputs while releasing the DB session immediately."""
    with Session(engine) as session:
        record = session.get(SimulationRunRecord, simulation_id)
        if record is None:
            raise HTTPException(status_code=404, detail="Simulation not found")
        return (
            ArchitectureGraph.model_validate_json(record.graph_json),
            cast(ScenarioType, record.scenario),
            record.base_rps,
            record.target_node_id,
        )


def _persist_simulation_outputs(
    simulation_id: str,
    findings: list[Finding],
    ticks: list[SimulationTick],
    report: RedTeamReport,
) -> None:
    """Persist completed simulation telemetry outside async streaming generator frames."""
    with Session(engine) as session:
        persisted = session.get(SimulationRunRecord, simulation_id)
        if persisted is not None:
            persisted.findings_json = json.dumps([f.model_dump() for f in findings])
            persisted.ticks_json = json.dumps([t.model_dump() for t in ticks])
            persisted.report_json = report.model_dump_json()
            persisted.resilience_score = report.resilience_score
            session.add(persisted)
            session.commit()


@router.get("/{simulation_id}/stream", response_class=EventSourceResponse)
async def stream_simulation(
    simulation_id: str,
    sim_inputs: tuple[ArchitectureGraph, ScenarioType, int, str | None] = Depends(
        _load_simulation_inputs
    ),
) -> AsyncIterable[ServerSentEvent]:
    """Stream static findings, live cascade ticks, and red-team outputs over SSE."""
    graph, scenario, base_rps, target_node_id = sim_inputs

    yield ServerSentEvent(event="stage_started", data={"stage": "static_analysis"})

    findings = analyze_structure(graph)
    for finding in findings:
        yield ServerSentEvent(event="finding", data=finding.model_dump())

    yield ServerSentEvent(event="stage_started", data={"stage": "chaos_ticks"})
    ticks: list[SimulationTick] = []
    async for tick in run_chaos_simulation(
        graph=graph,
        scenario=scenario,
        base_rps=base_rps,
        target_node_id=target_node_id,
        step_delay_s=settings.tick_delay_seconds,
    ):
        ticks.append(tick)
        yield ServerSentEvent(event="tick", data=tick.model_dump())

    yield ServerSentEvent(event="stage_started", data={"stage": "ai_red_team"})
    report = await run_red_team_analysis(
        graph=graph,
        findings=findings,
        ticks=ticks,
        scenario=scenario,
    )
    for attack in report.attack_chains:
        yield ServerSentEvent(event="attack_step", data=attack.model_dump())
    for patch in report.suggested_patches:
        yield ServerSentEvent(event="remediation", data=patch.model_dump())

    try:
        await asyncio.to_thread(
            _persist_simulation_outputs, simulation_id, findings, ticks, report
        )
    except Exception:
        logger.exception("Failed persisting simulation %s outputs", simulation_id)

    yield ServerSentEvent(
        event="complete",
        data={
            "score": report.resilience_score,
            "executive_summary": report.executive_summary,
        },
    )
