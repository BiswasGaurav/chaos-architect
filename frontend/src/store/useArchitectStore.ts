"use client";

import {
  addEdge,
  type Connection,
  type EdgeChangeset,
  type NodeChangeset,
} from "@xyflow/react";
import { create } from "zustand";
import { getCatalogEntry } from "@/lib/nodeCatalog";
import type {
  ArchEdge,
  ArchNode,
  ArchitectEdge,
  ArchitectNode,
  ArchitectureGraph,
  AttackChain,
  EdgeKind,
  Finding,
  GraphPatch,
  NodeConfig,
  NodeKind,
  ProjectSummary,
  ScenarioType,
  SimulationResult,
  SimulationSummary,
  SimulationTick,
  TemplateItem,
} from "@/types/chaos";

const DEFAULT_NODE_CONFIG: NodeConfig = {
  max_rps: 500,
  latency_ms: 20,
  cost_per_1k_calls: 0,
  is_public: false,
  has_auth: true,
  has_rate_limit: false,
  replicas: 1,
};

function normalizeConfig(config?: Partial<NodeConfig>): NodeConfig {
  return { ...DEFAULT_NODE_CONFIG, ...(config ?? {}) };
}

function toFlowNodes(
  nodes: ArchNode[],
  tick?: SimulationTick | null,
  highlightedIds?: Set<string>
): ArchitectNode[] {
  return nodes.map((node) => ({
    id: node.id,
    type: "serviceNode",
    position: { x: node.x, y: node.y },
    data: {
      label: node.label,
      kind: node.kind,
      config: normalizeConfig(node.config),
      metric: tick?.metrics?.[node.id],
      highlighted: highlightedIds?.has(node.id) ?? false,
    },
  }));
}

function toFlowEdges(
  edges: ArchEdge[],
  tick?: SimulationTick | null
): ArchitectEdge[] {
  return edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    type: "trafficEdge",
    data: {
      kind: edge.kind,
      timeout_ms: edge.timeout_ms ?? null,
      retries: edge.retries ?? 0,
      traffic_multiplier: edge.traffic_multiplier ?? 1,
      metric: tick?.edge_metrics?.[edge.id],
    },
  }));
}

function syncMetricsIntoFlow(
  nodes: ArchitectNode[],
  edges: ArchitectEdge[],
  tick: SimulationTick | null,
  highlightedIds: string[] = [],
  targetNodeId: string | null = null
): { nodes: ArchitectNode[]; edges: ArchitectEdge[] } {
  const highlightSet = new Set(highlightedIds);
  return {
    nodes: nodes.map((node) => ({
      ...node,
      data: {
        ...node.data,
        metric: tick?.metrics?.[node.id],
        highlighted: highlightSet.has(node.id),
        isFaultTarget: targetNodeId === node.id,
      },
    })),
    edges: edges.map((edge) => ({
      ...edge,
      data: {
        kind: edge.data?.kind ?? "sync_http",
        timeout_ms: edge.data?.timeout_ms ?? null,
        retries: edge.data?.retries ?? 0,
        traffic_multiplier: edge.data?.traffic_multiplier ?? 1,
        metric: tick?.edge_metrics?.[edge.id],
      },
    })),
  };
}

export type ThemeMode = "light" | "beige" | "dark";
export type InspectorTab = "findings" | "red_team" | "editor";

export interface ArchitectState {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  graphVersion: number;
  graphLoadSeq: number;
  graphName: string;
  projectId: string | null;
  composeYaml: string | null;
  nodes: ArchitectNode[];
  edges: ArchitectEdge[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  inspectorTab: InspectorTab;
  highlightedNodeIds: string[];

  scenario: ScenarioType;
  baseRps: number;
  targetNodeId: string | null;
  simulationId: string | null;
  isStreaming: boolean;
  currentStage: string | null;
  streamError: string | null;

  findings: Finding[];
  ticks: SimulationTick[];
  activeTickIndex: number;
  isPlayingTimeline: boolean;
  attackChains: AttackChain[];
  patches: GraphPatch[];
  appliedPatchIds: string[];
  resilienceScore: number | null;
  previousScore: number | null;
  executiveSummary: string | null;

  templates: TemplateItem[];
  savedProjects: ProjectSummary[];
  recentSimulations: SimulationSummary[];

  setTemplates: (templates: TemplateItem[]) => void;
  setSavedProjects: (projects: ProjectSummary[]) => void;
  setRecentSimulations: (sims: SimulationSummary[]) => void;
  setGraphName: (name: string) => void;
  setProjectId: (id: string | null) => void;
  setComposeYaml: (yaml: string | null) => void;
  setScenario: (scenario: ScenarioType) => void;
  setBaseRps: (rps: number) => void;
  setTargetNodeId: (nodeId: string | null) => void;

  loadGraph: (
    graph: ArchitectureGraph,
    options?: {
      projectId?: string | null;
      composeYaml?: string | null;
      scenario?: ScenarioType;
    }
  ) => void;
  toArchitectureGraph: () => ArchitectureGraph;

  onNodesChange: (changes: NodeChangeset<ArchitectNode>) => void;
  onEdgesChange: (changes: EdgeChangeset<ArchitectEdge>) => void;
  onConnect: (connection: Connection) => void;
  selectNode: (nodeId: string | null) => void;
  selectEdge: (edgeId: string | null) => void;
  setInspectorTab: (tab: InspectorTab) => void;
  highlightNodes: (nodeIds: string[]) => void;

  addNodeFromPalette: (kind: NodeKind, position?: { x: number; y: number }) => void;
  updateNodeLabel: (nodeId: string, label: string) => void;
  updateNodeConfig: (nodeId: string, patch: Partial<NodeConfig>) => void;
  updateEdgeData: (
    edgeId: string,
    patch: Partial<{ kind: EdgeKind; timeout_ms: number | null; retries: number; traffic_multiplier: number }>
  ) => void;
  deleteSelected: () => void;

  beginSimulation: (simulationId: string) => void;
  setStage: (stage: string, expectedSimulationId?: string) => void;
  setStreamError: (err: string | null, expectedSimulationId?: string) => void;
  addFinding: (finding: Finding, expectedSimulationId?: string) => void;
  applyTick: (tick: SimulationTick, expectedSimulationId?: string) => void;
  addAttackChain: (chain: AttackChain, expectedSimulationId?: string) => void;
  addPatch: (patch: GraphPatch, expectedSimulationId?: string) => void;
  finishRun: (
    score: number,
    executiveSummary?: string | null,
    expectedSimulationId?: string
  ) => void;
  resetSimulationOutputs: () => void;

  setActiveTickIndex: (index: number) => void;
  setIsPlayingTimeline: (playing: boolean) => void;
  loadSimulationResult: (result: SimulationResult) => void;

  applyPatch: (patch: GraphPatch) => void;
  applyAllPatches: () => void;
}

export const useArchitectStore = create<ArchitectState>((set, get) => ({
  theme: "light",
  setTheme: (theme) => {
    if (typeof window !== "undefined") {
      document.documentElement.dataset.theme = theme;
      try {
        window.localStorage.setItem("chaos-architect-theme", theme);
      } catch {
        // Ignore storage restrictions
      }
    }
    set({ theme });
  },
  graphVersion: 0,
  graphLoadSeq: 0,
  graphName: "Naive AI Wrapper",
  projectId: null,
  composeYaml: null,
  nodes: [],
  edges: [],
  selectedNodeId: null,
  selectedEdgeId: null,
  inspectorTab: "findings",
  highlightedNodeIds: [],

  scenario: "traffic_spike",
  baseRps: 200,
  targetNodeId: null,
  simulationId: null,
  isStreaming: false,
  currentStage: null,
  streamError: null,

  findings: [],
  ticks: [],
  activeTickIndex: -1,
  isPlayingTimeline: false,
  attackChains: [],
  patches: [],
  appliedPatchIds: [],
  resilienceScore: null,
  previousScore: null,
  executiveSummary: null,

  templates: [],
  savedProjects: [],
  recentSimulations: [],

  setTemplates: (templates) => set({ templates }),
  setSavedProjects: (savedProjects) => set({ savedProjects }),
  setRecentSimulations: (recentSimulations) => set({ recentSimulations }),
  setGraphName: (graphName) => set({ graphName }),
  setProjectId: (projectId) => set({ projectId }),
  setComposeYaml: (composeYaml) => set({ composeYaml }),
  setScenario: (scenario) => set({ scenario }),
  setBaseRps: (baseRps) => set({ baseRps }),
  setTargetNodeId: (targetNodeId) =>
    set((state) => {
      const activeTick =
        state.activeTickIndex >= 0 ? state.ticks[state.activeTickIndex] ?? null : null;
      const synced = syncMetricsIntoFlow(
        state.nodes,
        state.edges,
        activeTick,
        state.highlightedNodeIds,
        targetNodeId
      );
      return {
        targetNodeId,
        nodes: synced.nodes,
        edges: synced.edges,
      };
    }),

  loadGraph: (graph, options) => {
    set((state) => ({
      graphVersion: state.graphVersion + 1,
      graphLoadSeq: state.graphLoadSeq + 1,
      graphName: graph.name,
      projectId: options?.projectId !== undefined ? options.projectId : null,
      composeYaml: options?.composeYaml !== undefined ? options.composeYaml : null,
      scenario: options?.scenario ?? state.scenario,
      targetNodeId: null,
      nodes: toFlowNodes(graph.nodes ?? []),
      edges: toFlowEdges(graph.edges ?? []),
      selectedNodeId: null,
      selectedEdgeId: null,
      inspectorTab: "findings",
      highlightedNodeIds: [],
      simulationId: null,
      isStreaming: false,
      currentStage: null,
      streamError: null,
      findings: [],
      ticks: [],
      activeTickIndex: -1,
      isPlayingTimeline: false,
      attackChains: [],
      patches: [],
      appliedPatchIds: [],
      resilienceScore: null,
      previousScore: null,
      executiveSummary: null,
    }));
  },

  toArchitectureGraph: () => {
    const state = get();
    return {
      name: state.graphName.trim() || "Untitled Architecture",
      nodes: state.nodes.map((node) => ({
        id: node.id,
        label: node.data.label.trim() || node.id,
        kind: node.data.kind,
        x: Math.round(node.position.x),
        y: Math.round(node.position.y),
        config: node.data.config,
      })),
      edges: state.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        kind: edge.data?.kind ?? "sync_http",
        timeout_ms: edge.data?.timeout_ms ?? null,
        retries: edge.data?.retries ?? 0,
        traffic_multiplier: edge.data?.traffic_multiplier ?? 1,
      })),
    };
  },

  onNodesChange: (changes) =>
    set((state) => {
      const nextNodes = changes.applyTo(state.nodes);
      const nextIds = new Set(nextNodes.map((n) => n.id));
      return {
        nodes: nextNodes,
        selectedNodeId:
          state.selectedNodeId && nextIds.has(state.selectedNodeId)
            ? state.selectedNodeId
            : null,
        targetNodeId:
          state.targetNodeId && nextIds.has(state.targetNodeId)
            ? state.targetNodeId
            : null,
      };
    }),

  onEdgesChange: (changes) =>
    set((state) => {
      const nextEdges = changes.applyTo(state.edges);
      const nextIds = new Set(nextEdges.map((e) => e.id));
      return {
        edges: nextEdges,
        selectedEdgeId:
          state.selectedEdgeId && nextIds.has(state.selectedEdgeId)
            ? state.selectedEdgeId
            : null,
      };
    }),

  onConnect: (connection) => {
    if (!connection.source || !connection.target || connection.source === connection.target) {
      return;
    }
    const { nodes, edges } = get();
    const targetNode = nodes.find((n) => n.id === connection.target);
    let kind: EdgeKind = "sync_http";
    if (targetNode?.data.kind === "database") kind = "db_query";
    else if (targetNode?.data.kind === "cache") kind = "cache_lookup";
    else if (targetNode?.data.kind === "queue") kind = "async_queue";

    const id = `${connection.source}->${connection.target}`;
    if (
      edges.some(
        (e) =>
          (e.source === connection.source && e.target === connection.target) ||
          e.id === id
      )
    ) {
      return;
    }

    const newEdge: ArchitectEdge = {
      id,
      source: connection.source,
      target: connection.target,
      type: "trafficEdge",
      data: {
        kind,
        timeout_ms: null,
        retries: 0,
        traffic_multiplier: 1,
      },
    };
    set({ edges: addEdge(newEdge, edges) });
  },

  selectNode: (nodeId) =>
    set((state) => ({
      selectedNodeId: nodeId,
      selectedEdgeId: null,
      inspectorTab: nodeId ? "editor" : state.inspectorTab,
      nodes: nodeId
        ? state.nodes
        : state.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)),
      edges: state.edges.map((e) => (e.selected ? { ...e, selected: false } : e)),
    })),

  selectEdge: (edgeId) =>
    set((state) => ({
      selectedEdgeId: edgeId,
      selectedNodeId: null,
      inspectorTab: edgeId ? "editor" : state.inspectorTab,
      edges: edgeId
        ? state.edges
        : state.edges.map((e) => (e.selected ? { ...e, selected: false } : e)),
      nodes: state.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)),
    })),

  setInspectorTab: (inspectorTab) => set({ inspectorTab }),

  highlightNodes: (nodeIds) =>
    set((state) => {
      const activeTick =
        state.activeTickIndex >= 0 ? state.ticks[state.activeTickIndex] ?? null : null;
      const synced = syncMetricsIntoFlow(
        state.nodes,
        state.edges,
        activeTick,
        nodeIds,
        state.targetNodeId
      );
      return {
        highlightedNodeIds: nodeIds,
        nodes: synced.nodes,
        edges: synced.edges,
      };
    }),

  addNodeFromPalette: (kind, position) => {
    const entry = getCatalogEntry(kind);
    const existingIds = new Set(get().nodes.map((n) => n.id));
    let idx = 1;
    const prefix = kind.replaceAll("_", "-");
    let newId = `${prefix}-${idx}`;
    while (existingIds.has(newId)) {
      idx += 1;
      newId = `${prefix}-${idx}`;
    }

    const existingNodes = get().nodes;
    let pos = position;
    if (!pos) {
      let slot = 0;
      let candidate = { x: 80, y: 80 };
      const collides = (x: number, y: number) =>
        existingNodes.some(
          (n) => Math.abs(n.position.x - x) < 250 && Math.abs(n.position.y - y) < 125
        );
      while (slot < 100) {
        const col = slot % 4;
        const row = Math.floor(slot / 4);
        const cx = 60 + col * 280;
        const cy = 80 + row * 150;
        if (!collides(cx, cy)) {
          candidate = { x: cx, y: cy };
          break;
        }
        slot += 1;
      }
      pos = candidate;
    }

    const newNode: ArchitectNode = {
      id: newId,
      type: "serviceNode",
      selected: true,
      position: pos,
      data: {
        label: idx === 1 ? entry.label : `${entry.label} ${idx}`,
        kind,
        config: { ...entry.defaultConfig },
      },
    };
    set((state) => ({
      nodes: [
        ...state.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)),
        newNode,
      ],
      edges: state.edges.map((e) => (e.selected ? { ...e, selected: false } : e)),
      selectedNodeId: newId,
      selectedEdgeId: null,
      inspectorTab: "editor",
    }));
  },

  updateNodeLabel: (nodeId, label) =>
    set((state) => ({
      nodes: state.nodes.map((node) =>
        node.id === nodeId ? { ...node, data: { ...node.data, label } } : node
      ),
    })),

  updateNodeConfig: (nodeId, patch) =>
    set((state) => ({
      nodes: state.nodes.map((node) =>
        node.id === nodeId
          ? {
              ...node,
              data: {
                ...node.data,
                config: { ...node.data.config, ...patch },
              },
            }
          : node
      ),
    })),

  updateEdgeData: (edgeId, patch) =>
    set((state) => ({
      edges: state.edges.map((edge) =>
        edge.id === edgeId
          ? {
              ...edge,
              data: {
                kind: edge.data?.kind ?? "sync_http",
                timeout_ms: edge.data?.timeout_ms ?? null,
                retries: edge.data?.retries ?? 0,
                traffic_multiplier: edge.data?.traffic_multiplier ?? 1,
                ...patch,
              },
            }
          : edge
      ),
    })),

  deleteSelected: () =>
    set((state) => {
      if (state.selectedNodeId) {
        const target = state.selectedNodeId;
        return {
          nodes: state.nodes.filter((n) => n.id !== target),
          edges: state.edges.filter((e) => e.source !== target && e.target !== target),
          selectedNodeId: null,
          targetNodeId: state.targetNodeId === target ? null : state.targetNodeId,
        };
      }
      if (state.selectedEdgeId) {
        const target = state.selectedEdgeId;
        return {
          edges: state.edges.filter((e) => e.id !== target),
          selectedEdgeId: null,
        };
      }
      return state;
    }),

  beginSimulation: (simulationId) =>
    set((state) => {
      const cleared = syncMetricsIntoFlow(
        state.nodes,
        state.edges,
        null,
        [],
        state.targetNodeId
      );
      return {
        simulationId,
        isStreaming: true,
        currentStage: "static_analysis",
        streamError: null,
        findings: [],
        ticks: [],
        activeTickIndex: -1,
        isPlayingTimeline: false,
        attackChains: [],
        patches: [],
        appliedPatchIds: [],
        previousScore: state.resilienceScore,
        resilienceScore: null,
        executiveSummary: null,
        nodes: cleared.nodes,
        edges: cleared.edges,
      };
    }),

  setStage: (currentStage, expectedSimulationId) =>
    set((state) => {
      if (expectedSimulationId !== undefined && state.simulationId !== expectedSimulationId) {
        return state;
      }
      return { currentStage };
    }),
  setStreamError: (streamError, expectedSimulationId) =>
    set((state) => {
      if (expectedSimulationId !== undefined && state.simulationId !== expectedSimulationId) {
        return state;
      }
      return {
        streamError,
        isStreaming: false,
        currentStage: streamError ? null : state.currentStage,
      };
    }),

  addFinding: (finding, expectedSimulationId) =>
    set((state) => {
      if (expectedSimulationId !== undefined && state.simulationId !== expectedSimulationId) {
        return state;
      }
      return {
        findings: state.findings.some((f) => f.id === finding.id)
          ? state.findings
          : [...state.findings, finding],
      };
    }),

  applyTick: (tick, expectedSimulationId) =>
    set((state) => {
      if (expectedSimulationId !== undefined && state.simulationId !== expectedSimulationId) {
        return state;
      }
      const nextTicks = [...state.ticks, tick];
      const nextIndex = nextTicks.length - 1;
      const synced = syncMetricsIntoFlow(
        state.nodes,
        state.edges,
        tick,
        state.highlightedNodeIds,
        state.targetNodeId
      );
      return {
        ticks: nextTicks,
        activeTickIndex: nextIndex,
        nodes: synced.nodes,
        edges: synced.edges,
      };
    }),

  addAttackChain: (chain, expectedSimulationId) =>
    set((state) => {
      if (expectedSimulationId !== undefined && state.simulationId !== expectedSimulationId) {
        return state;
      }
      return { attackChains: [...state.attackChains, chain] };
    }),

  addPatch: (patch, expectedSimulationId) =>
    set((state) => {
      if (expectedSimulationId !== undefined && state.simulationId !== expectedSimulationId) {
        return state;
      }
      return {
        patches: state.patches.some((p) => p.id === patch.id)
          ? state.patches
          : [...state.patches, patch],
      };
    }),

  finishRun: (score, executiveSummary, expectedSimulationId) =>
    set((state) => {
      if (expectedSimulationId !== undefined && state.simulationId !== expectedSimulationId) {
        return state;
      }
      return {
        resilienceScore: score,
        executiveSummary: executiveSummary ?? state.executiveSummary,
        isStreaming: false,
        currentStage: "complete",
      };
    }),

  resetSimulationOutputs: () =>
    set((state) => {
      const cleared = syncMetricsIntoFlow(
        state.nodes,
        state.edges,
        null,
        [],
        state.targetNodeId
      );
      return {
        simulationId: null,
        isStreaming: false,
        currentStage: null,
        streamError: null,
        findings: [],
        ticks: [],
        activeTickIndex: -1,
        isPlayingTimeline: false,
        attackChains: [],
        patches: [],
        appliedPatchIds: [],
        resilienceScore: null,
        executiveSummary: null,
        nodes: cleared.nodes,
        edges: cleared.edges,
      };
    }),

  setActiveTickIndex: (index) =>
    set((state) => {
      if (state.ticks.length === 0) return state;
      const clamped = Math.max(0, Math.min(state.ticks.length - 1, index));
      const tick = state.ticks[clamped] ?? null;
      const synced = syncMetricsIntoFlow(
        state.nodes,
        state.edges,
        tick,
        state.highlightedNodeIds,
        state.targetNodeId
      );
      return {
        activeTickIndex: clamped,
        nodes: synced.nodes,
        edges: synced.edges,
      };
    }),

  setIsPlayingTimeline: (isPlayingTimeline) => set({ isPlayingTimeline }),

  loadSimulationResult: (result) =>
    set((state) => {
      const ticks = result.ticks ?? [];
      const lastIndex = ticks.length - 1;
      const activeTick = lastIndex >= 0 ? ticks[lastIndex] : null;
      const baseNodes = result.graph
        ? toFlowNodes(result.graph.nodes ?? [])
        : state.nodes;
      const baseEdges = result.graph
        ? toFlowEdges(result.graph.edges ?? [])
        : state.edges;
      const synced = syncMetricsIntoFlow(
        baseNodes,
        baseEdges,
        activeTick,
        [],
        null
      );
      return {
        graphVersion: result.graph ? state.graphVersion + 1 : state.graphVersion,
        graphLoadSeq: state.graphLoadSeq + 1,
        graphName: result.graph?.name ?? result.graph_name,
        projectId: result.project_id ?? null,
        composeYaml: result.graph ? null : state.composeYaml,
        targetNodeId: null,
        simulationId: null,
        isStreaming: false,
        currentStage: "complete",
        streamError: null,
        scenario: result.scenario,
        baseRps: result.base_rps,
        selectedNodeId: null,
        selectedEdgeId: null,
        inspectorTab: "findings",
        findings: result.findings ?? [],
        ticks,
        activeTickIndex: lastIndex,
        isPlayingTimeline: false,
        attackChains: result.report?.attack_chains ?? [],
        patches: result.report?.suggested_patches ?? [],
        appliedPatchIds: [],
        previousScore: null,
        resilienceScore: result.resilience_score ?? null,
        executiveSummary: result.report?.executive_summary ?? null,
        nodes: synced.nodes,
        edges: synced.edges,
      };
    }),

  applyPatch: (patch) =>
    set((state) => {
      if (state.appliedPatchIds.includes(patch.id)) return state;
      let nextNodes = [...state.nodes];
      let nextEdges = [...state.edges];
      let bumpGraphVersion = false;
      let targetMatched = false;

      if (patch.action === "set_edge_timeout") {
        const exactMatch = nextEdges.some((e) => e.id === patch.target_id);
        const [origSrc, origDst] = patch.target_id.includes("->")
          ? patch.target_id.split("->")
          : [null, null];
        const bridgedNodes =
          !exactMatch && origSrc && origDst
            ? new Set(
                nextEdges
                  .filter((e) => e.source === origSrc)
                  .map((e) => e.target)
                  .filter((mid) =>
                    nextEdges.some((e2) => e2.source === mid && e2.target === origDst)
                  )
              )
            : new Set<string>();

        nextEdges = nextEdges.map((edge) => {
          const matchesDirect = edge.id === patch.target_id;
          const matchesBridge =
            !exactMatch &&
            origSrc &&
            origDst &&
            ((edge.source === origSrc && bridgedNodes.has(edge.target)) ||
              (bridgedNodes.has(edge.source) && edge.target === origDst));
          if (!matchesDirect && !matchesBridge) return edge;
          targetMatched = true;
          return {
            ...edge,
            data: {
              ...edge.data,
              kind: edge.data?.kind ?? "sync_http",
              timeout_ms: patch.timeout_ms && patch.timeout_ms >= 1 ? patch.timeout_ms : 5000,
              retries: edge.data?.retries ?? 1,
              traffic_multiplier: edge.data?.traffic_multiplier ?? 1,
            },
          };
        });
      } else if (patch.action === "increase_replicas") {
        nextNodes = nextNodes.map((node) => {
          if (node.id !== patch.target_id) return node;
          targetMatched = true;
          return {
            ...node,
            data: {
              ...node.data,
              config: {
                ...node.data.config,
                replicas: Math.max(
                  node.data.config.replicas,
                  patch.replicas && patch.replicas >= 1 ? patch.replicas : 3
                ),
              },
            },
          };
        });
      } else if (patch.action === "enable_rate_limit") {
        nextNodes = nextNodes.map((node) => {
          if (node.id !== patch.target_id) return node;
          targetMatched = true;
          return {
            ...node,
            data: {
              ...node.data,
              config: { ...node.data.config, has_rate_limit: true },
            },
          };
        });
      } else if (patch.action === "enable_auth") {
        nextNodes = nextNodes.map((node) => {
          if (node.id !== patch.target_id) return node;
          targetMatched = true;
          return {
            ...node,
            data: {
              ...node.data,
              config: { ...node.data.config, has_auth: true },
            },
          };
        });
      } else if (patch.action === "make_private") {
        nextNodes = nextNodes.map((node) => {
          if (node.id !== patch.target_id) return node;
          targetMatched = true;
          return {
            ...node,
            data: {
              ...node.data,
              config: { ...node.data.config, is_public: false },
            },
          };
        });
        const internetIds = new Set(
          nextNodes.filter((n) => n.data.kind === "internet").map((n) => n.id)
        );
        nextEdges = nextEdges.filter(
          (edge) =>
            !(internetIds.has(edge.source) && edge.target === patch.target_id)
        );
      } else if (patch.action === "insert_node_before") {
        const targetNode = nextNodes.find((n) => n.id === patch.target_id);
        if (targetNode) {
          targetMatched = true;
          const kind: NodeKind = (patch.new_node_kind as NodeKind) || "rate_limiter";
          const entry = getCatalogEntry(kind);
          const existingIds = new Set(nextNodes.map((n) => n.id));
          let idx = 1;
          let newId = `${kind.replaceAll("_", "-")}-${idx}`;
          while (existingIds.has(newId)) {
            idx += 1;
            newId = `${kind.replaceAll("_", "-")}-${idx}`;
          }

          const incoming = nextEdges.filter((e) => e.target === targetNode.id);
          const upstreamNode = incoming.length
            ? nextNodes.find((n) => n.id === incoming[0].source)
            : undefined;

          const gap = upstreamNode
            ? targetNode.position.x - upstreamNode.position.x
            : 0;
          const needsNudge = upstreamNode ? gap < 580 : false;
          const nudgeDelta = needsNudge ? Math.max(260, 580 - gap) : 0;

          if (needsNudge) {
            bumpGraphVersion = true;
            nextNodes = nextNodes.map((n) =>
              n.position.x >= targetNode.position.x
                ? { ...n, position: { x: n.position.x + nudgeDelta, y: n.position.y } }
                : n
            );
          }

          const insertedX = upstreamNode
            ? Math.round(upstreamNode.position.x + (needsNudge ? (gap + nudgeDelta) / 2 : gap / 2))
            : Math.max(40, targetNode.position.x - 300);
          const insertedY = targetNode.position.y;

          const insertedNode: ArchitectNode = {
            id: newId,
            type: "serviceNode",
            position: {
              x: insertedX,
              y: insertedY,
            },
            data: {
              label: idx === 1 ? entry.label : `${entry.label} ${idx}`,
              kind,
              config: { ...entry.defaultConfig },
            },
          };
          nextNodes = [...nextNodes, insertedNode];

          const usedEdgeIds = new Set(
            nextEdges
              .filter((edge) => edge.target !== targetNode.id)
              .map((edge) => edge.id)
          );
          let nextSelectedEdgeId = state.selectedEdgeId;

          if (incoming.length > 0) {
            nextEdges = nextEdges.map((edge) => {
              if (edge.target !== targetNode.id) return edge;
              let rewrittenId = `${edge.source}->${newId}`;
              let suffix = 2;
              while (usedEdgeIds.has(rewrittenId)) {
                rewrittenId = `${edge.source}->${newId}-${suffix}`;
                suffix += 1;
              }
              usedEdgeIds.add(rewrittenId);
              if (nextSelectedEdgeId === edge.id) {
                nextSelectedEdgeId = rewrittenId;
              }
              return {
                ...edge,
                id: rewrittenId,
                target: newId,
                data: {
                  ...edge.data,
                  kind: edge.data?.kind ?? "sync_http",
                  timeout_ms: edge.data?.timeout_ms ?? 3000,
                  retries: edge.data?.retries ?? 0,
                  traffic_multiplier: edge.data?.traffic_multiplier ?? 1,
                },
              };
            });
          }

          let forwardId = `${newId}->${targetNode.id}`;
          let fwdSuffix = 2;
          while (usedEdgeIds.has(forwardId)) {
            forwardId = `${newId}->${targetNode.id}-${fwdSuffix}`;
            fwdSuffix += 1;
          }

          nextEdges = [
            ...nextEdges,
            {
              id: forwardId,
              source: newId,
              target: targetNode.id,
              type: "trafficEdge",
              data: {
                kind: patch.edge_kind ?? "sync_http",
                timeout_ms: 3000,
                retries: 1,
                traffic_multiplier: 1,
              },
            },
          ];

          return {
            graphVersion: bumpGraphVersion
              ? state.graphVersion + 1
              : state.graphVersion,
            nodes: nextNodes,
            edges: nextEdges,
            selectedEdgeId: nextSelectedEdgeId,
            appliedPatchIds: [...state.appliedPatchIds, patch.id],
          };
        }
      }

      if (!targetMatched) return state;

      return {
        graphVersion: bumpGraphVersion ? state.graphVersion + 1 : state.graphVersion,
        nodes: nextNodes,
        edges: nextEdges,
        selectedEdgeId:
          state.selectedEdgeId && nextEdges.some((e) => e.id === state.selectedEdgeId)
            ? state.selectedEdgeId
            : null,
        appliedPatchIds: [...state.appliedPatchIds, patch.id],
      };
    }),

  applyAllPatches: () => {
    const { patches, applyPatch } = get();
    for (const patch of patches) {
      applyPatch(patch);
    }
  },
}));
