"use client";

import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { NodeIcon } from "@/components/Canvas/NodeIcon";
import { getCatalogEntry } from "@/lib/nodeCatalog";
import type { ArchitectNode, HealthStatus } from "@/types/chaos";

const STATUS_BADGE: Record<
  HealthStatus,
  { bg: string; fg: string; border: string; label: string }
> = {
  healthy: {
    bg: "var(--pastel-green-bg)",
    fg: "var(--pastel-green-fg)",
    border: "var(--pastel-green-border)",
    label: "HEALTHY",
  },
  degraded: {
    bg: "var(--pastel-yellow-bg)",
    fg: "var(--pastel-yellow-fg)",
    border: "var(--pastel-yellow-border)",
    label: "DEGRADED",
  },
  crashed: {
    bg: "var(--pastel-red-bg)",
    fg: "var(--pastel-red-fg)",
    border: "var(--pastel-red-border)",
    label: "CRASHED",
  },
};

function ServiceNodeInner({ data, selected }: NodeProps<ArchitectNode>) {
  const catalog = getCatalogEntry(data.kind);
  const metric = data.metric;
  const statusStyle = metric ? STATUS_BADGE[metric.status] : null;
  const utilPct = metric ? Math.min(100, Math.max(0, metric.utilization_pct)) : 0;
  const isInternet = data.kind === "internet";

  const borderColor = selected
    ? "var(--text-primary)"
    : data.highlighted
      ? "var(--pastel-blue-fg)"
      : statusStyle
        ? statusStyle.border
        : "var(--border-hairline)";

  return (
    <div
      className="min-w-[216px] max-w-[236px] bg-[var(--bg-surface)] rounded-[8px] transition-shadow duration-150"
      style={{
        border: `1px solid ${borderColor}`,
        boxShadow: selected
          ? "0 0 0 1px var(--text-primary)"
          : data.highlighted
            ? "0 0 0 2px var(--pastel-blue-bg)"
            : "0 1px 2px rgba(0, 0, 0, 0.03)",
      }}
    >
      {!isInternet && (
        <Handle
          type="target"
          position={Position.Left}
          className="!w-2.5 !h-2.5 !bg-[var(--bg-surface)] !border !border-[var(--border-strong)] hover:!border-[var(--text-primary)]"
        />
      )}

      <div className="px-3 py-2.5 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div
            className="w-7 h-7 rounded-[6px] flex items-center justify-center shrink-0 border border-[var(--border-hairline)]"
            style={{
              background: statusStyle ? statusStyle.bg : "var(--bg-bone)",
              color: statusStyle ? statusStyle.fg : "var(--text-body)",
            }}
          >
            <NodeIcon kind={data.kind} size={15} />
          </div>
          <div className="min-w-0">
            <div className="text-[12.5px] font-medium text-[var(--text-primary)] truncate leading-tight">
              {data.label}
            </div>
            <div className="font-mono text-[10px] text-[var(--text-muted)] tracking-[0.04em] uppercase mt-0.5">
              {catalog.shortTag}
            </div>
          </div>
        </div>

        {statusStyle ? (
          <span
            className="rounded-full px-2 py-0.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.05em] shrink-0"
            style={{ background: statusStyle.bg, color: statusStyle.fg }}
          >
            {statusStyle.label}
          </span>
        ) : (
          <span className="rounded-full px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.05em] bg-[var(--bg-bone)] text-[var(--text-muted)] shrink-0">
            IDLE
          </span>
        )}
      </div>

      <div className="px-3 py-2 space-y-1.5">
        <div className="flex items-center justify-between font-mono text-[11px] text-[var(--text-muted)]">
          <span>
            {isInternet
              ? "EDGE ORIGIN"
              : `${data.config.replicas}x · ${data.config.max_rps} rps`}
          </span>
          <span className="text-[var(--text-primary)] font-medium">
            {metric ? `${Math.round(metric.incoming_rps)} rps` : "--"}
          </span>
        </div>

        {!isInternet && (
          <div className="w-full h-[3px] bg-[var(--bg-subtle)] rounded-[2px] overflow-hidden">
            <div
              className="w-full h-full origin-left transition-transform duration-200 motion-reduce:transition-none"
              style={{
                transform: `scaleX(${Math.max(0, Math.min(1, (metric ? utilPct : 0) / 100))})`,
                background: statusStyle ? statusStyle.fg : "var(--border-strong)",
              }}
            />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1 pt-0.5">
          {data.config.is_public && !isInternet && (
            <span className="rounded-full px-1.5 py-[1px] font-mono text-[9px] uppercase tracking-[0.05em] bg-[var(--pastel-blue-bg)] text-[var(--pastel-blue-fg)]">
              PUBLIC
            </span>
          )}
          {!data.config.has_auth && data.kind === "api_service" && (
            <span className="rounded-full px-1.5 py-[1px] font-mono text-[9px] uppercase tracking-[0.05em] bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]">
              NO AUTH
            </span>
          )}
          {data.config.has_rate_limit && (
            <span className="rounded-full px-1.5 py-[1px] font-mono text-[9px] uppercase tracking-[0.05em] bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]">
              RATE LIMIT
            </span>
          )}
          {data.isFaultTarget && (
            <span className="rounded-full px-1.5 py-[1px] font-mono text-[9px] uppercase tracking-[0.05em] bg-[var(--pastel-yellow-bg)] text-[var(--pastel-yellow-fg)]">
              FAULT TARGET
            </span>
          )}
          {metric?.reason && (
            <span
              className="text-[10px] truncate max-w-[185px]"
              style={{ color: statusStyle?.fg ?? "var(--text-muted)" }}
              title={metric.reason}
            >
              {metric.reason}
            </span>
          )}
        </div>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!w-2.5 !h-2.5 !bg-[var(--bg-surface)] !border !border-[var(--border-strong)] hover:!border-[var(--text-primary)]"
      />
    </div>
  );
}

export const ServiceNode = memo(ServiceNodeInner);
