/**
 * The orchestrator — a Deep Agent that plans the work and delegates to subagents.
 *
 * What makes this orchestrator "production on Render":
 *   - `checkpointer`: a Postgres-backed saver, so the run is durable and can be
 *     paused/resumed across restarts and replicas (R1, R3).
 *   - `interruptOn`: `publish_report` is gated behind a human approval, which
 *     pauses the run with state held in Postgres (R3).
 *   - `middleware`: the Workflow dispatch middleware intercepts the built-in
 *     `task` tool and runs each subagent as a Render Workflow task instead of
 *     in-process (R2).
 *
 * The orchestrator itself runs inside the web service (it owns the checkpoint /
 * interrupt state); only the subagents fan out to Workflows.
 */
import { createDeepAgent, type SubAgent } from "deepagents";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { defaultModel } from "../model.js";
import { workflowDispatchMiddleware } from "../workflows/dispatch-middleware.js";
import { subagents } from "./subagents.js";
import { publishReport } from "./tools.js";

const ORCHESTRATOR_PROMPT = [
  "You are a research orchestrator. You coordinate specialist subagents to produce a polished research report.",
  "",
  "Follow this process:",
  "1. Use the `task` tool to delegate research to the `researcher` subagent. Give it one clear topic.",
  "2. Once you have findings, use the `task` tool to delegate to the `editor` subagent to turn the findings into a polished markdown report.",
  "3. When the report is ready, call `publish_report` with the title and body. This requires human approval.",
  "",
  "Do not do the research or writing yourself — always delegate via the `task` tool. Keep your own messages brief.",
].join("\n");

/** Map our editable registry to the SubAgent shape deepagents expects. */
function toSubAgents(): SubAgent[] {
  return subagents.map((s) => ({
    name: s.name,
    description: s.description,
    systemPrompt: s.systemPrompt,
    ...(s.model ? { model: s.model } : {}),
    ...(s.tools ? { tools: s.tools } : {}),
  }));
}

export async function createOrchestrator(checkpointer: BaseCheckpointSaver) {
  return createDeepAgent({
    model: defaultModel(),
    systemPrompt: ORCHESTRATOR_PROMPT,
    tools: [publishReport],
    subagents: toSubAgents(),
    middleware: [workflowDispatchMiddleware()],
    // Human-in-the-loop: pause before publishing so a human can approve/edit/reject.
    interruptOn: {
      publish_report: { allowedDecisions: ["approve", "edit", "reject"] },
    },
    checkpointer,
  });
}
