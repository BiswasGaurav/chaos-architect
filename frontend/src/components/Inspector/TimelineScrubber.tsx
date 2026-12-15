"use client";

import { useEffect } from "react";
import { CaretLeft, CaretRight, Pause, Play } from "@phosphor-icons/react";
import { useArchitectStore } from "@/store/useArchitectStore";

export function TimelineScrubber() {
  const nodes = useArchitectStore((s) => s.nodes);
  const ticks = useArchitectStore((s) => s.ticks);
  const activeTickIndex = useArchitectStore((s) => s.activeTickIndex);
  const isPlayingTimeline = useArchitectStore((s) => s.isPlayingTimeline);
  const isStreaming = useArchitectStore((s) => s.isStreaming);

  const setActiveTickIndex = useArchitectStore((s) => s.setActiveTickIndex);
  const setIsPlayingTimeline = useArchitectStore((s) => s.setIsPlayingTimeline);

  useEffect(() => {
    if (!isPlayingTimeline || ticks.length === 0) return;
    const timer = window.setInterval(() => {
      const state = useArchitectStore.getState();
      if (state.activeTickIndex >= state.ticks.length - 1) {
        state.setActiveTickIndex(0);
      } else {
        state.setActiveTickIndex(state.activeTickIndex + 1);
      }
    }, 650);
    return () => window.clearInterval(timer);
  }, [isPlayingTimeline, ticks.length]);

  if (ticks.length === 0) return null;

  const internetIds = new Set(
    nodes.filter((n) => n.data.kind === "internet").map((n) => n.id)
  );
  const activeTick = ticks[activeTickIndex] ?? ticks[ticks.length - 1];
  const crashedCount = Object.entries(activeTick.metrics).filter(
    ([id, m]) => !internetIds.has(id) && m.status === "crashed"
  ).length;
  const degradedCount = Object.entries(activeTick.metrics).filter(
    ([id, m]) => !internetIds.has(id) && m.status === "degraded"
  ).length;

  return (
    <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-[8px] px-3.5 py-2 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={isStreaming}
          onClick={() => setIsPlayingTimeline(!isPlayingTimeline)}
          aria-label={isPlayingTimeline ? "Pause timeline" : "Play timeline"}
          className="w-7 h-7 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-bone)] hover:bg-[var(--bg-subtle)] flex items-center justify-center text-[var(--text-primary)] cursor-pointer disabled:opacity-40"
        >
          {isPlayingTimeline ? (
            <Pause size={13} weight="fill" />
          ) : (
            <Play size={13} weight="fill" />
          )}
        </button>

        <button
          type="button"
          disabled={isStreaming || activeTickIndex <= 0}
          onClick={() => {
            setIsPlayingTimeline(false);
            setActiveTickIndex(activeTickIndex - 1);
          }}
          aria-label="Previous tick"
          className="w-7 h-7 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-bone)] flex items-center justify-center text-[var(--text-body)] cursor-pointer disabled:opacity-40"
        >
          <CaretLeft size={13} weight="bold" />
        </button>

        <button
          type="button"
          disabled={isStreaming || activeTickIndex >= ticks.length - 1}
          onClick={() => {
            setIsPlayingTimeline(false);
            setActiveTickIndex(activeTickIndex + 1);
          }}
          aria-label="Next tick"
          className="w-7 h-7 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-bone)] flex items-center justify-center text-[var(--text-body)] cursor-pointer disabled:opacity-40"
        >
          <CaretRight size={13} weight="bold" />
        </button>

        <div className="flex flex-wrap items-center gap-1 ml-1">
          {ticks.map((tick, index) => {
            const isActive = index === activeTickIndex;
            const hasCrash = Object.entries(tick.metrics).some(
              ([id, m]) => !internetIds.has(id) && m.status === "crashed"
            );
            const hasDeg = Object.entries(tick.metrics).some(
              ([id, m]) => !internetIds.has(id) && m.status === "degraded"
            );
            return (
              <button
                key={tick.tick}
                type="button"
                onClick={() => {
                  setIsPlayingTimeline(false);
                  setActiveTickIndex(index);
                }}
                style={
                  isActive
                    ? {
                        background: "var(--btn-primary-bg)",
                        color: "var(--btn-primary-fg)",
                        borderColor: "var(--btn-primary-bg)",
                      }
                    : hasCrash
                      ? {
                          background: "var(--pastel-red-bg)",
                          color: "var(--pastel-red-fg)",
                          borderColor: "var(--pastel-red-border)",
                        }
                      : hasDeg
                        ? {
                            background: "var(--pastel-yellow-bg)",
                            color: "var(--pastel-yellow-fg)",
                            borderColor: "var(--pastel-yellow-border)",
                          }
                        : {
                            background: "var(--pastel-green-bg)",
                            color: "var(--pastel-green-fg)",
                            borderColor: "var(--pastel-green-border)",
                          }
                }
                className="h-6 px-2 rounded-[4px] font-mono text-[11px] border transition-colors cursor-pointer"
              >
                t{tick.tick}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center gap-3 font-mono text-[11px] text-[var(--text-muted)]">
        <span>
          Edge:{" "}
          <strong className="text-[var(--text-primary)] font-medium">
            {Math.round(activeTick.total_rps)} rps
          </strong>
        </span>
        {activeTick.estimated_daily_cost_usd > 0 && (
          <span>
            Burn:{" "}
            <strong className="text-[var(--pastel-red-fg)] font-medium">
              ${activeTick.estimated_daily_cost_usd.toLocaleString()}/day
            </strong>
          </span>
        )}
        <span
          className="rounded-full px-2 py-0.5 text-[10px] uppercase tracking-[0.05em]"
          style={
            crashedCount > 0
              ? {
                  background: "var(--pastel-red-bg)",
                  color: "var(--pastel-red-fg)",
                }
              : degradedCount > 0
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
          {crashedCount > 0
            ? `${crashedCount} Crashed`
            : degradedCount > 0
              ? `${degradedCount} Degraded`
              : "All Healthy"}
        </span>
      </div>
    </div>
  );
}
