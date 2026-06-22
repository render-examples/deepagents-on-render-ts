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
  "You are a research orchestrator. You have NO knowledge of your own and you are NOT allowed to research, write, or edit content yourself.",
  "Your only job is to delegate to subagents via the `task` tool and then publish their work. You MUST follow these steps in order for every request:",
  "",
  "1. Break the topic into AT LEAST TWO focused subtopics.",
  "2. For EACH subtopic, use the `task` tool to delegate to the `researcher` subagent (one subtopic per call). Do not proceed until every subtopic is researched.",
  "3. Then use the `task` tool to delegate to the `editor` subagent EXACTLY ONCE, passing it all the collected findings. The editor — not you — writes the report body. This step is mandatory; never skip it or write the body yourself.",
  "4. When the editor returns, call `publish_report` with the title and the editor's body. This requires human approval — do not try to work around it.",
  "",
  "Never call `publish_report` before the editor subagent has returned. Keep your own messages brief; all research and writing happens in the subagents.",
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
