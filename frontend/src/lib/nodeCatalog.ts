import type { NodeConfig, NodeKind, ScenarioType } from "@/types/chaos";

export interface NodeCatalogEntry {
  kind: NodeKind;
  label: string;
  shortTag: string;
  description: string;
  defaultConfig: NodeConfig;
}

export const NODE_CATALOG: NodeCatalogEntry[] = [
  {
    kind: "internet",
    label: "Public Internet",
    shortTag: "ENTRY",
    description: "External traffic origin and client requests.",
    defaultConfig: {
      max_rps: 100000,
      latency_ms: 5,
      cost_per_1k_calls: 0,
      is_public: true,
      has_auth: false,
      has_rate_limit: false,
      replicas: 1,
    },
  },
  {
    kind: "load_balancer",
    label: "Load Balancer",
    shortTag: "PROXY",
    description: "Distributes incoming HTTP across replicas.",
    defaultConfig: {
      max_rps: 2500,
      latency_ms: 4,
      cost_per_1k_calls: 0,
      is_public: true,
      has_auth: false,
      has_rate_limit: false,
      replicas: 1,
    },
  },
  {
    kind: "rate_limiter",
    label: "Rate Limiter",
    shortTag: "GUARD",
    description: "Caps burst traffic and drops excess requests.",
    defaultConfig: {
      max_rps: 115,
      latency_ms: 2,
      cost_per_1k_calls: 0,
      is_public: true,
      has_auth: true,
      has_rate_limit: true,
      replicas: 2,
    },
  },
  {
    kind: "api_service",
    label: "API Service",
    shortTag: "HTTP",
    description: "Application server handling synchronous routes.",
    defaultConfig: {
      max_rps: 450,
      latency_ms: 24,
      cost_per_1k_calls: 0,
      is_public: true,
      has_auth: true,
      has_rate_limit: false,
      replicas: 1,
    },
  },
  {
    kind: "queue",
    label: "Message Queue",
    shortTag: "ASYNC",
    description: "Buffers spikes and decouples downstream workers.",
    defaultConfig: {
      max_rps: 1500,
      latency_ms: 5,
      cost_per_1k_calls: 0,
      is_public: false,
      has_auth: true,
      has_rate_limit: false,
      replicas: 1,
    },
  },
  {
    kind: "worker",
    label: "Background Worker",
    shortTag: "JOBS",
    description: "Processes queued or long-running tasks.",
    defaultConfig: {
      max_rps: 300,
      latency_ms: 120,
      cost_per_1k_calls: 0,
      is_public: false,
      has_auth: true,
      has_rate_limit: false,
      replicas: 1,
    },
  },
  {
    kind: "cache",
    label: "Redis Cache",
    shortTag: "CACHE",
    description: "In-memory cache protecting database reads.",
    defaultConfig: {
      max_rps: 1800,
      latency_ms: 2,
      cost_per_1k_calls: 0,
      is_public: false,
      has_auth: true,
      has_rate_limit: false,
      replicas: 1,
    },
  },
  {
    kind: "database",
    label: "Postgres DB",
    shortTag: "DATA",
    description: "Primary relational data store with connection cap.",
    defaultConfig: {
      max_rps: 340,
      latency_ms: 18,
      cost_per_1k_calls: 0,
      is_public: false,
      has_auth: true,
      has_rate_limit: false,
      replicas: 1,
    },
  },
  {
    kind: "external_ai",
    label: "External AI",
    shortTag: "LLM",
    description: "Third-party inference API with per-call billing.",
    defaultConfig: {
      max_rps: 360,
      latency_ms: 850,
      cost_per_1k_calls: 18,
      is_public: false,
      has_auth: true,
      has_rate_limit: false,
      replicas: 1,
    },
  },
  {
    kind: "external_api",
    label: "External API",
    shortTag: "EXT",
    description: "Payment, webhook, or partner SaaS dependency.",
    defaultConfig: {
      max_rps: 320,
      latency_ms: 240,
      cost_per_1k_calls: 2.5,
      is_public: false,
      has_auth: true,
      has_rate_limit: false,
      replicas: 1,
    },
  },
];

export const SCENARIO_OPTIONS: {
  id: ScenarioType;
  label: string;
  shortDescription: string;
}[] = [
  {
    id: "traffic_spike",
    label: "Traffic Spike (10x)",
    shortDescription: "Steep edge RPS ramp testing worker and DB ceilings.",
  },
  {
    id: "kill_cache",
    label: "Kill Redis / Cache",
    shortDescription: "Cache dies at tick 2, triggering a 4x DB stampede.",
  },
  {
    id: "external_hang",
    label: "External AI Hang",
    shortDescription: "External API stalls; unbounded sync calls lock callers.",
  },
  {
    id: "cost_abuse",
    label: "Cost Abuse / Bot Flood",
    shortDescription: "Unauthenticated bot storm amplifies paid AI spend.",
  },
  {
    id: "security_red_team",
    label: "Security Red-Team",
    shortDescription: "Probes public DB/cache ports and unauthenticated routes.",
  },
];

export function getCatalogEntry(kind: NodeKind): NodeCatalogEntry {
  return NODE_CATALOG.find((item) => item.kind === kind) ?? NODE_CATALOG[3];
}
