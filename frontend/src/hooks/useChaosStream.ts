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
      `${API_BASE_URL}/api/simulations/${simulationId}/stream`
    );
    let completed = false;

    source.addEventListener("stage_started", (e) => {
      const payload = JSON.parse((e as MessageEvent).data) as { stage: string };
      setStage(payload.stage);
    });

    source.addEventListener("finding", (e) => {
      addFinding(JSON.parse((e as MessageEvent).data) as Finding);
    });

    source.addEventListener("tick", (e) => {
      applyTick(JSON.parse((e as MessageEvent).data) as SimulationTick);
    });

    source.addEventListener("attack_step", (e) => {
      addAttackChain(JSON.parse((e as MessageEvent).data) as AttackChain);
    });

    source.addEventListener("remediation", (e) => {
      addPatch(JSON.parse((e as MessageEvent).data) as GraphPatch);
    });

    source.addEventListener("complete", (e) => {
      completed = true;
      const payload = JSON.parse((e as MessageEvent).data) as {
        score: number;
        executive_summary?: string;
      };
      finishRun(payload.score, payload.executive_summary ?? null);
      source.close();
    });

    source.onerror = () => {
      if (!completed) {
        setStreamError("Simulation stream interrupted. Check backend connection.");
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
