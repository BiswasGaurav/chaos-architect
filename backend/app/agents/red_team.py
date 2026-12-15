import json
import logging
import httpx
from app.config import settings
from app.engine.scoring import compute_resilience_score
from app.models.graph import ArchitectureGraph
from app.models.simulation import (
    AttackChain,
    Finding,
    GraphPatch,
    RedTeamReport,
    ScenarioType,
    SimulationTick,
)


def _deterministic_red_team(
    graph: ArchitectureGraph,
    findings: list[Finding],
    ticks: list[SimulationTick],
    scenario: ScenarioType,
) -> RedTeamReport:
    score = compute_resilience_score(graph, findings, ticks)
    node_map = {n.id: n for n in graph.nodes}
    internet_ids = {n.id for n in graph.nodes if n.kind == "internet"}
    default_entry = next((n.id for n in graph.nodes if n.kind == "internet"), "internet")

    attack_chains: list[AttackChain] = []
    patches: list[GraphPatch] = []
    seen_patch_ids: set[str] = set()

    def add_patch(patch: GraphPatch) -> None:
        if patch.id not in seen_patch_ids:
            seen_patch_ids.add(patch.id)
            patches.append(patch)

    peak_daily_cost = max((t.estimated_daily_cost_usd for t in ticks), default=0.0)
    crashed_nodes = sorted({
        nid
        for t in ticks
        for nid, metric in t.metrics.items()
        if nid not in internet_ids and metric.status == "crashed"
    })

    # 1. Exposed database/cache exploit chain
    exposed_dbs = [
        n for n in graph.nodes
        if n.kind in ("database", "cache")
        and (
            n.config.is_public
            or any(e.source in node_map and node_map[e.source].kind == "internet" and e.target == n.id for e in graph.edges)
        )
    ]
    for db in exposed_dbs:
        attack_chains.append(
            AttackChain(
                title=f"Direct Internet Exposure on {db.label}",
                severity="critical",
                attacker_entry_node=default_entry,
                compromised_nodes=[db.id],
                step_by_step_exploit=[
                    f"External scanner probes host ports mapped directly to {db.label}.",
                    "Credential stuffing or default configuration leaks internal state without traversing API authentication.",
                    "Automated dump saturates connection pool and halts legitimate transactions.",
                ],
                estimated_impact=f"Full data plane breach and immediate availability loss on {db.label}.",
            )
        )
        add_patch(
            GraphPatch(
                id=f"patch-private-{db.id}",
                title=f"Isolate {db.label} to private network",
                explanation=f"Remove public port exposure from {db.label} and sever direct internet edge.",
                action="make_private",
                target_id=db.id,
            )
        )

    # 2. Cost abuse / bot flood onto unthrottled API + External AI
    unthrottled_apis = [
        n for n in graph.nodes
        if n.kind == "api_service" and any(f.id == f"no-ratelimit-{n.id}" for f in findings)
    ]
    ai_nodes = [n for n in graph.nodes if n.kind == "external_ai"]
    for api in unthrottled_apis:
        compromised = [api.id] + [n.id for n in ai_nodes]
        if any(n.kind == "database" for n in graph.nodes):
            compromised.extend(n.id for n in graph.nodes if n.kind == "database")
        cost_note = (
            f"Projected ${peak_daily_cost:,.0f}/day external API burn and full worker saturation."
            if peak_daily_cost > 0
            else "Complete worker starvation and 502 error cascade across upstream clients."
        )
        attack_chains.append(
            AttackChain(
                title=f"Unthrottled Flood & Cost Amplification via {api.label}",
                severity="high",
                attacker_entry_node=default_entry,
                compromised_nodes=compromised,
                step_by_step_exploit=[
                    f"Automated botnet sends sustained requests into {api.label} without rate limits.",
                    "Missing edge rate enforcement forwards every request into synchronous handlers.",
                    "Downstream capacity is exhausted, triggering cascading timeouts and runaway spend.",
                ],
                estimated_impact=cost_note,
            )
        )
        add_patch(
            GraphPatch(
                id=f"patch-rl-{api.id}",
                title=f"Insert Rate Limiter before {api.label}",
                explanation=f"Add an edge rate limiter ahead of {api.label} to cap burst floods before worker exhaustion.",
                action="insert_node_before",
                target_id=api.id,
                new_node_kind="rate_limiter",
            )
        )

    # 3. Unbounded sync_http hang propagation
    unbounded_edges = [
        e for e in graph.edges
        if e.kind == "sync_http"
        and e.timeout_ms is None
        and e.source in node_map
        and node_map[e.source].kind != "internet"
        and e.target in node_map
        and node_map[e.target].kind in ("external_ai", "external_api", "api_service", "worker")
    ]
    if unbounded_edges:
        first_edge = unbounded_edges[0]
        src_label = node_map[first_edge.source].label
        dst_label = node_map[first_edge.target].label
        attack_chains.append(
            AttackChain(
                title=f"Synchronous Thread-Pool Exhaustion ({src_label} -> {dst_label})",
                severity="high",
                attacker_entry_node=default_entry,
                compromised_nodes=[first_edge.target, first_edge.source],
                step_by_step_exploit=[
                    f"{dst_label} experiences elevated latency or partial outage.",
                    f"{src_label} opens synchronous connections with no timeout_ms ceiling.",
                    "All worker threads block indefinitely, taking down unrelated health and read endpoints.",
                ],
                estimated_impact="100% caller collapse triggered by a single degraded downstream dependency.",
            )
        )
    for edge in unbounded_edges:
        add_patch(
            GraphPatch(
                id=f"patch-timeout-{edge.id}",
                title=f"Set 5000ms timeout on {edge.source} -> {edge.target}",
                explanation=f"Bound synchronous call from {edge.source} to {edge.target} so upstream workers fail fast instead of hanging.",
                action="set_edge_timeout",
                target_id=edge.id,
                timeout_ms=5000,
            )
        )

    # 4. Single Point of Failure replication patches
    for finding in findings:
        if finding.id.startswith("spof-") and finding.affected_node_ids:
            nid = finding.affected_node_ids[0]
            node = node_map.get(nid)
            if node and node.config.replicas < 2:
                add_patch(
                    GraphPatch(
                        id=f"patch-replicas-{nid}",
                        title=f"Scale {node.label} to 3 replicas",
                        explanation=f"Eliminate single point of failure on {node.label} and triple available throughput capacity.",
                        action="increase_replicas",
                        target_id=nid,
                        replicas=3,
                    )
                )

    # 5. Unauthenticated public service patch
    for finding in findings:
        if finding.id.startswith("unauth-path-") and finding.affected_node_ids:
            nid = finding.affected_node_ids[0]
            node = node_map.get(nid)
            if node:
                add_patch(
                    GraphPatch(
                        id=f"patch-auth-{nid}",
                        title=f"Require authentication on {node.label}",
                        explanation=f"Reject unauthenticated requests before reaching downstream AI or database operations.",
                        action="enable_auth",
                        target_id=nid,
                    )
                )

    if not attack_chains:
        if crashed_nodes:
            attack_chains.append(
                AttackChain(
                    title=f"Capacity Saturation Under '{scenario}'",
                    severity="medium",
                    attacker_entry_node=default_entry,
                    compromised_nodes=crashed_nodes,
                    step_by_step_exploit=[
                        f"Workload pattern '{scenario}' exceeds provisioned node capacity.",
                        f"Impacted components ({', '.join(crashed_nodes)}) transition into crashed state.",
                    ],
                    estimated_impact="Degraded availability during sustained peak traffic.",
                )
            )
        else:
            attack_chains.append(
                AttackChain(
                    title="No Exploitable Critical Paths Observed",
                    severity="low",
                    attacker_entry_node=default_entry,
                    compromised_nodes=[],
                    step_by_step_exploit=[
                        "Edge rate limits, bounded timeouts, and multi-replica services absorbed simulated load.",
                    ],
                    estimated_impact="System maintained availability with zero cascading failures.",
                )
            )

    if score >= 85:
        summary = (
            f"Resilient topology ({score}/100) under '{scenario}'. "
            f"Key boundaries are bounded and {len(crashed_nodes)} nodes collapsed during simulation."
        )
    else:
        summary = (
            f"Fragile topology ({score}/100) under '{scenario}'. "
            f"Detected {len(findings)} structural weaknesses and {len(crashed_nodes)} collapsed nodes "
            f"({', '.join(crashed_nodes) if crashed_nodes else 'none'}). "
            f"Apply the {len(patches)} targeted remediation patches below to harden the stack."
        )

    return RedTeamReport(
        resilience_score=score,
        executive_summary=summary,
        attack_chains=attack_chains,
        suggested_patches=patches,
    )


async def run_red_team_analysis(
    graph: ArchitectureGraph,
    findings: list[Finding],
    ticks: list[SimulationTick],
    scenario: ScenarioType,
) -> RedTeamReport:
    """Synthesize structured attack chains and executable GraphPatch remediations."""
    baseline = _deterministic_red_team(graph, findings, ticks, scenario)

    if not settings.openai_api_key:
        return baseline

    valid_node_ids = {n.id for n in graph.nodes}
    valid_edge_ids = {e.id for e in graph.edges}
    prompt_payload = {
        "scenario": scenario,
        "nodes": [n.model_dump() for n in graph.nodes],
        "edges": [e.model_dump() for e in graph.edges],
        "findings": [f.model_dump() for f in findings],
        "final_tick": ticks[-1].model_dump() if ticks else None,
        "deterministic_score": baseline.resilience_score,
    }

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                f"{settings.openai_base_url.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {settings.openai_api_key}"},
                json={
                    "model": settings.openai_model,
                    "response_format": {"type": "json_object"},
                    "messages": [
                        {
                            "role": "system",
                            "content": (
                                "You are a principal distributed systems security engineer. "
                                "Return JSON matching RedTeamReport: resilience_score (int 0-100), "
                                "executive_summary (str), attack_chains (list of AttackChain), "
                                "suggested_patches (list of GraphPatch referencing exact existing node or edge IDs). "
                                "Use plain technical prose without emojis."
                            ),
                        },
                        {"role": "user", "content": json.dumps(prompt_payload)},
                    ],
                },
            )
            resp.raise_for_status()
            content = resp.json()["choices"][0]["message"]["content"]
            parsed = RedTeamReport.model_validate_json(content)
            # Keep deterministic score consistency and filter patches to valid target types and parameters
            def _is_valid_patch(patch: GraphPatch) -> bool:
                if patch.action == "set_edge_timeout":
                    return (
                        patch.target_id in valid_edge_ids
                        and patch.timeout_ms is not None
                        and 1 <= patch.timeout_ms <= 600_000
                    )
                if patch.target_id not in valid_node_ids or patch.target_id in internet_ids:
                    return False
                if patch.action == "increase_replicas" and (
                    patch.replicas is None or not (1 <= patch.replicas <= 1000)
                ):
                    return False
                return True

            valid_patches = [p for p in parsed.suggested_patches if _is_valid_patch(p)]
            return RedTeamReport(
                resilience_score=baseline.resilience_score,
                executive_summary=parsed.executive_summary,
                attack_chains=parsed.attack_chains or baseline.attack_chains,
                suggested_patches=valid_patches or baseline.suggested_patches,
            )
    except Exception:
        logging.getLogger(__name__).warning("Falling back to deterministic red-team analysis", exc_info=True)
        return baseline
