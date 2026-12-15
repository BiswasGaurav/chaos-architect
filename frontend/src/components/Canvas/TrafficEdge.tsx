"use client";

import { memo } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type EdgeProps,
} from "@xyflow/react";
import type { ArchitectEdge } from "@/types/chaos";

function TrafficEdgeInner({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps<ArchitectEdge>) {
  const isBypassEdge = targetX - sourceX > 420 && Math.abs(targetY - sourceY) < 40;
  let edgePath: string;
  let labelX: number;
  let labelY: number;

  if (isBypassEdge) {
    const midX = (sourceX + targetX) / 2;
    const midY = (sourceY + targetY) / 2;
    const archHeight = 160;
    edgePath = `M ${sourceX},${sourceY} Q ${midX},${midY - archHeight} ${targetX},${targetY}`;
    labelX = midX;
    labelY = midY - archHeight * 0.5;
  } else {
    const [bezierPath, bx, by] = getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
    });
    edgePath = bezierPath;
    labelX = bx;
    labelY = by;
  }

  const metric = data?.metric;
  const edgeKind = data?.kind ?? "sync_http";
  const timeoutMs = data?.timeout_ms ?? null;
  const isUnbounded = edgeKind === "sync_http" && timeoutMs === null;

  let stroke = "var(--edge-idle)";
  if (selected) stroke = "var(--text-primary)";
  else if (metric?.status === "failed") stroke = "var(--pastel-red-fg)";
  else if (metric?.status === "bottleneck") stroke = "var(--pastel-yellow-fg)";
  else if (metric && metric.rps > 0) stroke = "var(--pastel-green-fg)";

  const isActive = Boolean(metric && metric.rps > 0 && metric.status !== "failed");

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        className={isActive ? "edge-animated" : ""}
        style={{
          stroke,
          strokeWidth: selected ? 2 : metric ? 1.75 : 1.35,
          strokeDasharray:
            metric?.status === "failed"
              ? "4 4"
              : edgeKind === "async_queue"
                ? "5 3"
                : undefined,
        }}
      />
      <EdgeLabelRenderer>
        <div
          style={{
            position: "absolute",
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
            pointerEvents: "all",
            zIndex: 10,
          }}
          className="nodrag nopan"
        >
          <div
            className="px-1.5 py-0.5 rounded-[4px] border font-mono text-[9.5px] leading-tight flex items-center gap-1.5 bg-[var(--bg-surface)]"
            style={{
              borderColor: selected
                ? "var(--text-primary)"
                : "var(--border-hairline)",
              color:
                metric?.status === "failed"
                  ? "var(--pastel-red-fg)"
                  : metric?.status === "bottleneck"
                    ? "var(--pastel-yellow-fg)"
                    : "var(--text-muted)",
            }}
          >
            <span>{edgeKind.replace("_", " ")}</span>
            {timeoutMs !== null ? (
              <span className="text-[var(--pastel-green-fg)]">
                {timeoutMs}ms
              </span>
            ) : isUnbounded ? (
              <span className="text-[var(--pastel-red-fg)]">unbounded</span>
            ) : null}
            {metric ? (
              <span className="text-[var(--text-primary)] font-medium">
                {Math.round(metric.rps)}r/s
              </span>
            ) : null}
          </div>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

export const TrafficEdge = memo(TrafficEdgeInner);
