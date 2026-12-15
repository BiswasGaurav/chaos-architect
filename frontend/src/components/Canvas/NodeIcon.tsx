"use client";

import {
  CloudArrowUp,
  Cpu,
  Database,
  Funnel,
  Globe,
  Lightning,
  Queue,
  ShareNetwork,
  ShieldCheck,
  Sparkle,
} from "@phosphor-icons/react";
import type { NodeKind } from "@/types/chaos";

interface NodeIconProps {
  kind: NodeKind;
  size?: number;
  className?: string;
}

export function NodeIcon({ kind, size = 16, className = "" }: NodeIconProps) {
  const props = { size, weight: "bold" as const, className };
  switch (kind) {
    case "internet":
      return <Globe {...props} />;
    case "load_balancer":
      return <ShareNetwork {...props} />;
    case "rate_limiter":
      return <ShieldCheck {...props} />;
    case "api_service":
      return <Cpu {...props} />;
    case "worker":
      return <Lightning {...props} />;
    case "queue":
      return <Queue {...props} />;
    case "cache":
      return <Funnel {...props} />;
    case "database":
      return <Database {...props} />;
    case "external_ai":
      return <Sparkle {...props} />;
    case "external_api":
      return <CloudArrowUp {...props} />;
  }
}
