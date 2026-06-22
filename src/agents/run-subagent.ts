/**
 * The single, substrate-agnostic way to execute a subagent.
 *
 * This is the function that actually runs a subagent's LLM loop. It is called
 * from exactly two places, and the call is identical in both:
 *
 *   - in-process (local dev): the dispatch middleware calls it directly;
 *   - on Render (production): the Workflow service wraps it in a `task()`, so
 *     each call runs on its own isolated instance with retries and a timeout.
 *
 * Keeping execution in one place means a subagent behaves the same whether it
 * runs on your laptop or as a Render Workflow task — only the substrate differs.
 */
import { createAgent } from "langchain";
import { AIMessage } from "@langchain/core/messages";
import { defaultModel } from "../model.js";
import { findSubagent } from "./subagents.js";

export interface SubagentInput {
  /** The instruction the orchestrator handed to the subagent. */
  description: string;
}

export interface SubagentOutput {
  text: string;
}

function extractText(message: AIMessage | undefined): string {
  if (!message) return "";
  const { content } = message;
  if (typeof content === "string") return content;
  // Anthropic-style content blocks: concatenate the text parts.
  return content
    .map((block) => (typeof block === "string" ? block : "text" in block ? block.text : ""))
    .join("");
}

export async function runSubagent(name: string, input: SubagentInput): Promise<SubagentOutput> {
  const def = findSubagent(name);
  if (!def) {
    throw new Error(`Unknown subagent "${name}". Known subagents are defined in src/agents/subagents.ts.`);
  }

  const agent = createAgent({
    model: def.model ?? defaultModel(),
    systemPrompt: def.systemPrompt,
    tools: def.tools ?? [],
  });

  const result = await agent.invoke({
    messages: [{ role: "user", content: input.description }],
  });

  const messages = result.messages ?? [];
  const last = messages[messages.length - 1];
  return { text: extractText(last as AIMessage) };
}
