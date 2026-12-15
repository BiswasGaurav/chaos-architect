"use client";

import { useEffect, useRef, useState } from "react";
import {
  CheckCircle,
  Lightning,
  ShieldWarning,
  SlidersHorizontal,
  Sparkle,
  Trash,
  Wrench,
} from "@phosphor-icons/react";
import { fetchSimulationById } from "@/lib/api";
import { useArchitectStore } from "@/store/useArchitectStore";
import type { EdgeKind, FindingSeverity } from "@/types/chaos";

interface NumericInputProps {
  id?: string;
  value: number | null;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  allowNull?: boolean;
  placeholder?: string;
  onCommit: (next: number | null) => void;
  className?: string;
}

function NumericInput({
  id,
  value,
  min,
  max,
  step = 1,
  integer = false,
  allowNull = false,
  disabled = false,
  placeholder,
  onCommit,
  className = "",
}: NumericInputProps & { disabled?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const displayed = draft !== null ? draft : value === null ? "" : String(value);

  function normalizeNumber(parsed: number): number {
    let clamped = integer ? Math.round(parsed) : parsed;
    if (min !== undefined) clamped = Math.max(min, clamped);
    if (max !== undefined) clamped = Math.min(max, clamped);
    return clamped;
  }

  function commitRaw(raw: string) {
    const trimmed = raw.trim();
    if (trimmed === "") {
      if (allowNull) {
        onCommit(null);
      } else {
        onCommit(min ?? 0);
      }
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    onCommit(normalizeNumber(parsed));
  }

  return (
    <input
      id={id}
      type="number"
      inputMode={integer ? "numeric" : "decimal"}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      placeholder={placeholder}
      value={displayed}
      onFocus={() => setDraft(value === null ? "" : String(value))}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const trimmed = raw.trim();
        if (trimmed === "" && allowNull) {
          onCommit(null);
          return;
        }
        const parsed = Number(trimmed);
        if (trimmed !== "" && Number.isFinite(parsed)) {
          if (integer && !Number.isInteger(parsed)) {
            return;
          }
          if (min === undefined || parsed >= min) {
            onCommit(max !== undefined ? Math.min(max, parsed) : parsed);
          }
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.currentTarget.blur();
        }
      }}
      onBlur={(e) => {
        commitRaw(e.currentTarget.value);
        setDraft(null);
      }}
      className={className}
    />
  );
}

const SEVERITY_PILL: Record<FindingSeverity, { bg: string; fg: string }> = {
  critical: { bg: "var(--pastel-red-bg)", fg: "var(--pastel-red-fg)" },
  high: { bg: "var(--pastel-yellow-bg)", fg: "var(--pastel-yellow-fg)" },
  medium: { bg: "var(--pastel-blue-bg)", fg: "var(--pastel-blue-fg)" },
  low: { bg: "var(--bg-bone)", fg: "var(--text-muted)" },
};

export function FindingsList() {
  const [historyError, setHistoryError] = useState<string | null>(null);
  const historyReqSeqRef = useRef(0);
  const historyControllerRef = useRef<AbortController | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const nodes = useArchitectStore((s) => s.nodes);
  const edges = useArchitectStore((s) => s.edges);
  const graphLoadSeq = useArchitectStore((s) => s.graphLoadSeq);
  const selectedNodeId = useArchitectStore((s) => s.selectedNodeId);
  const selectedEdgeId = useArchitectStore((s) => s.selectedEdgeId);
  const inspectorTab = useArchitectStore((s) => s.inspectorTab);
  const targetNodeId = useArchitectStore((s) => s.targetNodeId);

  const findings = useArchitectStore((s) => s.findings);
  const ticks = useArchitectStore((s) => s.ticks);
  const activeTickIndex = useArchitectStore((s) => s.activeTickIndex);
  const attackChains = useArchitectStore((s) => s.attackChains);
  const patches = useArchitectStore((s) => s.patches);
  const appliedPatchIds = useArchitectStore((s) => s.appliedPatchIds);
  const resilienceScore = useArchitectStore((s) => s.resilienceScore);
  const previousScore = useArchitectStore((s) => s.previousScore);
  const executiveSummary = useArchitectStore((s) => s.executiveSummary);
  const isStreaming = useArchitectStore((s) => s.isStreaming);
  const streamError = useArchitectStore((s) => s.streamError);
  const recentSimulations = useArchitectStore((s) => s.recentSimulations);

  const setInspectorTab = useArchitectStore((s) => s.setInspectorTab);
  const highlightNodes = useArchitectStore((s) => s.highlightNodes);
  const setTargetNodeId = useArchitectStore((s) => s.setTargetNodeId);
  const applyPatch = useArchitectStore((s) => s.applyPatch);
  const loadSimulationResult = useArchitectStore((s) => s.loadSimulationResult);
  const updateNodeLabel = useArchitectStore((s) => s.updateNodeLabel);
  const updateNodeConfig = useArchitectStore((s) => s.updateNodeConfig);
  const updateEdgeData = useArchitectStore((s) => s.updateEdgeData);
  const deleteSelected = useArchitectStore((s) => s.deleteSelected);

  useEffect(() => {
    historyReqSeqRef.current += 1;
    historyControllerRef.current?.abort();
  }, [graphLoadSeq]);

  useEffect(() => {
    return () => {
      historyControllerRef.current?.abort();
    };
  }, []);

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;
  const selectedEdge = edges.find((e) => e.id === selectedEdgeId) ?? null;

  const activeTick =
    activeTickIndex >= 0 ? ticks[activeTickIndex] ?? null : null;

  const internetIds = new Set(
    nodes.filter((n) => n.data.kind === "internet").map((n) => n.id)
  );

  const sortedNodeMetrics = activeTick
    ? Object.values(activeTick.metrics)
        .filter((m) => !internetIds.has(m.node_id))
        .sort((a, b) => {
          const rank = { crashed: 0, degraded: 1, healthy: 2 };
          if (rank[a.status] !== rank[b.status]) {
            return rank[a.status] - rank[b.status];
          }
          return b.utilization_pct - a.utilization_pct;
        })
    : [];

  return (
    <aside
      aria-label="Architecture Inspector"
      className="w-full lg:w-[360px] shrink-0 border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] flex flex-col h-full"
    >
      <div
        role="tablist"
        aria-label="Inspector panels"
        className="px-3 pt-2.5 border-b border-[var(--border-hairline)] flex items-center gap-2.5 overflow-x-auto"
        onKeyDown={(e) => {
          const tabs = ["findings", "red_team", "editor"] as const;
          const idx = tabs.indexOf(inspectorTab);
          if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            e.preventDefault();
            const delta = e.key === "ArrowRight" ? 1 : -1;
            const nextIdx = (idx + delta + tabs.length) % tabs.length;
            setInspectorTab(tabs[nextIdx]);
            tabRefs.current[nextIdx]?.focus();
          }
        }}
      >
        <button
          ref={(el) => {
            tabRefs.current[0] = el;
          }}
          type="button"
          role="tab"
          aria-selected={inspectorTab === "findings"}
          onClick={() => setInspectorTab("findings")}
          className={`pb-2.5 text-[11.5px] font-medium border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
            inspectorTab === "findings"
              ? "border-[var(--text-primary)] text-[var(--text-primary)]"
              : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <ShieldWarning size={14} weight="bold" />
          Blast & Findings
          {findings.length > 0 && (
            <span className="font-mono text-[10px] px-1.5 py-[1px] rounded-full bg-[var(--bg-bone)] text-[var(--text-body)]">
              {findings.length}
            </span>
          )}
        </button>

        <button
          ref={(el) => {
            tabRefs.current[1] = el;
          }}
          type="button"
          role="tab"
          aria-selected={inspectorTab === "red_team"}
          onClick={() => setInspectorTab("red_team")}
          className={`pb-2.5 text-[11.5px] font-medium border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
            inspectorTab === "red_team"
              ? "border-[var(--text-primary)] text-[var(--text-primary)]"
              : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Sparkle size={14} weight="bold" />
          AI Red-Team
          {patches.length > 0 && (
            <span className="font-mono text-[10px] px-1.5 py-[1px] rounded-full bg-[var(--pastel-blue-bg)] text-[var(--pastel-blue-fg)]">
              {patches.length}
            </span>
          )}
        </button>

        <button
          ref={(el) => {
            tabRefs.current[2] = el;
          }}
          type="button"
          role="tab"
          aria-selected={inspectorTab === "editor"}
          onClick={() => setInspectorTab("editor")}
          className={`pb-2.5 text-[11.5px] font-medium border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
            inspectorTab === "editor"
              ? "border-[var(--text-primary)] text-[var(--text-primary)]"
              : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <SlidersHorizontal size={14} weight="bold" />
          Inspector
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {streamError && (
          <div className="rounded-[8px] border border-[var(--pastel-red-border)] bg-[var(--pastel-red-bg)] p-3 text-[12px] text-[var(--pastel-red-fg)]">
            {streamError}
          </div>
        )}

        {inspectorTab === "findings" && (
          <>
            {resilienceScore !== null && (
              <div className="surface-card p-3.5 flex items-center justify-between">
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Resilience Score
                  </div>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span className="font-editorial text-[28px] text-[var(--text-primary)]">
                      {resilienceScore}
                    </span>
                    <span className="font-mono text-[12px] text-[var(--text-muted)]">
                      / 100
                    </span>
                    {previousScore !== null && previousScore !== resilienceScore && (
                      <span
                        className="font-mono text-[11px] px-1.5 py-0.5 rounded-full"
                        style={
                          resilienceScore > previousScore
                            ? {
                                background: "var(--pastel-green-bg)",
                                color: "var(--pastel-green-fg)",
                              }
                            : {
                                background: "var(--pastel-red-bg)",
                                color: "var(--pastel-red-fg)",
                              }
                        }
                      >
                        {previousScore} to {resilienceScore}
                      </span>
                    )}
                  </div>
                </div>
                <span
                  className="rounded-full px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.05em]"
                  style={
                    resilienceScore >= 85
                      ? {
                          background: "var(--pastel-green-bg)",
                          color: "var(--pastel-green-fg)",
                        }
                      : resilienceScore >= 60
                        ? {
                            background: "var(--pastel-yellow-bg)",
                            color: "var(--pastel-yellow-fg)",
                          }
                        : {
                            background: "var(--pastel-red-bg)",
                            color: "var(--pastel-red-fg)",
                          }
                  }
                >
                  {resilienceScore >= 85
                    ? "HARDENED"
                    : resilienceScore >= 60
                      ? "MODERATE"
                      : "FRAGILE"}
                </span>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Deterministic Structural Audit
                </span>
                {isStreaming && (
                  <span className="font-mono text-[10px] text-[var(--pastel-blue-fg)]">
                    Streaming...
                  </span>
                )}
              </div>

              {findings.length === 0 ? (
                <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 text-[12px] text-[var(--text-muted)] leading-relaxed">
                  {ticks.length > 0
                    ? "Zero deterministic structural vulnerabilities flagged on this topology."
                    : "Click Run Chaos to run NetworkX structural rules and watch failure cascades unfold."}
                </div>
              ) : (
                <div className="space-y-2">
                  {findings.map((finding) => {
                    const pill = SEVERITY_PILL[finding.severity];
                    return (
                      <button
                        key={finding.id}
                        type="button"
                        onMouseEnter={() =>
                          highlightNodes(finding.affected_node_ids)
                        }
                        onMouseLeave={() => highlightNodes([])}
                        onFocus={() => highlightNodes(finding.affected_node_ids)}
                        onBlur={() => highlightNodes([])}
                        onClick={() => highlightNodes(finding.affected_node_ids)}
                        className="w-full text-left surface-card p-3 space-y-1.5 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="rounded-full px-2 py-0.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.05em]"
                            style={{ background: pill.bg, color: pill.fg }}
                          >
                            {finding.severity}
                          </span>
                          <span className="font-mono text-[10px] text-[var(--text-muted)] truncate">
                            {finding.affected_node_ids.join(", ")}
                          </span>
                        </div>
                        <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                          {finding.title}
                        </div>
                        <p className="text-[11.5px] text-[var(--text-muted)] leading-relaxed">
                          {finding.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {sortedNodeMetrics.length > 0 && (
              <div>
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)] mb-2">
                  Node Telemetry (Tick {activeTick?.tick})
                </div>
                <div className="border border-[var(--border-hairline)] rounded-[8px] overflow-hidden divide-y divide-[var(--border-hairline)]">
                  {sortedNodeMetrics.map((m) => (
                    <div
                      key={m.node_id}
                      tabIndex={0}
                      onMouseEnter={() => highlightNodes([m.node_id])}
                      onMouseLeave={() => highlightNodes([])}
                      onFocus={() => highlightNodes([m.node_id])}
                      onBlur={() => highlightNodes([])}
                      className="px-3 py-2 flex items-center justify-between gap-2 bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] text-[11.5px] focus:outline-none focus:bg-[var(--bg-surface-hover)]"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] font-medium text-[var(--text-primary)] truncate">
                          {m.node_id}
                        </div>
                        {m.reason && (
                          <div className="text-[10.5px] text-[var(--text-muted)] truncate">
                            {m.reason}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                        <span className="text-[var(--text-body)]">
                          {Math.round(m.incoming_rps)}r/s
                        </span>
                        <span
                          className="rounded-full px-2 py-0.5 text-[9.5px] uppercase"
                          style={
                            m.status === "crashed"
                              ? {
                                  background: "var(--pastel-red-bg)",
                                  color: "var(--pastel-red-fg)",
                                }
                              : m.status === "degraded"
                                ? {
                                    background: "var(--pastel-yellow-bg)",
                                    color: "var(--pastel-yellow-fg)",
                                  }
                                : {
                                    background: "var(--pastel-green-bg)",
                                    color: "var(--pastel-green-fg)",
                                  }
                          }
                        >
                          {m.utilization_pct.toFixed(0)}%
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {inspectorTab === "red_team" && (
          <>
            {executiveSummary ? (
              <div className="surface-card p-3.5 space-y-1.5">
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Pre-Mortem Summary
                </div>
                <p className="text-[12.5px] text-[var(--text-body)] leading-[1.6]">
                  {executiveSummary}
                </p>
              </div>
            ) : (
              <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 text-[12px] text-[var(--text-muted)] leading-relaxed">
                Run a chaos simulation to generate adversarial exploit chains and
                executable canvas patches.
              </div>
            )}

            {attackChains.length > 0 && (
              <div className="space-y-2.5">
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Adversarial Attack Chains
                </div>
                {attackChains.map((chain, idx) => {
                  const pill = SEVERITY_PILL[chain.severity ?? "high"];
                  return (
                    <div
                      key={`${chain.title}-${idx}`}
                      tabIndex={0}
                      onMouseEnter={() =>
                        highlightNodes(chain.compromised_nodes)
                      }
                      onMouseLeave={() => highlightNodes([])}
                      onFocus={() => highlightNodes(chain.compromised_nodes)}
                      onBlur={() => highlightNodes([])}
                      className="surface-card p-3.5 space-y-2 focus:outline-none focus:border-[var(--text-primary)]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="rounded-full px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.05em]"
                          style={{ background: pill.bg, color: pill.fg }}
                        >
                          {chain.severity ?? "high"}
                        </span>
                        <span className="font-mono text-[10px] text-[var(--text-muted)]">
                          entry: {chain.attacker_entry_node}
                        </span>
                      </div>
                      <div className="text-[13px] font-medium text-[var(--text-primary)]">
                        {chain.title}
                      </div>
                      <ol className="space-y-1 pl-4 list-decimal text-[11.5px] text-[var(--text-body)] leading-relaxed">
                        {chain.step_by_step_exploit.map((step, sIdx) => (
                          <li key={sIdx}>{step}</li>
                        ))}
                      </ol>
                      <div className="pt-1.5 border-t border-[var(--border-hairline)] text-[11px] text-[var(--pastel-red-fg)] font-medium">
                        Impact: {chain.estimated_impact}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {patches.length > 0 && (
              <div className="space-y-2.5">
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Executable Canvas Remediations
                </div>
                {patches.map((patch) => {
                  const isApplied = appliedPatchIds.includes(patch.id);
                  return (
                    <div key={patch.id} className="surface-card p-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                            {patch.title}
                          </div>
                          <div className="font-mono text-[10px] text-[var(--text-muted)] mt-0.5">
                            {patch.action} · target: {patch.target_id}
                          </div>
                        </div>
                      </div>
                      <p className="text-[11.5px] text-[var(--text-muted)] leading-relaxed">
                        {patch.explanation}
                      </p>
                      <button
                        type="button"
                        disabled={isApplied || isStreaming}
                        onClick={() => applyPatch(patch)}
                        style={
                          isApplied
                            ? {
                                background: "var(--pastel-green-bg)",
                                color: "var(--pastel-green-fg)",
                                borderColor: "var(--pastel-green-border)",
                              }
                            : undefined
                        }
                        className={`w-full h-8 rounded-[5px] text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                          isApplied ? "border cursor-default" : "btn-primary"
                        }`}
                      >
                        {isApplied ? (
                          <>
                            <CheckCircle size={14} weight="bold" />
                            Applied to Canvas
                          </>
                        ) : (
                          <>
                            <Wrench size={13} weight="bold" />
                            Apply Fix
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {inspectorTab === "editor" && (
          <div className="space-y-4">
            {selectedNode ? (
              <fieldset disabled={isStreaming} className="surface-card p-3.5 space-y-3 min-w-0 disabled:opacity-70">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">
                      Selected Node
                    </div>
                    <div className="font-mono text-[12px] text-[var(--text-primary)] mt-0.5">
                      {selectedNode.id}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={deleteSelected}
                    aria-label="Delete selected node"
                    className="h-7 px-2 rounded-[5px] border border-[var(--pastel-red-border)] bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Trash size={12} weight="bold" />
                    Delete
                  </button>
                </div>

                <div>
                  <label
                    htmlFor="node-label-input"
                    className="block font-mono text-[10px] uppercase text-[var(--text-muted)] mb-1"
                  >
                    Label
                  </label>
                  <input
                    id="node-label-input"
                    type="text"
                    value={selectedNode.data.label}
                    onChange={(e) =>
                      updateNodeLabel(selectedNode.id, e.target.value)
                    }
                    className="w-full h-8 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-[12px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--text-primary)]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="node-max-rps-input"
                      className="block font-mono text-[10px] uppercase text-[var(--text-muted)] mb-1"
                    >
                      Max RPS / Replica
                    </label>
                    <NumericInput
                      id="node-max-rps-input"
                      integer
                      min={1}
                      value={selectedNode.data.config.max_rps}
                      onCommit={(val) =>
                        updateNodeConfig(selectedNode.id, {
                          max_rps: val ?? 1,
                        })
                      }
                      className="w-full h-8 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 font-mono text-[12px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="node-replicas-input"
                      className="block font-mono text-[10px] uppercase text-[var(--text-muted)] mb-1"
                    >
                      Replicas
                    </label>
                    <NumericInput
                      id="node-replicas-input"
                      integer
                      min={1}
                      max={32}
                      value={selectedNode.data.config.replicas}
                      onCommit={(val) =>
                        updateNodeConfig(selectedNode.id, {
                          replicas: val ?? 1,
                        })
                      }
                      className="w-full h-8 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 font-mono text-[12px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--text-primary)]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="node-latency-input"
                      className="block font-mono text-[10px] uppercase text-[var(--text-muted)] mb-1"
                    >
                      Latency (ms)
                    </label>
                    <NumericInput
                      id="node-latency-input"
                      integer
                      min={0}
                      value={selectedNode.data.config.latency_ms}
                      onCommit={(val) =>
                        updateNodeConfig(selectedNode.id, {
                          latency_ms: val ?? 0,
                        })
                      }
                      className="w-full h-8 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 font-mono text-[12px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="node-cost-input"
                      className="block font-mono text-[10px] uppercase text-[var(--text-muted)] mb-1"
                    >
                      Cost / 1k Calls ($)
                    </label>
                    <NumericInput
                      id="node-cost-input"
                      min={0}
                      step={0.5}
                      value={selectedNode.data.config.cost_per_1k_calls}
                      onCommit={(val) =>
                        updateNodeConfig(selectedNode.id, {
                          cost_per_1k_calls: val ?? 0,
                        })
                      }
                      className="w-full h-8 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 font-mono text-[12px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--text-primary)]"
                    />
                  </div>
                </div>

                {selectedNode.data.kind !== "internet" && (
                  <button
                    type="button"
                    onClick={() =>
                      setTargetNodeId(
                        targetNodeId === selectedNode.id
                          ? null
                          : selectedNode.id
                      )
                    }
                    style={
                      targetNodeId === selectedNode.id
                        ? {
                            background: "var(--pastel-yellow-bg)",
                            color: "var(--pastel-yellow-fg)",
                            borderColor: "var(--pastel-yellow-border)",
                          }
                        : undefined
                    }
                    className={`w-full h-8 rounded-[5px] border text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      targetNodeId === selectedNode.id
                        ? ""
                        : "border-[var(--border-hairline)] bg-[var(--bg-bone)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <Lightning size={13} weight="bold" />
                    {targetNodeId === selectedNode.id
                      ? "Armed: Crash This Node at Tick 2"
                      : "Arm Node Fault (Kill at Tick 2)"}
                  </button>
                )}

                <div className="space-y-2 pt-1 border-t border-[var(--border-hairline)]">
                  <label className="flex items-center justify-between text-[12px] text-[var(--text-body)] cursor-pointer">
                    <span>Exposed to Public Internet</span>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedNode.data.config.is_public)}
                      onChange={(e) =>
                        updateNodeConfig(selectedNode.id, {
                          is_public: e.target.checked,
                        })
                      }
                      className="accent-[var(--text-primary)]"
                    />
                  </label>
                  <label className="flex items-center justify-between text-[12px] text-[var(--text-body)] cursor-pointer">
                    <span>Authentication Enforced</span>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedNode.data.config.has_auth)}
                      onChange={(e) =>
                        updateNodeConfig(selectedNode.id, {
                          has_auth: e.target.checked,
                        })
                      }
                      className="accent-[var(--text-primary)]"
                    />
                  </label>
                  <label className="flex items-center justify-between text-[12px] text-[var(--text-body)] cursor-pointer">
                    <span>Built-in Rate Limit</span>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedNode.data.config.has_rate_limit)}
                      onChange={(e) =>
                        updateNodeConfig(selectedNode.id, {
                          has_rate_limit: e.target.checked,
                        })
                      }
                      className="accent-[var(--text-primary)]"
                    />
                  </label>
                </div>
              </fieldset>
            ) : selectedEdge ? (
              <fieldset disabled={isStreaming} className="surface-card p-3.5 space-y-3 min-w-0 disabled:opacity-70">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">
                      Selected Edge
                    </div>
                    <div className="font-mono text-[12px] text-[var(--text-primary)] mt-0.5">
                      {selectedEdge.id}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={deleteSelected}
                    aria-label="Delete selected edge"
                    className="h-7 px-2 rounded-[5px] border border-[var(--pastel-red-border)] bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash size={12} weight="bold" />
                    Delete
                  </button>
                </div>

                <div>
                  <label
                    htmlFor="edge-kind-select"
                    className="block font-mono text-[10px] uppercase text-[var(--text-muted)] mb-1"
                  >
                    Protocol / Kind
                  </label>
                  <select
                    id="edge-kind-select"
                    value={selectedEdge.data?.kind ?? "sync_http"}
                    onChange={(e) =>
                      updateEdgeData(selectedEdge.id, {
                        kind: e.target.value as EdgeKind,
                      })
                    }
                    className="w-full h-8 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-[12px] text-[var(--text-primary)]"
                  >
                    <option value="sync_http">sync_http</option>
                    <option value="async_queue">async_queue</option>
                    <option value="cache_lookup">cache_lookup</option>
                    <option value="db_query">db_query</option>
                  </select>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label
                      htmlFor="edge-timeout-input"
                      className="block font-mono text-[10px] uppercase text-[var(--text-muted)] mb-1"
                    >
                      Timeout (ms)
                    </label>
                    <NumericInput
                      id="edge-timeout-input"
                      integer
                      min={50}
                      allowNull
                      placeholder="None"
                      value={selectedEdge.data?.timeout_ms ?? null}
                      onCommit={(val) =>
                        updateEdgeData(selectedEdge.id, {
                          timeout_ms: val,
                        })
                      }
                      className="w-full h-8 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 font-mono text-[12px] text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="edge-retries-input"
                      className="block font-mono text-[10px] uppercase text-[var(--text-muted)] mb-1"
                    >
                      Retries
                    </label>
                    <NumericInput
                      id="edge-retries-input"
                      integer
                      min={0}
                      max={10}
                      value={selectedEdge.data?.retries ?? 0}
                      onCommit={(val) =>
                        updateEdgeData(selectedEdge.id, {
                          retries: val ?? 0,
                        })
                      }
                      className="w-full h-8 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 font-mono text-[12px] text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="edge-multiplier-input"
                      className="block font-mono text-[10px] uppercase text-[var(--text-muted)] mb-1"
                    >
                      Multiplier
                    </label>
                    <NumericInput
                      id="edge-multiplier-input"
                      min={0.1}
                      step={0.1}
                      value={selectedEdge.data?.traffic_multiplier ?? 1}
                      onCommit={(val) =>
                        updateEdgeData(selectedEdge.id, {
                          traffic_multiplier: val ?? 1,
                        })
                      }
                      className="w-full h-8 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 font-mono text-[12px] text-[var(--text-primary)]"
                    />
                  </div>
                </div>
              </fieldset>
            ) : (
              <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 text-[12px] text-[var(--text-muted)] leading-relaxed">
                Select any service node or dependency edge on the canvas to adjust
                capacity, replicas, authentication, or timeout thresholds.
              </div>
            )}

            {recentSimulations.length > 0 && (
              <div>
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)] mb-2">
                  Recent Run History
                </div>
                {historyError && (
                  <div className="mb-2 rounded-[6px] border border-[var(--pastel-red-border)] bg-[var(--pastel-red-bg)] px-2.5 py-1.5 text-[11px] text-[var(--pastel-red-fg)]">
                    {historyError}
                  </div>
                )}
                <div className="border border-[var(--border-hairline)] rounded-[8px] divide-y divide-[var(--border-hairline)] overflow-hidden">
                  {recentSimulations.slice(0, 6).map((sim) => (
                    <button
                      key={sim.id}
                      type="button"
                      disabled={isStreaming}
                      onClick={() => {
                        setHistoryError(null);
                        historyControllerRef.current?.abort();
                        const controller = new AbortController();
                        historyControllerRef.current = controller;
                        historyReqSeqRef.current += 1;
                        const reqSeq = historyReqSeqRef.current;
                        void fetchSimulationById(sim.id, controller.signal)
                          .then((res) => {
                            if (historyReqSeqRef.current !== reqSeq) return;
                            loadSimulationResult(res);
                          })
                          .catch((err) => {
                            if (
                              (err as Error)?.name === "AbortError" ||
                              historyReqSeqRef.current !== reqSeq
                            ) {
                              return;
                            }
                            setHistoryError(
                              err instanceof Error
                                ? err.message
                                : "Failed to load past simulation run."
                            );
                          });
                      }}
                      className="w-full text-left px-3 py-2 bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] flex items-center justify-between gap-2 text-[11.5px] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--text-primary)] truncate">
                          {sim.graph_name}
                        </div>
                        <div className="font-mono text-[10px] text-[var(--text-muted)]">
                          {sim.scenario} · {sim.base_rps} rps
                        </div>
                      </div>
                      <span className="font-mono text-[11px] font-medium px-2 py-0.5 rounded-full bg-[var(--bg-bone)] text-[var(--text-primary)]">
                        {sim.resilience_score ?? "--"}/100
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
