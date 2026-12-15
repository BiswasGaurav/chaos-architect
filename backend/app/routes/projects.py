import logging
from fastapi import APIRouter, Depends, HTTPException
from pydantic import ValidationError
from sqlmodel import Session, select
from app.db import get_session
from app.models.db_models import (
    ProjectCreateRequest,
    ProjectDetail,
    ProjectRecord,
    ProjectSummary,
    utc_now_iso,
)
from app.models.graph import ArchitectureGraph

router = APIRouter(prefix="/api/projects", tags=["projects"])
logger = logging.getLogger(__name__)


@router.get("", response_model=list[ProjectSummary])
def list_projects(session: Session = Depends(get_session)) -> list[ProjectSummary]:
    """List saved architecture projects ordered by most recently updated."""
    rows = session.exec(select(ProjectRecord).order_by(ProjectRecord.updated_at.desc())).all()
    summaries: list[ProjectSummary] = []
    for row in rows:
        try:
            graph = ArchitectureGraph.model_validate_json(row.graph_json)
        except ValidationError:
            logger.warning("Skipping corrupt project graph_json for id=%s", row.id)
            continue
        summaries.append(
            ProjectSummary(
                id=row.id,
                name=row.name,
                node_count=len(graph.nodes),
                edge_count=len(graph.edges),
                updated_at=row.updated_at,
            )
        )
    return summaries


@router.post("", response_model=ProjectDetail)
def save_project(
    payload: ProjectCreateRequest,
    session: Session = Depends(get_session),
) -> ProjectDetail:
    """Create or update a saved architecture project in SQLite."""
    now = utc_now_iso()
    record = session.get(ProjectRecord, payload.id) if payload.id else None
    if record is None:
        record = ProjectRecord(
            name=payload.name,
            graph_json=payload.graph.model_dump_json(),
            compose_yaml=payload.compose_yaml,
            created_at=now,
            updated_at=now,
        )
        session.add(record)
    else:
        record.name = payload.name
        record.graph_json = payload.graph.model_dump_json()
        record.compose_yaml = payload.compose_yaml
        record.updated_at = now
        session.add(record)

    session.commit()
    session.refresh(record)
    return ProjectDetail(
        id=record.id,
        name=record.name,
        graph=ArchitectureGraph.model_validate_json(record.graph_json),
        compose_yaml=record.compose_yaml,
        created_at=record.created_at,
        updated_at=record.updated_at,
    )


@router.get("/{project_id}", response_model=ProjectDetail)
def get_project(project_id: str, session: Session = Depends(get_session)) -> ProjectDetail:
    """Load a saved architecture project by ID."""
    record = session.get(ProjectRecord, project_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return ProjectDetail(
        id=record.id,
        name=record.name,
        graph=ArchitectureGraph.model_validate_json(record.graph_json),
        compose_yaml=record.compose_yaml,
        created_at=record.created_at,
        updated_at=record.updated_at,
    )


@router.delete("/{project_id}")
def delete_project(project_id: str, session: Session = Depends(get_session)) -> dict[str, str]:
    """Delete a saved architecture project."""
    record = session.get(ProjectRecord, project_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Project not found")
    session.delete(record)
    session.commit()
    return {"status": "deleted", "id": project_id}
