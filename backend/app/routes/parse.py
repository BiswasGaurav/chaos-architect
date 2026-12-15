from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException
from app.models.graph import ArchitectureGraph
from app.models.simulation import (
    ComposeExportRequest,
    ComposeExportResponse,
    ComposeParseRequest,
    ReportExportRequest,
    ReportExportResponse,
)
from app.parsers.compose_parser import export_hardened_compose, parse_compose_to_graph

router = APIRouter(prefix="/api", tags=["parse-export"])


@router.post("/parse/compose", response_model=ArchitectureGraph)
def parse_compose(payload: ComposeParseRequest) -> ArchitectureGraph:
    """Parse docker-compose YAML text into an ArchitectureGraph."""
    try:
        return parse_compose_to_graph(payload.yaml_text, name=payload.name)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/export/compose", response_model=ComposeExportResponse)
def export_compose(payload: ComposeExportRequest) -> ComposeExportResponse:
    """Generate hardened docker-compose.yml and unified diff from current graph."""
    return export_hardened_compose(payload.graph, original_yaml=payload.original_yaml)


def _md_inline(value: str) -> str:
    """Keep single-line Markdown headings and table cells intact."""
    return value.replace("\r", " ").replace("\n", " ").strip()


def _md_table_cell(value: str) -> str:
    """Escape pipe characters inside Markdown table cells."""
    return _md_inline(value).replace("|", "\\|")


@router.post("/export/report", response_model=ReportExportResponse)
def export_report(payload: ReportExportRequest) -> ReportExportResponse:
    """Render a structured Markdown Pre-Mortem Incident Report."""
    timestamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    score = payload.report.resilience_score if payload.report else "N/A"

    lines = [
        f"# ChaosArchitect Pre-Mortem Report: {_md_inline(payload.graph.name)}",
        "",
        f"- **Generated:** {timestamp}",
        f"- **Scenario:** `{payload.scenario}`",
        f"- **Resilience Score:** `{score}/100`",
        f"- **Topology Size:** {len(payload.graph.nodes)} nodes, {len(payload.graph.edges)} edges",
        "",
    ]

    if payload.report:
        lines.extend([
            "## Executive Summary",
            "",
            _md_inline(payload.report.executive_summary),
            "",
        ])

    lines.extend(["## Deterministic Findings", ""])
    if payload.findings:
        for finding in payload.findings:
            lines.append(
                f"- **[{finding.severity.upper()}] {_md_inline(finding.title)}** — {_md_inline(finding.description)}"
            )
    else:
        lines.append("- No critical structural vulnerabilities detected.")
    lines.append("")

    if payload.ticks:
        final_tick = payload.ticks[-1]
        lines.extend([
            f"## Peak Simulation Telemetry (Tick {final_tick.tick})",
            "",
            f"- **Peak Edge RPS:** {final_tick.total_rps:,.1f} req/s",
            f"- **Projected Daily API Cost:** ${final_tick.estimated_daily_cost_usd:,.2f}/day",
            "",
            "| Node | Status | Incoming RPS | Utilization | Reason |",
            "|---|---|---:|---:|---|",
        ])
        for nid, metric in final_tick.metrics.items():
            reason = _md_table_cell(metric.reason or "Nominal")
            lines.append(
                f"| `{_md_table_cell(nid)}` | `{metric.status}` | {metric.incoming_rps:,.1f} | {metric.utilization_pct:.1f}% | {reason} |"
            )
        lines.append("")

    if payload.report and payload.report.attack_chains:
        lines.extend(["## Adversarial Red-Team Attack Chains", ""])
        for idx, chain in enumerate(payload.report.attack_chains, start=1):
            lines.append(f"### {idx}. {_md_inline(chain.title)} (`{chain.severity.upper()}`)")
            lines.append(f"- **Entry:** `{_md_inline(chain.attacker_entry_node)}`")
            lines.append(
                f"- **Compromised Nodes:** {', '.join(f'`{_md_inline(n)}`' for n in chain.compromised_nodes) or 'None'}"
            )
            lines.append(f"- **Impact:** {_md_inline(chain.estimated_impact)}")
            for step_num, step in enumerate(chain.step_by_step_exploit, start=1):
                lines.append(f"  {step_num}. {_md_inline(step)}")
            lines.append("")

    if payload.report and payload.report.suggested_patches:
        lines.extend(["## Recommended Remediations", ""])
        for patch in payload.report.suggested_patches:
            lines.append(
                f"- **{_md_inline(patch.title)}** (`{patch.action}` on `{_md_inline(patch.target_id)}`): {_md_inline(patch.explanation)}"
            )
        lines.append("")

    return ReportExportResponse(markdown="\n".join(lines))
