"use client";

import { useState } from "react";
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
  const addNodeFromPalette = useArchitectStore((s) => s.addNodeFromPalette);
  const savedProjects = useArchitectStore((s) => s.savedProjects);
  const projectId = useArchitectStore((s) => s.projectId);
  const setProjectId = useArchitectStore((s) => s.setProjectId);
  const loadGraph = useArchitectStore((s) => s.loadGraph);

  function handleDragStart(event: React.DragEvent, kind: NodeKind) {
    event.dataTransfer.setData("application/chaos-node-kind", kind);
    event.dataTransfer.effectAllowed = "move";
  }

  async function handleOpenProject(id: string) {
    setProjectError(null);
    try {
      const detail = await loadProject(id);
      loadGraph(detail.graph, {
        projectId: detail.id,
        composeYaml: detail.compose_yaml ?? null,
      });
    } catch (err) {
      setProjectError(
        err instanceof Error ? err.message : "Failed to load saved topology."
      );
    }
  }

  async function handleDeleteProject(id: string) {
    setProjectError(null);
    try {
      await deleteProject(id);
      if (projectId === id) setProjectId(null);
      await onRefreshProjects();
    } catch (err) {
      setProjectError(
        err instanceof Error ? err.message : "Failed to delete topology."
      );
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
                draggable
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
                  onClick={() => addNodeFromPalette(item.kind)}
                  title={`Add ${item.label}`}
                  aria-label={`Add ${item.label}`}
                  className="w-6 h-6 rounded-[4px] border border-transparent hover:border-[var(--border-hairline)] hover:bg-[var(--bg-bone)] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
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
                      onClick={() => void handleOpenProject(proj.id)}
                      className="min-w-0 text-left flex-1 cursor-pointer"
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
                      onClick={() => void handleDeleteProject(proj.id)}
                      aria-label={`Delete ${proj.name}`}
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--pastel-red-fg)] cursor-pointer"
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
