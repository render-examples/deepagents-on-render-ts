/**
 * Subagent registry — THE main customization surface (R7).
 *
 * Add, remove, or rewrite entries here to define your own agents. Every other
 * part of the system reads from this list:
 *
 *   - the orchestrator passes these to `createDeepAgent` so the `task` tool and
 *     system prompt know which subagents exist;
 *   - the Render Workflow service (`src/workflow.ts`) registers one Workflow
 *     `task()` per entry, so each subagent runs on its own isolated instance;
 *   - the dispatch middleware (`src/workflows/dispatch-middleware.ts`) routes a
 *     `task` tool call to the matching Workflow task by `name`.
 *
 * You should not need to touch the infrastructure files to change the agents.
 */
import type { StructuredTool } from "@langchain/core/tools";
import { webSearch } from "./tools.js";

export interface SubagentDef {
  /** Unique name. Used as the `subagent_type` and the Render Workflow task name. */
  name: string;
  /** Shown to the orchestrator so it knows when to delegate. Be specific. */
  description: string;
  /** The subagent's own system prompt. */
  systemPrompt: string;
  /** Optional model override (string id or LangChain model). Defaults to MODEL. */
  model?: string;
  /** Tools available to this subagent. */
  tools?: StructuredTool[];
}

export const subagents: SubagentDef[] = [
  {
    name: "researcher",
    description:
      "Researches a single topic and returns concise, well-organized findings with key facts and sources. Delegate one topic at a time.",
    systemPrompt: [
      "You are a meticulous research assistant.",
      "Given a topic, gather the most relevant facts and return a tight, structured summary.",
      "Use the web_search tool when you need external information.",
      "Return bullet points grouped by theme. Do not write a full report — just the findings.",
    ].join(" "),
    tools: [webSearch],
  },
  {
    name: "editor",
    description:
      "Turns raw research findings into a polished, well-structured markdown report. Delegate once research is complete.",
    systemPrompt: [
      "You are a sharp editor.",
      "Given research findings, write a clear, well-structured markdown report with a title, short intro, themed sections, and a conclusion.",
      "Tighten prose, remove redundancy, and keep it factual. Return only the report markdown.",
    ].join(" "),
  },
];

export function findSubagent(name: string): SubagentDef | undefined {
  return subagents.find((s) => s.name === name);
}
