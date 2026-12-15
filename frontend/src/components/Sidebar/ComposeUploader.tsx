"use client";

import { useState } from "react";
import { FileCode, UploadSimple } from "@phosphor-icons/react";
import { parseComposeYaml } from "@/lib/api";
import { useArchitectStore } from "@/store/useArchitectStore";

const SAMPLE_COMPOSE = `services:
  fastapi-api:
    image: python:3.14-slim
    ports:
      - "8000:8000"
    environment:
      OPENAI_API_KEY: \${OPENAI_API_KEY}
      AUTH_REQUIRED: "false"
    depends_on:
      - redis-cache
      - postgres-db
  redis-cache:
    image: redis:7.4-alpine
  postgres-db:
    image: postgres:16-alpine
`;

export function ComposeUploader() {
  const [yamlText, setYamlText] = useState(SAMPLE_COMPOSE);
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const loadGraph = useArchitectStore((s) => s.loadGraph);

  async function handleParse(sourceText: string) {
    setError(null);
    setIsParsing(true);
    try {
      const graph = await parseComposeYaml(sourceText, "Imported Compose Stack");
      loadGraph(graph, { projectId: null, composeYaml: sourceText });
      setExpanded(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to parse compose YAML."
      );
    } finally {
      setIsParsing(false);
    }
  }

  function handleFileRead(file: File) {
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      setYamlText(text);
      void handleParse(text);
    };
    reader.onerror = () => {
      setError("Failed to read local docker-compose file.");
    };
    reader.readAsText(file);
  }

  return (
    <div className="border-t border-[var(--border-hairline)] pt-4">
      <div className="flex items-center justify-between mb-2">
        <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">
          Docker Compose Import
        </span>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-[11px] font-medium text-[var(--text-body)] hover:text-[var(--text-primary)] underline underline-offset-4 cursor-pointer"
        >
          {expanded ? "Collapse" : "Paste YAML"}
        </button>
      </div>

      <label
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (file) handleFileRead(file);
        }}
        className={`flex flex-col items-center justify-center gap-1.5 p-3 rounded-[8px] border border-dashed text-center cursor-pointer transition-colors focus-within:ring-1 focus-within:ring-[var(--text-primary)] ${
          isDragging
            ? "border-[var(--text-primary)] bg-[var(--bg-subtle)]"
            : "border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)]"
        }`}
      >
        <input
          type="file"
          accept=".yml,.yaml"
          aria-label="Browse local docker-compose.yml file"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleFileRead(file);
            e.target.value = "";
          }}
        />
        <UploadSimple
          size={16}
          weight="bold"
          className="text-[var(--text-body)]"
        />
        <span className="text-[11.5px] font-medium text-[var(--text-body)]">
          Drop docker-compose.yml
        </span>
        <span className="text-[10.5px] text-[var(--text-muted)]">
          or click to browse local file
        </span>
      </label>

      {expanded && (
        <div className="mt-2.5 space-y-2">
          <textarea
            value={yamlText}
            onChange={(e) => setYamlText(e.target.value)}
            rows={7}
            spellCheck={false}
            aria-label="Docker Compose YAML"
            className="w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 font-mono text-[11px] leading-relaxed text-[var(--text-body)] focus:outline-none focus:border-[var(--text-primary)]"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isParsing}
              onClick={() => void handleParse(yamlText)}
              className="btn-primary flex-1 py-1.5 px-3 text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <FileCode size={13} weight="bold" />
              {isParsing ? "Parsing..." : "Parse to Canvas"}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="mt-2 rounded-[6px] border border-[var(--pastel-red-border)] bg-[var(--pastel-red-bg)] px-2.5 py-1.5 text-[11px] text-[var(--pastel-red-fg)]">
          {error}
        </div>
      )}
    </div>
  );
}
