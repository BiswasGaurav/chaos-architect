import type {
  ArchitectureGraph,
  ComposeExportResponse,
  ProjectDetail,
  ProjectSummary,
  RedTeamReport,
  ReportExportResponse,
  ScenarioType,
  Finding,
  SimulationResult,
  SimulationSummary,
  SimulationTick,
  TemplateItem,
} from "@/types/chaos";

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"
).replace(/\/+$/, "");

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const data = await response.json();
      if (typeof data?.detail === "string") {
        detail = data.detail;
      } else if (Array.isArray(data?.detail) && data.detail.length > 0) {
        const firstMsg = data.detail[0]?.msg;
        if (typeof firstMsg === "string") detail = firstMsg;
      }
    } catch {
      // Fallback to HTTP status message
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

export function fetchTemplates(signal?: AbortSignal): Promise<TemplateItem[]> {
  return requestJson<TemplateItem[]>("/api/templates", { signal });
}

export function parseComposeYaml(
  yamlText: string,
  name?: string,
  signal?: AbortSignal
): Promise<ArchitectureGraph> {
  return requestJson<ArchitectureGraph>("/api/parse/compose", {
    method: "POST",
    signal,
    body: JSON.stringify({ yaml_text: yamlText, name }),
  });
}

export function exportHardenedCompose(
  graph: ArchitectureGraph,
  originalYaml?: string | null,
  signal?: AbortSignal
): Promise<ComposeExportResponse> {
  return requestJson<ComposeExportResponse>("/api/export/compose", {
    method: "POST",
    signal,
    body: JSON.stringify({ graph, original_yaml: originalYaml ?? null }),
  });
}

export function exportPreMortemReport(
  payload: {
    graph: ArchitectureGraph;
    scenario: ScenarioType;
    findings: Finding[];
    ticks: SimulationTick[];
    report: RedTeamReport | null;
  },
  signal?: AbortSignal
): Promise<ReportExportResponse> {
  return requestJson<ReportExportResponse>("/api/export/report", {
    method: "POST",
    signal,
    body: JSON.stringify(payload),
  });
}

export function createSimulation(
  payload: {
    graph: ArchitectureGraph;
    scenario: ScenarioType;
    base_rps: number;
    target_node_id?: string | null;
    project_id?: string | null;
  },
  signal?: AbortSignal
): Promise<{ simulation_id: string }> {
  return requestJson<{ simulation_id: string }>("/api/simulations", {
    method: "POST",
    signal,
    body: JSON.stringify(payload),
  });
}

export function fetchRecentSimulations(signal?: AbortSignal): Promise<SimulationSummary[]> {
  return requestJson<SimulationSummary[]>("/api/simulations", { signal });
}

export function fetchSimulationById(id: string, signal?: AbortSignal): Promise<SimulationResult> {
  return requestJson<SimulationResult>(
    `/api/simulations/${encodeURIComponent(id)}`,
    { signal }
  );
}

export function fetchProjects(signal?: AbortSignal): Promise<ProjectSummary[]> {
  return requestJson<ProjectSummary[]>("/api/projects", { signal });
}

export function saveProject(
  payload: {
    id?: string | null;
    name: string;
    graph: ArchitectureGraph;
    compose_yaml?: string | null;
  },
  signal?: AbortSignal
): Promise<ProjectDetail> {
  return requestJson<ProjectDetail>("/api/projects", {
    method: "POST",
    signal,
    body: JSON.stringify(payload),
  });
}

export function loadProject(id: string, signal?: AbortSignal): Promise<ProjectDetail> {
  return requestJson<ProjectDetail>(
    `/api/projects/${encodeURIComponent(id)}`,
    { signal }
  );
}

export function deleteProject(id: string): Promise<{ status: string; id: string }> {
  return requestJson<{ status: string; id: string }>(
    `/api/projects/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    }
  );
}
