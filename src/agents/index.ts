/**
 * Registry of top-level orchestrator agents that the web service can run.
 *
 * `POST /run/:agent` looks the name up here. Add more orchestrators by adding
 * entries — each is an async factory that takes a checkpointer and returns a
 * compiled Deep Agent.
 */
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { createOrchestrator } from "./orchestrator.js";

export const orchestrators = {
  research: createOrchestrator,
} satisfies Record<string, (checkpointer: BaseCheckpointSaver) => Promise<unknown>>;

export type OrchestratorName = keyof typeof orchestrators;

export function isOrchestratorName(name: string): name is OrchestratorName {
  return Object.prototype.hasOwnProperty.call(orchestrators, name);
}
