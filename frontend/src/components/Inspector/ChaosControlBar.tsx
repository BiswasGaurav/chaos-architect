"use client";

import { Play, ShieldCheck, Wrench, X } from "@phosphor-icons/react";
import { SCENARIO_OPTIONS } from "@/lib/nodeCatalog";
import { useArchitectStore } from "@/store/useArchitectStore";
import type { ScenarioType } from "@/types/chaos";

interface ChaosControlBarProps {
  onRunChaos: () => Promise<void>;
}

export function ChaosControlBar({ onRunChaos }: ChaosControlBarProps) {
  const scenario = useArchitectStore((s) => s.scenario);
  const baseRps = useArchitectStore((s) => s.baseRps);
  const targetNodeId = useArchitectStore((s) => s.targetNodeId);
  const isStreaming = useArchitectStore((s) => s.isStreaming);
  const currentStage = useArchitectStore((s) => s.currentStage);
  const patches = useArchitectStore((s) => s.patches);
  const appliedPatchIds = useArchitectStore((s) => s.appliedPatchIds);
  const ticks = useArchitectStore((s) => s.ticks);
  const nodeCount = useArchitectStore((s) => s.nodes.length);

  const setScenario = useArchitectStore((s) => s.setScenario);
  const setBaseRps = useArchitectStore((s) => s.setBaseRps);
  const setTargetNodeId = useArchitectStore((s) => s.setTargetNodeId);
  const applyAllPatches = useArchitectStore((s) => s.applyAllPatches);

  const pendingPatchCount = patches.filter(
    (p) => !appliedPatchIds.includes(p.id)
  ).length;

  return (
    <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-[8px] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex flex-col">
          <label
            htmlFor="scenario-select"
            className="font-mono text-[9.5px] uppercase tracking-[0.06em] text-[var(--text-muted)] mb-0.5"
          >
            Disaster Scenario
          </label>
          <select
            id="scenario-select"
            value={scenario}
            disabled={isStreaming}
            onChange={(e) => setScenario(e.target.value as ScenarioType)}
            className="h-8 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] focus:outline-none focus:border-[var(--text-primary)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {SCENARIO_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="h-8 w-px bg-[var(--border-hairline)] hidden sm:block" />

        <div className="flex flex-col min-w-[155px]">
          <div className="flex items-center justify-between mb-1">
            <label
              htmlFor="base-rps-slider"
              className="font-mono text-[9.5px] uppercase tracking-[0.06em] text-[var(--text-muted)]"
            >
              Baseline Traffic
            </label>
            <span className="font-mono text-[11px] font-medium text-[var(--text-primary)]">
              {baseRps} rps
            </span>
          </div>
          <input
            id="base-rps-slider"
            type="range"
            min={50}
            max={800}
            step={25}
            disabled={isStreaming}
            value={Math.max(50, Math.min(800, baseRps))}
            onChange={(e) => setBaseRps(Number(e.target.value))}
            className="w-full accent-[var(--text-primary)] cursor-pointer h-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
          />
        </div>

        {targetNodeId && (
          <div className="flex items-center gap-1.5 h-7 px-2 rounded-[5px] border border-[var(--pastel-yellow-border)] bg-[var(--pastel-yellow-bg)] text-[var(--pastel-yellow-fg)] font-mono text-[10.5px]">
            <span>Kill: {targetNodeId}</span>
            <button
              type="button"
              disabled={isStreaming}
              onClick={() => setTargetNodeId(null)}
              aria-label="Clear fault target node"
              className="p-1 -mr-1 hover:opacity-75 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <X size={11} weight="bold" />
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {pendingPatchCount > 0 && (
          <button
            type="button"
            disabled={isStreaming}
            onClick={applyAllPatches}
            className="h-8 px-3 rounded-[5px] border border-[var(--pastel-green-border)] bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)] text-[12px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Wrench size={14} weight="bold" />
            Apply Auto-Harden Patches ({pendingPatchCount})
          </button>
        )}

        {patches.length > 0 && pendingPatchCount === 0 && (
          <span className="h-8 px-2.5 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-bone)] text-[var(--pastel-green-fg)] text-[11.5px] font-medium inline-flex items-center gap-1.5">
            <ShieldCheck size={14} weight="bold" />
            Patches Applied
          </span>
        )}

        <button
          type="button"
          disabled={isStreaming || nodeCount === 0}
          onClick={() => void onRunChaos()}
          className="btn-primary h-8 px-3.5 text-[12px] font-medium inline-flex items-center gap-2 cursor-pointer"
        >
          <Play size={13} weight="fill" />
          <span>
            {isStreaming
              ? `Running (${currentStage ?? "init"})`
              : ticks.length > 0
                ? "Re-run Chaos"
                : "Run Chaos"}
          </span>
          <kbd className="kbd-key !bg-[var(--kbd-dark-bg)] !border-[var(--kbd-dark-border)] !text-[var(--kbd-dark-fg)] hidden md:inline-flex">
            Cmd+Enter
          </kbd>
        </button>
      </div>
    </div>
  );
}
