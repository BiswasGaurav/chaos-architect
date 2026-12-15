"use client";

import { useCallback, useEffect, useRef } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  type EdgeTypes,
  type NodeTypes,
} from "@xyflow/react";
import { ServiceNode } from "@/components/Canvas/ServiceNode";
import { TrafficEdge } from "@/components/Canvas/TrafficEdge";
import { useArchitectStore } from "@/store/useArchitectStore";
import type { ArchitectEdge, ArchitectNode, NodeKind } from "@/types/chaos";

const nodeTypes: NodeTypes = {
  serviceNode: ServiceNode,
};

const edgeTypes: EdgeTypes = {
  trafficEdge: TrafficEdge,
};

const THEME_CANVAS_COLORS = {
  light: {
    dot: "#D9D8D3",
    mask: "rgba(251, 251, 250, 0.72)",
    idle: "#EAEAEA",
    healthy: "#B7D4B3",
    degraded: "#E6D095",
    crashed: "#EFC2C4",
  },
  beige: {
    dot: "#B9A185",
    mask: "rgba(234, 220, 201, 0.74)",
    idle: "#C7B093",
    healthy: "#B0C5A4",
    degraded: "#D4B77C",
    crashed: "#D5A39B",
  },
  dark: {
    dot: "#30302B",
    mask: "rgba(18, 18, 17, 0.74)",
    idle: "#2C2C28",
    healthy: "#2B4530",
    degraded: "#483C20",
    crashed: "#522A2C",
  },
} as const;

function CanvasInner() {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const { screenToFlowPosition, fitView } = useReactFlow();
  const nodesInitialized = useNodesInitialized();
  const fittedVersionRef = useRef<number>(0);
  const userMovedViewportRef = useRef<boolean>(false);

  const theme = useArchitectStore((s) => s.theme);
  const graphVersion = useArchitectStore((s) => s.graphVersion);
  const nodes = useArchitectStore((s) => s.nodes);
  const isStreaming = useArchitectStore((s) => s.isStreaming);

  const scheduleFitView = useCallback(
    (delayMs: number) => {
      const el = wrapperRef.current;
      if (!el || el.clientWidth === 0 || el.clientHeight === 0) return undefined;
      const reducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      return window.setTimeout(() => {
        const currentEl = wrapperRef.current;
        if (!currentEl || currentEl.clientWidth === 0 || currentEl.clientHeight === 0) {
          return;
        }
        fittedVersionRef.current = graphVersion;
        void fitView({
          padding: "12%",
          maxZoom: 0.94,
          duration: reducedMotion ? 0 : 180,
        });
      }, delayMs);
    },
    [fitView, graphVersion]
  );

  useEffect(() => {
    userMovedViewportRef.current = false;
  }, [graphVersion]);

  useEffect(() => {
    if (!nodesInitialized || graphVersion === 0) return;
    if (fittedVersionRef.current === graphVersion) return;
    const timer = scheduleFitView(50);
    if (timer === undefined) return;
    return () => window.clearTimeout(timer);
  }, [nodesInitialized, graphVersion, scheduleFitView]);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let lastW = el.clientWidth;
    let lastH = el.clientHeight;
    let timer: number | undefined;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      if (w === 0 || h === 0) {
        lastW = w;
        lastH = h;
        return;
      }
      const becameVisible = lastW === 0 || lastH === 0;
      const resizedSignificantly =
        Math.abs(w - lastW) > 12 || Math.abs(h - lastH) > 12;
      lastW = w;
      lastH = h;
      if (!becameVisible && (!resizedSignificantly || userMovedViewportRef.current)) {
        return;
      }
      if (timer !== undefined) window.clearTimeout(timer);
      timer = scheduleFitView(70);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [scheduleFitView]);
  const edges = useArchitectStore((s) => s.edges);
  const onNodesChange = useArchitectStore((s) => s.onNodesChange);
  const onEdgesChange = useArchitectStore((s) => s.onEdgesChange);
  const onConnect = useArchitectStore((s) => s.onConnect);
  const selectNode = useArchitectStore((s) => s.selectNode);
  const selectEdge = useArchitectStore((s) => s.selectEdge);
  const addNodeFromPalette = useArchitectStore((s) => s.addNodeFromPalette);

  const palette = THEME_CANVAS_COLORS[theme];

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const kind = event.dataTransfer.getData(
        "application/chaos-node-kind"
      ) as NodeKind;
      if (!kind) return;
      const position = screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      addNodeFromPalette(kind, {
        x: Math.round(position.x - 108),
        y: Math.round(position.y - 36),
      });
    },
    [screenToFlowPosition, addNodeFromPalette]
  );

  return (
    <div ref={wrapperRef} className="w-full h-full relative">
      {nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
          <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-center text-[12px] text-[var(--text-muted)]">
            Drag a component from the left palette or load a starter template above to start modeling.
          </div>
        </div>
      )}
      <ReactFlow<ArchitectNode, ArchitectEdge>
        className={theme === "dark" ? "dark" : "light"}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        nodesDraggable={!isStreaming}
        nodesConnectable={!isStreaming}
        onNodeClick={(_, node) => selectNode(node.id)}
        onEdgeClick={(_, edge) => selectEdge(edge.id)}
        onMoveEnd={(evt) => {
          if (evt !== null) userMovedViewportRef.current = true;
        }}
        onPaneClick={() => {
          selectNode(null);
          selectEdge(null);
        }}
        onDragOver={onDragOver}
        onDrop={onDrop}
        fitView
        fitViewOptions={{ padding: "12%", maxZoom: 0.94 }}
        minZoom={0.18}
        maxZoom={1.7}
        deleteKeyCode={isStreaming ? null : ["Backspace", "Delete"]}
      >
        <Background
          variant={BackgroundVariant.Dots}
          color={palette.dot}
          bgColor="var(--bg-canvas)"
          gap={22}
          size={1.25}
        />
        <Controls
          position="bottom-right"
          showInteractive={false}
          className="!scale-90 !origin-bottom-right sm:!scale-100"
        />
        <MiniMap<ArchitectNode>
          position="top-left"
          className="!hidden sm:!block"
          pannable
          zoomable
          style={{ width: 144, height: 94 }}
          nodeColor={(node) => {
            const status = node.data?.metric?.status;
            if (status === "crashed") return palette.crashed;
            if (status === "degraded") return palette.degraded;
            if (status === "healthy") return palette.healthy;
            return palette.idle;
          }}
          maskColor={palette.mask}
        />
      </ReactFlow>
    </div>
  );
}

export function ArchitectureCanvas() {
  return (
    <ReactFlowProvider>
      <CanvasInner />
    </ReactFlowProvider>
  );
}
