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

    let disposed = false;
    const currentSimId = simulationId;
    const source = new EventSource(
      `${API_BASE_URL}/api/simulations/${encodeURIComponent(currentSimId)}/stream`
    );
    let completed = false;

    source.addEventListener("stage_started", (e) => {
      if (disposed) return;
      const payload = safeParseJson<{ stage: string }>(
        (e as MessageEvent).data
      );
      if (payload?.stage) setStage(payload.stage, currentSimId);
    });

    source.addEventListener("finding", (e) => {
      if (disposed) return;
      const payload = safeParseJson<Finding>((e as MessageEvent).data);
      if (payload) addFinding(payload, currentSimId);
    });

    source.addEventListener("tick", (e) => {
      if (disposed) return;
      const payload = safeParseJson<SimulationTick>((e as MessageEvent).data);
      if (payload) applyTick(payload, currentSimId);
    });

    source.addEventListener("attack_step", (e) => {
      if (disposed) return;
      const payload = safeParseJson<AttackChain>((e as MessageEvent).data);
      if (payload) addAttackChain(payload, currentSimId);
    });

    source.addEventListener("remediation", (e) => {
      if (disposed) return;
      const payload = safeParseJson<GraphPatch>((e as MessageEvent).data);
      if (payload) addPatch(payload, currentSimId);
    });

    source.addEventListener("complete", (e) => {
      if (disposed) return;
      completed = true;
      const payload = safeParseJson<{
        score: number;
        executive_summary?: string;
      }>((e as MessageEvent).data);
      if (payload) {
        finishRun(payload.score, payload.executive_summary ?? null, currentSimId);
      } else {
        setStreamError(
          "Received malformed completion event from backend.",
          currentSimId
        );
      }
      source.close();
    });

    source.addEventListener("error", (e) => {
      if (disposed || completed) return;
      const rawData = (e as MessageEvent)?.data;
      const payload =
        typeof rawData === "string"
          ? safeParseJson<{ detail?: string; message?: string }>(rawData)
          : null;
      if (payload && (payload.detail || payload.message)) {
        completed = true;
        setStreamError(
          payload.detail ?? payload.message ?? "Simulation error.",
          currentSimId
        );
        source.close();
      }
    });

    source.onerror = () => {
      if (disposed) return;
      if (!completed) {
        setStreamError(
          "Simulation stream interrupted. Check backend connection.",
          currentSimId
        );
      }
      source.close();
    };

    return () => {
      disposed = true;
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
