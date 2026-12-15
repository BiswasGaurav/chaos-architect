"use client";

import { useCallback, useEffect, useState } from "react";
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
  const [apiOnline, setApiOnline] = useState<boolean | null>(null);

  const theme = useArchitectStore((s) => s.theme);
  const setTheme = useArchitectStore((s) => s.setTheme);

  const graphName = useArchitectStore((s) => s.graphName);
  const projectId = useArchitectStore((s) => s.projectId);
  const composeYaml = useArchitectStore((s) => s.composeYaml);
  const templates = useArchitectStore((s) => s.templates);
  const simulationId = useArchitectStore((s) => s.simulationId);
  const isStreaming = useArchitectStore((s) => s.isStreaming);
  const resilienceScore = useArchitectStore((s) => s.resilienceScore);
  const scenario = useArchitectStore((s) => s.scenario);
  const baseRps = useArchitectStore((s) => s.baseRps);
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
      // Backend might be booting; handled via apiOnline banner
    }
  }, [setSavedProjects, setRecentSimulations]);

  useEffect(() => {
    let active = true;
    async function bootstrap() {
      try {
        const [loadedTemplates, projects, sims] = await Promise.all([
          fetchTemplates(),
          fetchProjects(),
          fetchRecentSimulations(),
        ]);
        if (!active) return;
        setApiOnline(true);
        setTemplates(loadedTemplates);
        setSavedProjects(projects);
        setRecentSimulations(sims);

        if (
          useArchitectStore.getState().nodes.length === 0 &&
          loadedTemplates.length > 0
        ) {
          const starter = loadedTemplates[0];
          loadGraph(starter.graph, {
            projectId: null,
            composeYaml: starter.compose_yaml,
            scenario: starter.recommended_scenario,
          });
        }
      } catch {
        if (active) setApiOnline(false);
      }
    }
    void bootstrap();
    return () => {
      active = false;
    };
  }, [loadGraph, setRecentSimulations, setSavedProjects, setTemplates]);

  useEffect(() => {
    if (resilienceScore !== null && !isStreaming) {
      void refreshPersistenceLists();
    }
  }, [resilienceScore, isStreaming, refreshPersistenceLists]);

  const handleRunChaos = useCallback(async () => {
    if (isStreaming) return;
    try {
      const graph = toArchitectureGraph();
      const res = await createSimulation({
        graph,
        scenario,
        base_rps: baseRps,
        project_id: projectId,
      });
      setApiOnline(true);
      beginSimulation(res.simulation_id);
    } catch (err) {
      setStreamError(
        err instanceof Error
          ? err.message
          : "Unable to reach ChaosArchitect FastAPI backend."
      );
    }
  }, [
    isStreaming,
    toArchitectureGraph,
    scenario,
    baseRps,
    projectId,
    beginSimulation,
    setStreamError,
  ]);

  const handleSaveProject = useCallback(async () => {
    try {
      const saved = await saveProject({
        id: projectId,
        name: graphName.trim() || "Untitled Architecture",
        graph: toArchitectureGraph(),
        compose_yaml: composeYaml,
      });
      setProjectId(saved.id);
      await refreshPersistenceLists();
      setSaveNotice("Saved");
      window.setTimeout(() => setSaveNotice(null), 1800);
    } catch {
      setSaveNotice("Save failed");
      window.setTimeout(() => setSaveNotice(null), 2200);
    }
  }, [
    projectId,
    graphName,
    toArchitectureGraph,
    composeYaml,
    setProjectId,
    refreshPersistenceLists,
  ]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const tag = (event.target as HTMLElement | null)?.tagName ?? "";
      const isInput =
        tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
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

      if (event.code === "Space" && !isInput && ticks.length > 0 && !isStreaming) {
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
      <header className="h-[54px] shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-hairline)] px-4 flex items-center justify-between gap-4 z-10">
        <div className="flex items-center gap-3.5 min-w-0">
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

          <div className="h-4 w-px bg-[var(--border-hairline)]" />

          <input
            type="text"
            value={graphName}
            onChange={(e) => setGraphName(e.target.value)}
            aria-label="Architecture Name"
            className="h-7 px-2 rounded-[5px] border border-transparent hover:border-[var(--border-hairline)] focus:border-[var(--text-primary)] focus:bg-[var(--bg-canvas)] bg-transparent text-[13px] font-medium text-[var(--text-primary)] focus:outline-none min-w-[150px] max-w-[220px]"
          />

          {templates.length > 0 && (
            <select
              aria-label="Load starter template"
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
              className="h-7 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-bone)] px-2 text-[11.5px] font-medium text-[var(--text-body)] cursor-pointer focus:outline-none focus:border-[var(--text-primary)]"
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

        <div className="flex items-center gap-2.5 shrink-0">
          {apiOnline === false && (
            <span className="rounded-full px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.05em] bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]">
              Backend Offline
            </span>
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
            onClick={() => void handleSaveProject()}
            className="h-8 px-2.5 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-bone)] text-[12px] font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FloppyDisk size={14} weight="bold" />
            <span>{saveNotice ?? "Save"}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setExportMode("compose");
              setExportModalOpen(true);
            }}
            className="h-8 px-2.5 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-bone)] text-[12px] font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Export size={14} weight="bold" />
            <span>Export Diff & Report</span>
          </button>
        </div>
      </header>

      {/* 3-Pane Workbench */}
      <main className="flex-1 flex min-h-0 overflow-hidden z-10">
        <NodePalette onRefreshProjects={refreshPersistenceLists} />

        <section className="flex-1 flex flex-col min-w-0 relative bg-[var(--bg-canvas)]">
          <div className="flex-1 min-h-0 relative">
            <ArchitectureCanvas />
          </div>

          {/* Bottom Controls & Timeline Scrubber */}
          <div className="p-3 pt-2 space-y-2 border-t border-[var(--border-hairline)] bg-[var(--bg-bone)]">
            <TimelineScrubber />
            <ChaosControlBar onRunChaos={handleRunChaos} />
          </div>
        </section>

        <FindingsList />
      </main>

      <PatchPreviewModal
        open={exportModalOpen}
        initialMode={exportMode}
        onClose={() => setExportModalOpen(false)}
      />
    </div>
  );
}
