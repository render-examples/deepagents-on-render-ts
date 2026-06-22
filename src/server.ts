/**
 * Web service — the gateway that runs orchestrators and exposes the
 * human-in-the-loop endpoints.
 *
 * Endpoints:
 *   POST /run/:agent              start a run (body: { input, threadId? })
 *   POST /resume/:threadId        resume a paused run (body: { agent?, decisions })
 *   GET  /threads/:threadId/state inspect persisted state for a thread
 *   GET  /healthz                 liveness
 *
 * The orchestrator runs in *this* process and holds its durable state in
 * Postgres via the checkpointer. Subagents fan out to Render Workflows (see
 * src/workflows/). Because state lives in Postgres keyed by `threadId`, a run
 * can be interrupted, the process can restart, and `/resume` will pick up from
 * the saved checkpoint (R3).
 */
import { randomUUID } from "node:crypto";
import { argv } from "node:process";
import { pathToFileURL } from "node:url";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { Command } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { AIMessage } from "@langchain/core/messages";
import { config } from "./config.js";
import { assertModelCredentials } from "./model.js";
import { getCheckpointer } from "./checkpointer.js";
import { orchestrators, isOrchestratorName, type OrchestratorName } from "./agents/index.js";

type CompiledAgent = Awaited<ReturnType<(typeof orchestrators)[OrchestratorName]>>;

const agentCache = new Map<string, CompiledAgent>();

async function getAgent(name: OrchestratorName, checkpointer: BaseCheckpointSaver): Promise<CompiledAgent> {
  let agent = agentCache.get(name);
  if (!agent) {
    agent = (await orchestrators[name](checkpointer)) as CompiledAgent;
    agentCache.set(name, agent);
  }
  return agent;
}

function extractText(message: unknown): string {
  if (!(message instanceof AIMessage)) return "";
  const { content } = message;
  if (typeof content === "string") return content;
  return content
    .map((block) => (typeof block === "string" ? block : "text" in block ? block.text : ""))
    .join("");
}

/** Pull any pending human-in-the-loop interrupts out of a graph snapshot. */
async function readInterrupts(
  agent: CompiledAgent,
  threadConfig: { configurable: { thread_id: string } },
): Promise<unknown[]> {
  const snapshot = await (agent as { getState: (c: unknown) => Promise<{ tasks?: Array<{ interrupts?: unknown[] }> }> }).getState(
    threadConfig,
  );
  return (snapshot.tasks ?? []).flatMap((t) => t.interrupts ?? []);
}

function summarize(result: { messages?: unknown[] }, threadId: string, agent: string, interrupts: unknown[]) {
  const messages = result.messages ?? [];
  const finalText = extractText(messages[messages.length - 1]);
  if (interrupts.length > 0) {
    return {
      agent,
      threadId,
      status: "interrupted" as const,
      interrupts,
      hint: `Approve, edit, or reject, then POST /resume/${threadId}.`,
    };
  }
  return {
    agent,
    threadId,
    status: "completed" as const,
    result: finalText,
    messageCount: messages.length,
  };
}

export async function createApp(): Promise<Hono> {
  const checkpointer = await getCheckpointer();
  const app = new Hono();

  app.onError((err, c) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[server] request failed:", message);
    return c.json({ error: message }, 500);
  });

  app.get("/healthz", (c) => c.json({ ok: true }));

  app.get("/", (c) =>
    c.json({
      service: "deepagents-on-render-ts",
      dispatchMode: config.dispatchMode,
      agents: Object.keys(orchestrators),
      endpoints: {
        run: "POST /run/:agent  { input, threadId? }",
        resume: "POST /resume/:threadId  { agent?, decisions }",
        state: "GET /threads/:threadId/state",
      },
    }),
  );

  // Start a run. Returns either a completed result or a list of interrupts to
  // approve. The threadId is the durable handle for everything that follows.
  app.post("/run/:agent", async (c) => {
    const name = c.req.param("agent");
    if (!isOrchestratorName(name)) {
      return c.json({ error: `unknown agent "${name}". Available: ${Object.keys(orchestrators).join(", ")}` }, 404);
    }

    const body = (await c.req.json().catch(() => ({}))) as { input?: string; threadId?: string };
    if (!body.input) return c.json({ error: "input is required" }, 400);

    const threadId = body.threadId ?? randomUUID();
    const threadConfig = { configurable: { thread_id: threadId } };

    const agent = await getAgent(name, checkpointer);
    const result = (await agent.invoke({ messages: [{ role: "user", content: body.input }] }, {
      ...threadConfig,
      recursionLimit: 100,
    })) as { messages?: unknown[] };

    const interrupts = await readInterrupts(agent, threadConfig);
    return c.json(summarize(result, threadId, name, interrupts));
  });

  // Resume a paused run with the human's decisions. `decisions` is passed
  // straight through to the HITL middleware; default to a single approval.
  app.post("/resume/:threadId", async (c) => {
    const threadId = c.req.param("threadId");
    const body = (await c.req.json().catch(() => ({}))) as {
      agent?: string;
      decisions?: unknown;
    };

    const name = body.agent ?? "research";
    if (!isOrchestratorName(name)) {
      return c.json({ error: `unknown agent "${name}"` }, 404);
    }

    const threadConfig = { configurable: { thread_id: threadId } };
    const agent = await getAgent(name, checkpointer);

    const decisions = body.decisions ?? [{ type: "approve" }];
    const result = (await agent.invoke(new Command({ resume: { decisions } }), {
      ...threadConfig,
      recursionLimit: 100,
    })) as { messages?: unknown[] };

    const interrupts = await readInterrupts(agent, threadConfig);
    return c.json(summarize(result, threadId, name, interrupts));
  });

  // Inspect the persisted state for a thread (proves durability across restarts).
  app.get("/threads/:threadId/state", async (c) => {
    const threadId = c.req.param("threadId");
    const agent = await getAgent("research", checkpointer);
    const snapshot = await (agent as { getState: (cfg: unknown) => Promise<unknown> }).getState({
      configurable: { thread_id: threadId },
    });
    const s = snapshot as { next?: unknown; tasks?: Array<{ interrupts?: unknown[] }> };
    const interrupts = (s.tasks ?? []).flatMap((t) => t.interrupts ?? []);
    return c.json({
      threadId,
      next: s.next ?? [],
      pendingInterrupts: interrupts,
      status: interrupts.length > 0 ? "interrupted" : (s.next as unknown[])?.length ? "running" : "idle",
    });
  });

  console.info(`[server] ready — dispatch mode: ${config.dispatchMode}`);
  return app;
}

// Run as a server only when invoked directly (not when imported).
if (import.meta.url === pathToFileURL(argv[1] ?? "").href) {
  assertModelCredentials();
  const app = await createApp();
  serve({ fetch: app.fetch, port: config.port }, (info) => {
    console.info(`[server] listening on http://localhost:${info.port}`);
  });
}
