"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, Trash } from "@phosphor-icons/react";
import { NodeIcon } from "@/components/Canvas/NodeIcon";
import { ComposeUploader } from "@/components/Sidebar/ComposeUploader";
import { deleteProject, loadProject } from "@/lib/api";
import { NODE_CATALOG } from "@/lib/nodeCatalog";
import { useArchitectStore } from "@/store/useArchitectStore";
import type { NodeKind } from "@/types/chaos";

interface NodePaletteProps {
  onRefreshProjects: () => Promise<void>;
}

export function NodePalette({ onRefreshProjects }: NodePaletteProps) {
  const [projectError, setProjectError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const openControllerRef = useRef<AbortController | null>(null);
  const openSeqRef = useRef(0);

  const addNodeFromPalette = useArchitectStore((s) => s.addNodeFromPalette);
  const savedProjects = useArchitectStore((s) => s.savedProjects);
  const projectId = useArchitectStore((s) => s.projectId);
  const isStreaming = useArchitectStore((s) => s.isStreaming);
  const setProjectId = useArchitectStore((s) => s.setProjectId);
  const loadGraph = useArchitectStore((s) => s.loadGraph);

  useEffect(() => {
    return () => {
      openControllerRef.current?.abort();
    };
  }, []);

  function handleDragStart(event: React.DragEvent, kind: NodeKind) {
    if (isStreaming) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData("application/chaos-node-kind", kind);
    event.dataTransfer.effectAllowed = "move";
  }

  async function handleOpenProject(id: string) {
    if (isStreaming) return;
    openControllerRef.current?.abort();
    const controller = new AbortController();
    openControllerRef.current = controller;
    openSeqRef.current += 1;
    const reqSeq = openSeqRef.current;

    setProjectError(null);
    try {
      const detail = await loadProject(id, controller.signal);
      if (openSeqRef.current !== reqSeq) return;
      loadGraph(detail.graph, {
        projectId: detail.id,
        composeYaml: detail.compose_yaml ?? null,
      });
    } catch (err) {
      if ((err as Error)?.name === "AbortError" || openSeqRef.current !== reqSeq) {
        return;
      }
      setProjectError(
        err instanceof Error ? err.message : "Failed to load saved topology."
      );
    }
  }

  async function handleDeleteProject(id: string) {
    if (isStreaming || deletingId === id) return;
    setProjectError(null);
    setDeletingId(id);
    try {
      await deleteProject(id);
      if (projectId === id) setProjectId(null);
      await onRefreshProjects();
    } catch (err) {
      setProjectError(
        err instanceof Error ? err.message : "Failed to delete topology."
      );
    } finally {
      setDeletingId((prev) => (prev === id ? null : prev));
    }
  }

  return (
    <aside
      aria-label="Component Palette"
      className="w-full lg:w-[272px] shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-bone)] flex flex-col h-full overflow-y-auto"
    >
      <div className="p-4 pb-16 lg:pb-12 space-y-5">
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">
              Component Palette
            </span>
            <span className="font-mono text-[10px] text-[var(--text-muted)]">
              Drag or +
            </span>
          </div>

          <div className="space-y-1.5">
            {NODE_CATALOG.map((item) => (
              <div
                key={item.kind}
                draggable={!isStreaming}
                onDragStart={(e) => handleDragStart(e, item.kind)}
                className="group flex items-center justify-between gap-2 px-2.5 py-2 rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] cursor-grab active:cursor-grabbing transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-6 h-6 rounded-[5px] bg-[var(--bg-bone)] border border-[var(--border-hairline)] flex items-center justify-center text-[var(--text-body)] shrink-0">
                    <NodeIcon kind={item.kind} size={13} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-[var(--text-primary)] truncate leading-tight">
                      {item.label}
                    </div>
                    <div className="text-[10.5px] text-[var(--text-muted)] truncate leading-tight mt-0.5">
                      {item.shortTag} · {item.defaultConfig.max_rps} rps
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isStreaming}
                  onClick={() => addNodeFromPalette(item.kind)}
                  title={`Add ${item.label}`}
                  aria-label={`Add ${item.label}`}
                  className="w-6 h-6 rounded-[4px] border border-transparent hover:border-[var(--border-hairline)] hover:bg-[var(--bg-bone)] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Plus size={13} weight="bold" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <ComposeUploader />

        {savedProjects.length > 0 && (
          <div className="border-t border-[var(--border-hairline)] pt-4">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)] mb-2">
              Saved Topologies
            </div>
            {projectError && (
              <div className="mb-2 rounded-[6px] border border-[var(--pastel-red-border)] bg-[var(--pastel-red-bg)] px-2.5 py-1.5 text-[11px] text-[var(--pastel-red-fg)]">
                {projectError}
              </div>
            )}
            <div className="space-y-1.5">
              {savedProjects.map((proj) => {
                const active = proj.id === projectId;
                return (
                  <div
                    key={proj.id}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-[8px] border transition-colors bg-[var(--bg-surface)] ${
                      active
                        ? "border-[var(--text-primary)]"
                        : "border-[var(--border-hairline)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <button
                      type="button"
                      disabled={isStreaming}
                      onClick={() => void handleOpenProject(proj.id)}
                      className="min-w-0 text-left flex-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <div className="text-[12px] font-medium text-[var(--text-primary)] truncate">
                        {proj.name}
                      </div>
                      <div className="font-mono text-[10px] text-[var(--text-muted)]">
                        {proj.node_count} nodes · {proj.edge_count} edges
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={isStreaming || deletingId === proj.id}
                      onClick={() => void handleDeleteProject(proj.id)}
                      aria-label={`Delete ${proj.name}`}
                      className="w-7 h-7 flex items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:text-[var(--pastel-red-fg)] hover:bg-[var(--bg-bone)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Trash size={13} weight="bold" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
