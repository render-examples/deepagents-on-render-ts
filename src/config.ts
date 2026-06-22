/**
 * Central runtime configuration, read once from the environment.
 *
 * Everything that varies between "local laptop" and "deployed on Render" is
 * resolved here so the rest of the codebase can stay environment-agnostic.
 */

/**
 * Dispatch mode for subagents:
 *   - "in-process": run subagents in the web service process (fast local loop)
 *   - "render":     dispatch each subagent to its own Render Workflow task run
 *
 * Local dev defaults to in-process. Production (NODE_ENV=production) defaults to
 * render, but you can force in-process anywhere with RENDER_USE_LOCAL_DEV=true.
 */
export type DispatchMode = "in-process" | "render";

export interface Config {
  port: number;
  isProduction: boolean;
  dispatchMode: DispatchMode;

  /** Postgres connection string for the LangGraph checkpointer. */
  databaseUrl: string | undefined;
  /** Max connections in the pg pool. Size this to your Render Postgres plan. */
  databasePoolMax: number;

  /** Render API key, required to dispatch Workflow task runs in production. */
  renderApiKey: string | undefined;
  /** Slug of the Render Workflow service that hosts the subagent tasks. */
  renderWorkflowSlug: string | undefined;
}

function envFlag(name: string): boolean {
  return (process.env[name] ?? "").trim().toLowerCase() === "true";
}

export function loadConfig(): Config {
  const isProduction = process.env.NODE_ENV === "production";
  const forceLocal = envFlag("RENDER_USE_LOCAL_DEV");
  const dispatchMode: DispatchMode = forceLocal ? "in-process" : isProduction ? "render" : "in-process";

  return {
    port: Number(process.env.PORT ?? 3000),
    isProduction,
    dispatchMode,
    databaseUrl: process.env.DATABASE_URL?.trim() || undefined,
    databasePoolMax: Number(process.env.DATABASE_POOL_MAX ?? 8),
    renderApiKey: process.env.RENDER_API_KEY?.trim() || undefined,
    renderWorkflowSlug: process.env.RENDER_WORKFLOW_SLUG?.trim() || undefined,
  };
}

export const config = loadConfig();
