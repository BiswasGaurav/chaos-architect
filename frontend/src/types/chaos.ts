import type { Edge, Node } from "@xyflow/react";
import type { components } from "@/types/api";

export type NodeKind = components["schemas"]["ArchNode"]["kind"];
export type EdgeKind = components["schemas"]["ArchEdge"]["kind"];
export type NodeConfig = components["schemas"]["NodeConfig"];
export type ArchNode = components["schemas"]["ArchNode"];
export type ArchEdge = components["schemas"]["ArchEdge"];
export type ArchitectureGraph = components["schemas"]["ArchitectureGraph"];

export type ScenarioType = components["schemas"]["CreateSimulationRequest"]["scenario"];
export type HealthStatus = components["schemas"]["NodeTickMetric"]["status"];
export type EdgeTrafficStatus = components["schemas"]["EdgeTickMetric"]["status"];
export type FindingSeverity = components["schemas"]["Finding"]["severity"];
export type Finding = components["schemas"]["Finding"];
export type NodeTickMetric = components["schemas"]["NodeTickMetric"];
export type EdgeTickMetric = components["schemas"]["EdgeTickMetric"];
export type SimulationTick = components["schemas"]["SimulationTick"];
export type AttackChain = components["schemas"]["AttackChain"];
export type GraphPatch = components["schemas"]["GraphPatch"];
export type RedTeamReport = components["schemas"]["RedTeamReport"];
export type TemplateItem = components["schemas"]["TemplateItem"];
export type ComposeExportResponse = components["schemas"]["ComposeExportResponse"];
export type ReportExportResponse = components["schemas"]["ReportExportResponse"];
export type ProjectSummary = components["schemas"]["ProjectSummary"];
export type ProjectDetail = components["schemas"]["ProjectDetail"];
export type SimulationSummary = components["schemas"]["SimulationSummary"];
export type SimulationResult = components["schemas"]["SimulationResult"];

export type ServiceNodeData = {
  label: string;
  kind: NodeKind;
  config: NodeConfig;
  metric?: NodeTickMetric;
  highlighted?: boolean;
  isFaultTarget?: boolean;
};

export type TrafficEdgeData = {
  kind: EdgeKind;
  timeout_ms: number | null;
  retries: number;
  traffic_multiplier: number;
  metric?: EdgeTickMetric;
  highlighted?: boolean;
};

export type ArchitectNode = Node<ServiceNodeData, "serviceNode">;
export type ArchitectEdge = Edge<TrafficEdgeData, "trafficEdge">;
