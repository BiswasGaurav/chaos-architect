"use client";

import { useEffect } from "react";
import { API_BASE_URL } from "@/lib/api";
import { useArchitectStore } from "@/store/useArchitectStore";
import type {
  AttackChain,
  Finding,
  GraphPatch,
  SimulationTick,
} from "@/types/chaos";

function safeParseJson<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function useChaosStream(simulationId: string | null) {
  const setStage = useArchitectStore((s) => s.setStage);
  const setStreamError = useArchitectStore((s) => s.setStreamError);
  const addFinding = useArchitectStore((s) => s.addFinding);
  const applyTick = useArchitectStore((s) => s.applyTick);
  const addAttackChain = useArchitectStore((s) => s.addAttackChain);
  const addPatch = useArchitectStore((s) => s.addPatch);
  const finishRun = useArchitectStore((s) => s.finishRun);

  useEffect(() => {
    if (!simulationId) return;

    const source = new EventSource(
      `${API_BASE_URL}/api/simulations/${encodeURIComponent(simulationId)}/stream`
    );
    let completed = false;

    source.addEventListener("stage_started", (e) => {
      const payload = safeParseJson<{ stage: string }>(
        (e as MessageEvent).data
      );
      if (payload?.stage) setStage(payload.stage);
    });

    source.addEventListener("finding", (e) => {
      const payload = safeParseJson<Finding>((e as MessageEvent).data);
      if (payload) addFinding(payload);
    });

    source.addEventListener("tick", (e) => {
      const payload = safeParseJson<SimulationTick>((e as MessageEvent).data);
      if (payload) applyTick(payload);
    });

    source.addEventListener("attack_step", (e) => {
      const payload = safeParseJson<AttackChain>((e as MessageEvent).data);
      if (payload) addAttackChain(payload);
    });

    source.addEventListener("remediation", (e) => {
      const payload = safeParseJson<GraphPatch>((e as MessageEvent).data);
      if (payload) addPatch(payload);
    });

    source.addEventListener("complete", (e) => {
      completed = true;
      const payload = safeParseJson<{
        score: number;
        executive_summary?: string;
      }>((e as MessageEvent).data);
      if (payload) {
        finishRun(payload.score, payload.executive_summary ?? null);
      } else {
        setStreamError("Received malformed completion event from backend.");
      }
      source.close();
    });

    source.onerror = () => {
      if (!completed) {
        setStreamError(
          "Simulation stream interrupted. Check backend connection."
        );
      }
      source.close();
    };

    return () => {
      source.close();
    };
  }, [
    simulationId,
    setStage,
    setStreamError,
    addFinding,
    applyTick,
    addAttackChain,
    addPatch,
    finishRun,
  ]);
}
