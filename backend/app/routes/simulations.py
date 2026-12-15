from collections.abc import AsyncIterable
import json
from typing import cast
from fastapi import APIRouter, Depends, HTTPException
from fastapi.sse import EventSourceResponse, ServerSentEvent
from pydantic import TypeAdapter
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

_findings_adapter = TypeAdapter(list[Finding])
_ticks_adapter = TypeAdapter(list[SimulationTick])


@router.get("", response_model=list[SimulationSummary])
def list_simulations(session: Session = Depends(get_session)) -> list[SimulationSummary]:
    """Return recent simulation runs ordered newest first."""
    rows = session.exec(
        select(SimulationRunRecord).order_by(SimulationRunRecord.created_at.desc()).limit(25)
    ).all()
    return [
        SimulationSummary(
            id=row.id,
            project_id=row.project_id,
            graph_name=row.graph_name,
            scenario=cast(ScenarioType, row.scenario),
            base_rps=row.base_rps,
            resilience_score=row.resilience_score,
            created_at=row.created_at,
        )
        for row in rows
    ]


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


@router.get("/{simulation_id}", response_model=SimulationResult)
def get_simulation(simulation_id: str, session: Session = Depends(get_session)) -> SimulationResult:
    """Fetch a stored simulation run and its findings, ticks, and report."""
    record = session.get(SimulationRunRecord, simulation_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Simulation not found")
    report = RedTeamReport.model_validate_json(record.report_json) if record.report_json else None
    return SimulationResult(
        id=record.id,
        project_id=record.project_id,
        graph_name=record.graph_name,
        graph=ArchitectureGraph.model_validate_json(record.graph_json),
        scenario=cast(ScenarioType, record.scenario),
        base_rps=record.base_rps,
        resilience_score=record.resilience_score,
        findings=_findings_adapter.validate_json(record.findings_json),
        ticks=_ticks_adapter.validate_json(record.ticks_json),
        report=report,
        created_at=record.created_at,
    )


def _load_simulation_inputs(
    simulation_id: str,
    session: Session = Depends(get_session),
) -> tuple[ArchitectureGraph, ScenarioType, int, str | None]:
    """Validate and load simulation inputs before opening the SSE response stream."""
    record = session.get(SimulationRunRecord, simulation_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Simulation not found")
    return (
        ArchitectureGraph.model_validate_json(record.graph_json),
        cast(ScenarioType, record.scenario),
        record.base_rps,
        record.target_node_id,
    )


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

    with Session(engine) as session:
        persisted = session.get(SimulationRunRecord, simulation_id)
        if persisted is not None:
            persisted.findings_json = json.dumps([f.model_dump() for f in findings])
            persisted.ticks_json = json.dumps([t.model_dump() for t in ticks])
            persisted.report_json = report.model_dump_json()
            persisted.resilience_score = report.resilience_score
            session.add(persisted)
            session.commit()

    yield ServerSentEvent(
        event="complete",
        data={
            "score": report.resilience_score,
            "executive_summary": report.executive_summary,
        },
    )
