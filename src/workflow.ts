/**
 * Render Workflow service entry point (R2).
 *
 * This process registers one Render `task()` per subagent in the registry and
 * then serves them. When the orchestrator (running in the web service)
 * dispatches a subagent, Render runs the matching task here — on its own
 * isolated instance, with the retries / timeout configured below, and full
 * traces in the Dashboard.
 *
 * Deploy this as a **Workflow** service in the Render Dashboard with start
 * command `npm run start:workflow`. Locally, run it under the Render CLI with
 * `render workflows dev -- npm run dev:workflow` for full-fidelity task runs;
 * the plain `npm run dev` web server uses in-process dispatch and does not need
 * this process at all.
 */
import { task, startTaskServer } from "@renderinc/sdk/workflows";
import { subagents } from "./agents/subagents.js";
import { runSubagent, type SubagentInput } from "./agents/run-subagent.js";
import { assertModelCredentials } from "./model.js";

// Must be set before the first `task()` call so the SDK doesn't auto-start its
// server before every subagent task has registered.
process.env.RENDER_SDK_AUTO_START = "false";

assertModelCredentials();

const taskOptions = {
  timeoutSeconds: 300,
  retry: { maxRetries: 2, waitDurationMs: 2000, backoffScaling: 2 },
};

// Register one task per subagent. The task name matches the subagent name, so
// the dispatch client can address it as `${RENDER_WORKFLOW_SLUG}/${name}`.
for (const def of subagents) {
  task({ name: def.name, ...taskOptions }, async (input: SubagentInput) => runSubagent(def.name, input));
}

console.info(`[workflow] registered subagent tasks: ${subagents.map((s) => s.name).join(", ")}`);

// Under `render workflows dev` (and in production) the socket path is set; start
// the task server now that every subagent has registered. Run directly without
// that harness and there is nothing to serve.
if (process.env.RENDER_SDK_SOCKET_PATH) {
  await startTaskServer();
}
