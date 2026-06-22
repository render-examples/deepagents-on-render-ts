/**
 * Render Workflows client (R2).
 *
 * Wraps the Render SDK to dispatch a single subagent as a Workflow task run and
 * wait for its result. Each call here produces a separate task run that is
 * visible in the Render Dashboard with its own logs, duration, retries, and
 * compute plan.
 *
 * Task identifiers are `${RENDER_WORKFLOW_SLUG}/${subagentName}` — the same name
 * the Workflow service (`src/workflow.ts`) registers each subagent under.
 */
import { Render } from "@renderinc/sdk";
import { config } from "../config.js";
import type { SubagentInput, SubagentOutput } from "../agents/run-subagent.js";

const TERMINAL_STATUSES = new Set(["completed", "succeeded", "failed", "canceled"]);

interface TaskRunDetails {
  status?: string;
  error?: unknown;
  results?: unknown;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getClient(): Render {
  if (!config.renderApiKey) {
    throw new Error("RENDER_API_KEY is required to dispatch subagents to Render Workflows.");
  }
  if (!config.renderWorkflowSlug) {
    throw new Error(
      "RENDER_WORKFLOW_SLUG is required: set it to the slug of your Render Workflow service.",
    );
  }
  return new Render({ token: config.renderApiKey });
}

async function waitForTaskRun(render: Render, taskRunId: string, intervalMs = 1000): Promise<TaskRunDetails> {
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const run = (await render.workflows.getTaskRun(taskRunId)) as TaskRunDetails;
    if (run.status && TERMINAL_STATUSES.has(run.status)) return run;
    await sleep(intervalMs);
  }
}

/**
 * Dispatch one subagent to its Render Workflow task and return its output.
 * Mirrors the shape of `runSubagent` so the dispatch middleware can swap
 * between in-process and Workflow execution transparently.
 */
export async function dispatchSubagentToWorkflow(
  name: string,
  input: SubagentInput,
): Promise<SubagentOutput> {
  const render = getClient();
  const slug = `${config.renderWorkflowSlug}/${name}`;

  const started = await render.workflows.startTask(slug, [input]);
  const finished = await waitForTaskRun(render, started.taskRunId);

  const ok = finished.status === "succeeded" || finished.status === "completed";
  if (!ok) {
    throw new Error(finished.error ? String(finished.error) : `Workflow task "${slug}" failed`);
  }

  // The SDK wraps the task's return value in a results array (one entry per
  // invocation). Unwrap the single result to match runSubagent's return shape.
  const results = finished.results;
  const output = (Array.isArray(results) ? results[0] : results) as SubagentOutput | undefined;
  return { text: output?.text ?? "" };
}
