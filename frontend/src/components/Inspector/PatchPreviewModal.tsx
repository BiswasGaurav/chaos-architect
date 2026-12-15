"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, DownloadSimple, X } from "@phosphor-icons/react";
import { exportHardenedCompose, exportPreMortemReport } from "@/lib/api";
import { useArchitectStore } from "@/store/useArchitectStore";
import type { ComposeExportResponse } from "@/types/chaos";

interface PatchPreviewModalProps {
  open: boolean;
  initialMode?: "compose" | "report";
  onClose: () => void;
}

export function PatchPreviewModal({
  open,
  initialMode = "compose",
  onClose,
}: PatchPreviewModalProps) {
  const [mode, setMode] = useState<"compose" | "report">(initialMode);
  const [composeData, setComposeData] = useState<ComposeExportResponse | null>(
    null
  );
  const [reportMarkdown, setReportMarkdown] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const dialogPanelRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const composeTabRef = useRef<HTMLButtonElement | null>(null);
  const reportTabRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const revokeTimersRef = useRef<number[]>([]);

  const toArchitectureGraph = useArchitectStore((s) => s.toArchitectureGraph);
  const composeYaml = useArchitectStore((s) => s.composeYaml);
  const scenario = useArchitectStore((s) => s.scenario);
  const findings = useArchitectStore((s) => s.findings);
  const ticks = useArchitectStore((s) => s.ticks);
  const resilienceScore = useArchitectStore((s) => s.resilienceScore);
  const executiveSummary = useArchitectStore((s) => s.executiveSummary);
  const attackChains = useArchitectStore((s) => s.attackChains);
  const patches = useArchitectStore((s) => s.patches);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const controller = new AbortController();

    async function loadExports() {
      await Promise.resolve();
      if (cancelled) return;
      setMode(initialMode);
      setLoading(true);
      setError(null);
      setCopyError(null);
      setCopied(false);
      try {
        const graph = toArchitectureGraph();
        const reportPayload =
          resilienceScore !== null
            ? {
                resilience_score: resilienceScore,
                executive_summary: executiveSummary ?? "",
                attack_chains: attackChains,
                suggested_patches: patches,
              }
            : null;

        const [composeRes, reportRes] = await Promise.all([
          exportHardenedCompose(graph, composeYaml, controller.signal),
          exportPreMortemReport(
            {
              graph,
              scenario,
              findings,
              ticks,
              report: reportPayload,
            },
            controller.signal
          ),
        ]);
        if (!cancelled) {
          setComposeData(composeRes);
          setReportMarkdown(reportRes.markdown);
        }
      } catch (err) {
        if (!cancelled && (err as Error)?.name !== "AbortError") {
          setComposeData(null);
          setReportMarkdown("");
          setError(
            err instanceof Error ? err.message : "Failed to generate export."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadExports();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    open,
    initialMode,
    toArchitectureGraph,
    composeYaml,
    scenario,
    findings,
    ticks,
    resilienceScore,
    executiveSummary,
    attackChains,
    patches,
  ]);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frameId = window.requestAnimationFrame(() => {
      if (closeButtonRef.current) {
        closeButtonRef.current.focus();
      } else {
        dialogPanelRef.current?.focus();
      }
    });

    function onTrapKeyDown(event: KeyboardEvent) {
      if (event.key !== "Tab") return;
      const panel = dialogPanelRef.current;
      if (!panel) return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey) {
        if (document.activeElement === first || !panel.contains(document.activeElement)) {
          event.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !panel.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onTrapKeyDown);
    return () => {
      window.cancelAnimationFrame(frameId);
      document.removeEventListener("keydown", onTrapKeyDown);
      const prev = previousFocusRef.current;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [open]);

  useEffect(() => {
    const timers = revokeTimersRef.current;
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      for (const timerId of timers) {
        window.clearTimeout(timerId);
      }
    };
  }, []);

  if (!open) return null;

  const hasExportContent =
    !error &&
    Boolean(mode === "compose" ? composeData?.hardened_yaml : reportMarkdown);

  const activeText = hasExportContent
    ? mode === "compose"
      ? `${composeData?.hardened_yaml ?? ""}\n# --- Unified Diff ---\n${composeData?.unified_diff ?? ""}`
      : reportMarkdown
    : "";

  async function handleCopy() {
    if (!hasExportContent) return;
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(activeText);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      setCopyError("Clipboard access denied by browser.");
    }
  }

  function handleDownload() {
    const content =
      mode === "compose"
        ? composeData?.hardened_yaml ?? ""
        : reportMarkdown;
    const filename =
      mode === "compose"
        ? "docker-compose.hardened.yml"
        : "chaos-pre-mortem-report.md";
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    const timerId = window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    revokeTimersRef.current.push(timerId);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export Hardened Compose and Pre-Mortem Report"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "var(--modal-backdrop)" }}
      onClick={onClose}
    >
      <div
        ref={dialogPanelRef}
        tabIndex={-1}
        className="w-full max-w-4xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-[10px] overflow-hidden flex flex-col max-h-[85vh] focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Faux-OS minimalist window bar */}
        <div className="px-3 sm:px-4 py-2.5 bg-[var(--bg-surface)] border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
            <div className="hidden sm:flex items-center gap-1.5" aria-hidden="true">
              <span className="w-2.5 h-2.5 rounded-full bg-[var(--border-strong)] opacity-50" />
              <span className="w-2.5 h-2.5 rounded-full bg-[var(--border-strong)] opacity-50" />
              <span className="w-2.5 h-2.5 rounded-full bg-[var(--border-strong)] opacity-50" />
            </div>
            <div className="hidden sm:block h-4 w-px bg-[var(--border-hairline)]" />
            <div
              role="tablist"
              aria-label="Export format"
              className="flex flex-wrap items-center gap-1"
              onKeyDown={(e) => {
                if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                  e.preventDefault();
                  const next = mode === "compose" ? "report" : "compose";
                  setMode(next);
                  setCopyError(null);
                  if (next === "compose") composeTabRef.current?.focus();
                  else reportTabRef.current?.focus();
                }
              }}
            >
              <button
                ref={composeTabRef}
                type="button"
                role="tab"
                aria-selected={mode === "compose"}
                onClick={() => {
                  setMode("compose");
                  setCopyError(null);
                }}
                className={`px-2.5 py-1 rounded-[5px] text-[12px] font-medium cursor-pointer ${
                  mode === "compose"
                    ? "btn-primary"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                Hardened Compose Diff
              </button>
              <button
                ref={reportTabRef}
                type="button"
                role="tab"
                aria-selected={mode === "report"}
                onClick={() => {
                  setMode("report");
                  setCopyError(null);
                }}
                className={`px-2.5 py-1 rounded-[5px] text-[12px] font-medium cursor-pointer ${
                  mode === "report"
                    ? "btn-primary"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                Pre-Mortem Report (.md)
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              disabled={loading || !hasExportContent}
              onClick={() => void handleCopy()}
              className="h-7 px-2.5 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-bone)] text-[11.5px] font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {copied ? (
                <Check size={13} weight="bold" />
              ) : (
                <Copy size={13} weight="bold" />
              )}
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              disabled={loading || !hasExportContent}
              onClick={handleDownload}
              className="btn-primary h-7 px-2.5 text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <DownloadSimple size={13} weight="bold" />
              Download
            </button>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="w-7 h-7 rounded-[5px] border border-[var(--border-hairline)] hover:bg-[var(--bg-bone)] flex items-center justify-center text-[var(--text-body)] cursor-pointer"
            >
              <X size={14} weight="bold" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 bg-[var(--bg-canvas)] space-y-4">
          {copyError && (
            <div className="rounded-[8px] border border-[var(--pastel-yellow-border)] bg-[var(--pastel-yellow-bg)] px-3 py-2 text-[12px] text-[var(--pastel-yellow-fg)]">
              {copyError}
            </div>
          )}
          {loading ? (
            <div className="text-[12.5px] text-[var(--text-muted)] font-mono">
              Generating artifacts...
            </div>
          ) : error ? (
            <div className="rounded-[8px] border border-[var(--pastel-red-border)] bg-[var(--pastel-red-bg)] p-3 text-[12px] text-[var(--pastel-red-fg)]">
              {error}
            </div>
          ) : mode === "compose" && composeData ? (
            <>
              <div className="surface-card p-3.5">
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)] mb-1.5">
                  Hardening Summary
                </div>
                <ul className="space-y-1 text-[12px] text-[var(--text-body)] list-disc pl-4">
                  {composeData.changes_summary.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="surface-card overflow-hidden">
                  <div className="px-3.5 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-bone)] font-mono text-[10.5px] text-[var(--text-body)]">
                    docker-compose.hardened.yml
                  </div>
                  <pre className="p-3.5 font-mono text-[11px] leading-relaxed text-[var(--text-primary)] overflow-x-auto">
                    {composeData.hardened_yaml}
                  </pre>
                </div>
                <div className="surface-card overflow-hidden">
                  <div className="px-3.5 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-bone)] font-mono text-[10.5px] text-[var(--text-body)]">
                    Unified Diff
                  </div>
                  <pre className="p-3.5 font-mono text-[11px] leading-relaxed overflow-x-auto">
                    {composeData.unified_diff.split("\n").map((line, idx) => {
                      let color = "var(--text-body)";
                      if (line.startsWith("+") && !line.startsWith("+++"))
                        color = "var(--pastel-green-fg)";
                      else if (line.startsWith("-") && !line.startsWith("---"))
                        color = "var(--pastel-red-fg)";
                      else if (line.startsWith("@@"))
                        color = "var(--pastel-blue-fg)";
                      return (
                        <div key={idx} style={{ color }}>
                          {line}
                        </div>
                      );
                    })}
                  </pre>
                </div>
              </div>
            </>
          ) : (
            <div className="surface-card p-4">
              <pre className="font-mono text-[11.5px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap">
                {reportMarkdown}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
