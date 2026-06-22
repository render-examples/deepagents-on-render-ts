/**
 * Workflow dispatch middleware (R2).
 *
 * Deep Agents give the orchestrator a built-in `task` tool that normally spawns
 * a subagent *in-process*. This middleware intercepts that tool call and, in
 * production, dispatches the subagent to its own Render Workflow task instead —
 * so each subagent runs on an isolated instance with its own retries, timeout,
 * and compute plan, all visible in the Render Dashboard.
 *
 * How the interception works: `wrapToolCall` runs around every tool call. When
 * the call is `task` for a subagent we recognize, we short-circuit — we never
 * invoke the original (in-process) handler. We run the subagent ourselves (via
 * Workflows or in-process, depending on `dispatchMode`) and return the result as
 * a ToolMessage. Any unrecognized delegation (e.g. the built-in
 * "general-purpose" subagent) falls through to the default in-process handler.
 */
import { createMiddleware, ToolMessage } from "langchain";
import { config } from "../config.js";
import { findSubagent } from "../agents/subagents.js";
import { runSubagent } from "../agents/run-subagent.js";
import { dispatchSubagentToWorkflow } from "./render-client.js";

interface TaskToolArgs {
  subagent_type?: string;
  description?: string;
}

export function workflowDispatchMiddleware() {
  return createMiddleware({
    name: "WorkflowDispatchMiddleware",
    wrapToolCall: async (request, handler) => {
      if (request.toolCall.name !== "task") {
        return handler(request);
      }

      const args = (request.toolCall.args ?? {}) as TaskToolArgs;
      const name = args.subagent_type;
      const description = args.description ?? "";

      // Unknown subagent (e.g. deepagents' built-in "general-purpose"): let the
      // default in-process subagent handle it.
      if (!name || !findSubagent(name)) {
        return handler(request);
      }

      const input = { description };
      const { text } =
        config.dispatchMode === "render"
          ? await dispatchSubagentToWorkflow(name, input)
          : await runSubagent(name, input);

      return new ToolMessage({
        content: text,
        tool_call_id: request.toolCall.id!,
        name: name,
      });
    },
  });
}
