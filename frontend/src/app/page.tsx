"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Coffee,
  Export,
  FloppyDisk,
  GitBranch,
  Moon,
  Sun,
} from "@phosphor-icons/react";
import { ArchitectureCanvas } from "@/components/Canvas/ArchitectureCanvas";
import { ChaosControlBar } from "@/components/Inspector/ChaosControlBar";
import { FindingsList } from "@/components/Inspector/FindingsList";
import { PatchPreviewModal } from "@/components/Inspector/PatchPreviewModal";
import { TimelineScrubber } from "@/components/Inspector/TimelineScrubber";
import { NodePalette } from "@/components/Sidebar/NodePalette";
import { useChaosStream } from "@/hooks/useChaosStream";
import {
  createSimulation,
  fetchProjects,
  fetchRecentSimulations,
  fetchTemplates,
  saveProject,
} from "@/lib/api";
import { useArchitectStore, type ThemeMode } from "@/store/useArchitectStore";

type MobilePane = "palette" | "canvas" | "inspector";

const THEME_OPTIONS: { id: ThemeMode; label: string }[] = [
  { id: "light", label: "Light" },
  { id: "beige", label: "Beige" },
  { id: "dark", label: "Dark" },
];

function ThemeIcon({ mode }: { mode: ThemeMode }) {
  switch (mode) {
    case "light":
      return <Sun size={12} weight="bold" />;
    case "beige":
      return <Coffee size={12} weight="bold" />;
    case "dark":
      return <Moon size={12} weight="bold" />;
  }
}

export default function ChaosArchitectPage() {
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportMode, setExportMode] = useState<"compose" | "report">("compose");
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [apiStatus, setApiStatus] = useState<"connecting" | "online" | "offline">("connecting");
  const [mobilePane, setMobilePane] = useState<MobilePane>("canvas");
  const saveTimerRef = useRef<number | null>(null);
  const isSubmittingRef = useRef(false);
  const isSavingRef = useRef(false);
  const apiConfirmedOnlineRef = useRef(false);
  const wasStreamingRef = useRef(false);
  const bootstrapAbortRef = useRef<AbortController | null>(null);

  const theme = useArchitectStore((s) => s.theme);
  const setTheme = useArchitectStore((s) => s.setTheme);

  const graphName = useArchitectStore((s) => s.graphName);
  const projectId = useArchitectStore((s) => s.projectId);
  const composeYaml = useArchitectStore((s) => s.composeYaml);
  const templates = useArchitectStore((s) => s.templates);
  const simulationId = useArchitectStore((s) => s.simulationId);
  const isStreaming = useArchitectStore((s) => s.isStreaming);
  const nodeCount = useArchitectStore((s) => s.nodes.length);
  const resilienceScore = useArchitectStore((s) => s.resilienceScore);
  const scenario = useArchitectStore((s) => s.scenario);
  const baseRps = useArchitectStore((s) => s.baseRps);
  const targetNodeId = useArchitectStore((s) => s.targetNodeId);
  const ticks = useArchitectStore((s) => s.ticks);
  const isPlayingTimeline = useArchitectStore((s) => s.isPlayingTimeline);

  const setGraphName = useArchitectStore((s) => s.setGraphName);
  const setProjectId = useArchitectStore((s) => s.setProjectId);
  const setTemplates = useArchitectStore((s) => s.setTemplates);
  const setSavedProjects = useArchitectStore((s) => s.setSavedProjects);
  const setRecentSimulations = useArchitectStore((s) => s.setRecentSimulations);
  const loadGraph = useArchitectStore((s) => s.loadGraph);
  const toArchitectureGraph = useArchitectStore((s) => s.toArchitectureGraph);
  const beginSimulation = useArchitectStore((s) => s.beginSimulation);
  const setStreamError = useArchitectStore((s) => s.setStreamError);
  const setIsPlayingTimeline = useArchitectStore((s) => s.setIsPlayingTimeline);
  const selectNode = useArchitectStore((s) => s.selectNode);
  const selectEdge = useArchitectStore((s) => s.selectEdge);

  useChaosStream(simulationId);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem("chaos-architect-theme");
      if (stored === "light" || stored === "beige" || stored === "dark") {
        setTheme(stored);
      }
    } catch {
      // Ignore storage access errors
    }
  }, [setTheme]);

  const refreshPersistenceLists = useCallback(async () => {
    try {
      const [projects, sims] = await Promise.all([
        fetchProjects(),
        fetchRecentSimulations(),
      ]);
      setSavedProjects(projects);
      setRecentSimulations(sims);
    } catch {
      // Handled via apiStatus banner
    }
  }, [setSavedProjects, setRecentSimulations]);

  const bootstrapBackend = useCallback(async (): Promise<boolean> => {
    bootstrapAbortRef.current?.abort();
    const controller = new AbortController();
    bootstrapAbortRef.current = controller;
    try {
      const [loadedTemplates, projects, sims] = await Promise.all([
        fetchTemplates(controller.signal),
        fetchProjects(controller.signal),
        fetchRecentSimulations(controller.signal),
      ]);
      apiConfirmedOnlineRef.current = true;
      setApiStatus("online");
      setTemplates(loadedTemplates);
      setSavedProjects(projects);
      setRecentSimulations(sims);

      const storeState = useArchitectStore.getState();
      if (
        storeState.nodes.length === 0 &&
        storeState.graphLoadSeq === 0 &&
        loadedTemplates.length > 0
      ) {
        const starter = loadedTemplates[0];
        loadGraph(starter.graph, {
          projectId: null,
          composeYaml: starter.compose_yaml,
          scenario: starter.recommended_scenario,
        });
      }
      return true;
    } catch {
      return false;
    }
  }, [loadGraph, setRecentSimulations, setSavedProjects, setTemplates]);

  useEffect(() => {
    let active = true;
    let timerId: number | undefined;

    async function initWithRetry(attempt: number) {
      const ok = await bootstrapBackend();
      if (!active || ok || apiConfirmedOnlineRef.current) return;
      if (attempt < 2) {
        timerId = window.setTimeout(() => {
          if (active && !apiConfirmedOnlineRef.current) {
            void initWithRetry(attempt + 1);
          }
        }, (attempt + 1) * 2500);
      } else if (!apiConfirmedOnlineRef.current) {
        setApiStatus("offline");
      }
    }

    void initWithRetry(0);
    return () => {
      active = false;
      bootstrapAbortRef.current?.abort();
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [bootstrapBackend]);

  useEffect(() => {
    const justFinished = wasStreamingRef.current && !isStreaming && resilienceScore !== null;
    wasStreamingRef.current = isStreaming;
    if (justFinished) {
      void refreshPersistenceLists();
    }
  }, [resilienceScore, isStreaming, refreshPersistenceLists]);

  const handleRunChaos = useCallback(async () => {
    if (isStreaming || isSubmittingRef.current) return;
    if (
      document.activeElement instanceof HTMLInputElement &&
      document.activeElement.type === "number"
    ) {
      document.activeElement.blur();
    }
    const startSeq = useArchitectStore.getState().graphLoadSeq;
    const graph = toArchitectureGraph();
    const graphNodes = graph.nodes ?? [];
    if (graphNodes.length === 0) return;
    const validTarget =
      targetNodeId && graphNodes.some((n) => n.id === targetNodeId)
        ? targetNodeId
        : null;

    isSubmittingRef.current = true;
    try {
      const res = await createSimulation({
        graph,
        scenario,
        base_rps: baseRps,
        target_node_id: validTarget,
        project_id: projectId,
      });
      if (useArchitectStore.getState().graphLoadSeq !== startSeq) return;
      apiConfirmedOnlineRef.current = true;
      setApiStatus("online");
      beginSimulation(res.simulation_id);
    } catch (err) {
      if (useArchitectStore.getState().graphLoadSeq !== startSeq) return;
      setStreamError(
        err instanceof Error
          ? err.message
          : "Unable to reach ChaosArchitect FastAPI backend."
      );
    } finally {
      isSubmittingRef.current = false;
    }
  }, [
    isStreaming,
    toArchitectureGraph,
    scenario,
    baseRps,
    targetNodeId,
    projectId,
    beginSimulation,
    setStreamError,
  ]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const handleSaveProject = useCallback(async () => {
    if (isSavingRef.current || isStreaming) return;
    isSavingRef.current = true;
    const startSeq = useArchitectStore.getState().graphLoadSeq;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    try {
      const saved = await saveProject({
        id: projectId,
        name: graphName.trim() || "Untitled Architecture",
        graph: toArchitectureGraph(),
        compose_yaml: composeYaml,
      });
      if (useArchitectStore.getState().graphLoadSeq !== startSeq) return;
      apiConfirmedOnlineRef.current = true;
      setProjectId(saved.id);
      await refreshPersistenceLists();
      setSaveNotice("Saved");
      saveTimerRef.current = window.setTimeout(() => {
        setSaveNotice(null);
        saveTimerRef.current = null;
      }, 1800);
    } catch {
      setSaveNotice("Save failed");
      saveTimerRef.current = window.setTimeout(() => {
        setSaveNotice(null);
        saveTimerRef.current = null;
      }, 2200);
    } finally {
      isSavingRef.current = false;
    }
  }, [
    isStreaming,
    projectId,
    graphName,
    toArchitectureGraph,
    composeYaml,
    setProjectId,
    refreshPersistenceLists,
  ]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const targetEl =
        event.target instanceof HTMLElement ? event.target : null;
      const isInteractive = Boolean(
        targetEl?.closest(
          "input, textarea, select, button, a, [role='button'], [role='tab'], [contenteditable='true']"
        ) || targetEl?.isContentEditable
      );

      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        if (exportModalOpen) return;
        event.preventDefault();
        void handleRunChaos();
        return;
      }

      if (event.key === "Escape") {
        if (exportModalOpen) {
          setExportModalOpen(false);
        } else {
          selectNode(null);
          selectEdge(null);
        }
        return;
      }

      if (
        event.code === "Space" &&
        !isInteractive &&
        !exportModalOpen &&
        ticks.length > 0 &&
        !isStreaming
      ) {
        event.preventDefault();
        setIsPlayingTimeline(!isPlayingTimeline);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleRunChaos,
    exportModalOpen,
    selectNode,
    selectEdge,
    ticks.length,
    isStreaming,
    isPlayingTimeline,
    setIsPlayingTimeline,
  ]);

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[var(--bg-canvas)] relative">
      {/* Subtle fixed warm radial spot per minimalist-ui Section 7 */}
      <div
        aria-hidden="true"
        className="ambient-warm-spot pointer-events-none fixed -top-40 left-1/3 w-[680px] h-[680px] rounded-full opacity-[0.03]"
        style={{
          background:
            "radial-gradient(circle, var(--ambient-spot) 0%, transparent 70%)",
        }}
      />

      {/* Top Editorial Header */}
      <header className="min-h-[54px] shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-hairline)] px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 z-10">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <div
              className="w-7 h-7 rounded-[6px] flex items-center justify-center"
              style={{
                background: "var(--btn-primary-bg)",
                color: "var(--btn-primary-fg)",
              }}
            >
              <GitBranch size={15} weight="bold" />
            </div>
            <span className="font-editorial text-[20px] text-[var(--text-primary)]">
              ChaosArchitect
            </span>
          </div>

          <div className="h-4 w-px bg-[var(--border-hairline)] hidden sm:block" />

          <input
            type="text"
            value={graphName}
            onChange={(e) => setGraphName(e.target.value)}
            aria-label="Architecture Name"
            className="h-7 px-2 rounded-[5px] border border-transparent hover:border-[var(--border-hairline)] focus:border-[var(--text-primary)] focus:bg-[var(--bg-canvas)] bg-transparent text-[13px] font-medium text-[var(--text-primary)] focus:outline-none min-w-[130px] max-w-[210px]"
          />

          {templates.length > 0 && (
            <select
              aria-label="Load starter template"
              disabled={isStreaming}
              value=""
              onChange={(e) => {
                const picked = templates.find((t) => t.id === e.target.value);
                if (picked) {
                  loadGraph(picked.graph, {
                    projectId: null,
                    composeYaml: picked.compose_yaml,
                    scenario: picked.recommended_scenario,
                  });
                }
              }}
              className="h-7 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-bone)] px-2 text-[11.5px] font-medium text-[var(--text-body)] cursor-pointer focus:outline-none focus:border-[var(--text-primary)] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <option value="" disabled>
                Templates ({templates.length})
              </option>
              {templates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0 max-w-full w-full sm:w-auto justify-start sm:justify-end">
          {apiStatus === "connecting" && (
            <span className="rounded-full px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.05em] bg-[var(--pastel-yellow-bg)] text-[var(--pastel-yellow-fg)]">
              Waking Engine...
            </span>
          )}

          {apiStatus === "offline" && (
            <button
              type="button"
              onClick={() => {
                setApiStatus("connecting");
                void bootstrapBackend().then((ok) => {
                  if (!ok) setApiStatus("offline");
                });
              }}
              className="rounded-[5px] border border-[var(--pastel-red-border)] px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.05em] bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)] hover:opacity-85 cursor-pointer"
            >
              Backend Offline · Retry
            </button>
          )}

          {resilienceScore !== null && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
              <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                Score
              </span>
              <span
                className="font-mono text-[12px] font-semibold"
                style={{
                  color:
                    resilienceScore >= 85
                      ? "var(--pastel-green-fg)"
                      : resilienceScore >= 60
                        ? "var(--pastel-yellow-fg)"
                        : "var(--pastel-red-fg)",
                }}
              >
                {resilienceScore}/100
              </span>
            </div>
          )}

          {/* 3-Way Minimalist Theme Switcher */}
          <div
            role="group"
            aria-label="Color theme"
            className="flex items-center p-0.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-bone)]"
          >
            {THEME_OPTIONS.map((opt) => {
              const active = theme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTheme(opt.id)}
                  aria-pressed={active}
                  className={`h-6 px-2 rounded-[4px] text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                    active
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent"
                  }`}
                >
                  <ThemeIcon mode={opt.id} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={isStreaming || nodeCount === 0}
            onClick={() => void handleSaveProject()}
            className="h-8 px-2.5 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-bone)] text-[12px] font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <FloppyDisk size={14} weight="bold" />
            <span>{saveNotice ?? "Save"}</span>
          </button>

          <button
            type="button"
            disabled={isStreaming || nodeCount === 0}
            onClick={() => {
              setExportMode("compose");
              setExportModalOpen(true);
            }}
            className="h-8 px-2.5 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-bone)] text-[12px] font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Export size={14} weight="bold" />
            <span>Export Diff & Report</span>
          </button>
        </div>
      </header>

      {/* Responsive Pane Switcher on Tablet/Mobile (< lg) */}
      <nav
        aria-label="Workbench panes"
        className="lg:hidden shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-bone)] px-3 py-1.5"
      >
        <div role="tablist" className="flex items-center gap-1.5 w-full">
          {(
            [
              ["palette", "Palette & YAML"],
              ["canvas", "Canvas & Chaos"],
              ["inspector", "Inspector"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mobilePane === id}
              onClick={() => setMobilePane(id)}
              className={`flex-1 h-7 rounded-[5px] text-[11.5px] font-medium border cursor-pointer ${
                mobilePane === id
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-hairline)]"
                  : "border-transparent text-[var(--text-muted)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>

      {/* 3-Pane Workbench */}
      <main className="flex-1 flex min-h-0 overflow-hidden z-10">
        <div
          className={`${
            mobilePane === "palette" ? "flex w-full" : "hidden"
          } lg:flex lg:w-auto h-full min-h-0`}
        >
          <NodePalette onRefreshProjects={refreshPersistenceLists} />
        </div>

        <section
          className={`${
            mobilePane === "canvas" ? "flex overflow-y-auto lg:overflow-hidden" : "hidden"
          } lg:flex flex-1 flex-col min-w-0 relative bg-[var(--bg-canvas)]`}
        >
          <div className="flex-1 min-h-[240px] lg:min-h-0 relative">
            <ArchitectureCanvas />
          </div>

          {/* Bottom Controls & Timeline Scrubber */}
          <div className="p-3 pt-2 space-y-2 border-t border-[var(--border-hairline)] bg-[var(--bg-bone)]">
            <TimelineScrubber />
            <ChaosControlBar onRunChaos={handleRunChaos} />
          </div>
        </section>

        <div
          className={`${
            mobilePane === "inspector" ? "flex w-full" : "hidden"
          } lg:flex lg:w-auto h-full min-h-0`}
        >
          <FindingsList />
        </div>
      </main>

      <PatchPreviewModal
        open={exportModalOpen}
        initialMode={exportMode}
        onClose={() => setExportModalOpen(false)}
      />
    </div>
  );
}
