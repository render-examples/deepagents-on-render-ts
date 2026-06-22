# Deep Agents on Render (TypeScript)

A production-ready scaffold for deploying [LangChain Deep Agents](https://docs.langchain.com/oss/javascript/deepagents/overview) on [Render](https://render.com), with the three things you need to run agents for real:

- **Durable state** — Postgres-backed LangGraph checkpointing, so agent state survives restarts and works across replicas.
- **Distributed execution** — each subagent runs as its own [Render Workflow](https://render.com/docs/workflows) task, with isolated compute, retries, and timeouts.
- **Human-in-the-loop** — sensitive actions pause the run for approval, with the interrupted state held in Postgres so you can resume later (even after a deploy).

The example domain — a research orchestrator that delegates to a `researcher` and an `editor` subagent — exists only to prove the scaffold works. **You are meant to replace it with your own agents.** See [Add your own agent](#add-your-own-agent).

---

## Architecture

```
                 ┌──────────────────────────────────────────────┐
   POST /run ───▶│  Web service (src/server.ts)                 │
                 │  • Orchestrator Deep Agent (the planner)     │
                 │  • Postgres checkpointer (durable state)     │
                 │  • Human-in-the-loop interrupt + resume      │
                 └───────────────┬──────────────────────────────┘
                                 │ task() tool intercepted by
                                 │ WorkflowDispatchMiddleware
                                 ▼
                 ┌──────────────────────────────────────────────┐
                 │  Workflow service (src/workflow.ts)          │
                 │  • one Render task per subagent              │
                 │  • researcher        (isolated instance)     │
                 │  • editor            (isolated instance)     │
                 └──────────────────────────────────────────────┘
```

Two Render services participate:

| Process | Source | Role |
|---|---|---|
| **Web service** | `src/server.ts` | Runs the orchestrator, owns the durable checkpoint/interrupt state, exposes the HTTP API. |
| **Workflow service** | `src/workflow.ts` | Registers one Render task per subagent. Each subagent runs on its own instance with retries + timeout. |

The orchestrator's built-in `task` tool (how Deep Agents delegate to subagents) is intercepted by [`WorkflowDispatchMiddleware`](src/workflows/dispatch-middleware.ts). In production it dispatches the subagent to its Render Workflow task; locally it runs the subagent in-process so you get a fast dev loop.

---

## Project layout

```
src/
  server.ts                     web service: /run, /resume, /threads, /healthz
  workflow.ts                   Render Workflow service: registers a task per subagent
  config.ts                     env-driven runtime config (dispatch mode, pool size, ...)
  model.ts                      model resolution from the MODEL env var
  checkpointer.ts               Postgres checkpointer + pg pool (sized to your plan)
  agents/
    index.ts                    registry of top-level orchestrators (/run/:agent)
    orchestrator.ts             the Deep Agent: subagents + HITL + checkpointer + middleware
    subagents.ts                ← THE customization surface: define your subagents here
    run-subagent.ts             how a subagent actually runs (shared by local + Workflow)
    tools.ts                    example tools (replace these)
  workflows/
    dispatch-middleware.ts      intercepts the `task` tool → Render Workflow dispatch
    render-client.ts            Render SDK wrapper: start a task run and await its result
```

---

## Run locally

Requires Node `>=22.12`.

```sh
git clone <your-fork-url>
cd deepagents-on-render-ts
npm install
cp .env.example .env
# edit .env: set ANTHROPIC_API_KEY (or OPENAI_API_KEY + MODEL=openai:gpt-5)
```

Then start the web service. With `RENDER_USE_LOCAL_DEV=true` (the default in `.env.example`), subagents run **in-process** — no Render account needed:

```sh
npm run dev          # http://localhost:3000
```

Trigger a run:

```sh
curl -s -X POST http://localhost:3000/run/research \
  -H 'content-type: application/json' \
  -d '{"input":"Research the history of espresso and write a short report."}'
```

The orchestrator delegates to the subagents, then tries to call `publish_report` — a sensitive action gated by human-in-the-loop. The response will have `status: "interrupted"` and a `threadId`. Approve it to finish:

```sh
curl -s -X POST http://localhost:3000/resume/<threadId> \
  -H 'content-type: application/json' \
  -d '{"decisions":[{"type":"approve"}]}'
```

> **Postgres locally (optional but recommended):** set `DATABASE_URL` in `.env` to any Postgres instance to get durable checkpointing. Without it, the app uses an in-memory saver and state is lost on restart.

### Full-fidelity local Workflows (optional)

To run each subagent as a real Render Workflow task locally (isolated instances, retries), use the Render CLI in a second terminal:

```sh
render workflows dev -- npm run dev:workflow
```

See the [Render Workflows docs](https://render.com/docs/workflows) for CLI setup.

---

## Deploy to Render

Target: **clone → deployed in under 30 minutes.**

1. **Push your fork** to GitHub.

2. **Create the Blueprint.** In the Render Dashboard, create a new Blueprint from your repo. [`render.yaml`](render.yaml) provisions:
   - the **web service** (`deepagents-web`)
   - a managed **Postgres** database (`deepagents-db`), auto-wired to `DATABASE_URL`

   During sync, set the secret env vars (marked `sync: false`): `ANTHROPIC_API_KEY` (or `OPENAI_API_KEY`) and `RENDER_API_KEY`.

3. **Create the Workflow service.** Workflows are not yet provisionable from `render.yaml`, so create one in the Dashboard:
   - New → **Workflow**, pointed at the same repo
   - Build command: `npm ci`
   - Start command: `npm run start:workflow`
   - Add the same model key env vars (`ANTHROPIC_API_KEY` / `OPENAI_API_KEY`, `MODEL`)
   - Note its **slug** (e.g. `deepagents-workflows`)

   See [Triggering Task Runs](https://render.com/docs/workflows-running) for details.

4. **Point the web service at the Workflow service.** On `deepagents-web`, set:
   - `RENDER_WORKFLOW_SLUG` = the Workflow service slug from step 3
   - `RENDER_API_KEY` = a [Render API key](https://render.com/docs/api#1-create-an-api-key)

   Redeploy the web service. In production (`NODE_ENV=production`), subagents now dispatch to Workflow task runs you can watch in the Dashboard.

5. **Verify.** `POST /run/research` on your web service URL and watch each subagent appear as a separate task run in the Workflow service's dashboard.

---

## Add your own agent

This is the point of the repo. The example is disposable.

1. **Define your subagents** in [`src/agents/subagents.ts`](src/agents/subagents.ts). Each entry is a `{ name, description, systemPrompt, tools? }`. The `name` becomes both the `subagent_type` the orchestrator delegates to *and* the Render Workflow task name — no infra changes needed.

2. **Swap the tools** in [`src/agents/tools.ts`](src/agents/tools.ts) for your real ones (search APIs, internal services, databases).

3. **Rewrite the orchestrator prompt** in [`src/agents/orchestrator.ts`](src/agents/orchestrator.ts) to describe your workflow, and adjust `interruptOn` to gate whichever tools are sensitive in your domain.

4. **(Optional) Add another orchestrator** by adding it to [`src/agents/index.ts`](src/agents/index.ts); it becomes reachable at `POST /run/<name>`.

You should not need to touch `checkpointer.ts`, `dispatch-middleware.ts`, `render-client.ts`, or `server.ts`.

---

## HTTP API

| Method & path | Description |
|---|---|
| `POST /run/:agent` | Start a run. Body: `{ "input": string, "threadId"?: string }`. Returns a completed result or `status: "interrupted"` with the interrupts to approve. |
| `POST /resume/:threadId` | Resume a paused run. Body: `{ "agent"?: string, "decisions"?: [...] }`. Decisions are passed to the HITL middleware (default: a single `approve`). |
| `GET /threads/:threadId/state` | Inspect the persisted state for a thread (proves durability). |
| `GET /healthz` | Liveness check. |
| `GET /` | Service info + available agents. |

### Proving durability (R3)

1. `POST /run/research` → returns `status: "interrupted"` with a `threadId`.
2. Restart the web service (or redeploy).
3. `GET /threads/<threadId>/state` → still shows `pendingInterrupts` (loaded from Postgres).
4. `POST /resume/<threadId>` → the run continues from the checkpoint.

---

## Environment variables

See [`.env.example`](.env.example) for the full, documented list. Summary:

| Variable | Required | Description |
|---|---|---|
| `MODEL` | no | Model id, `"<provider>:<model>"`. Default `anthropic:claude-sonnet-4-5`. |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | yes (one) | Provider key matching `MODEL`. |
| `DATABASE_URL` | prod | Postgres connection string for the checkpointer. Falls back to in-memory if unset. |
| `DATABASE_POOL_MAX` | no | Max pg pool connections. Size to your Postgres plan (default `8`). |
| `RENDER_USE_LOCAL_DEV` | no | `true` runs subagents in-process (local dev default). |
| `RENDER_API_KEY` | prod | Render API key for dispatching Workflow task runs. |
| `RENDER_WORKFLOW_SLUG` | prod | Slug of the Workflow service hosting the subagent tasks. |
| `PORT` | no | Web service port (default `3000`). |
| `NODE_ENV` | no | `production` switches the default dispatch mode to Render Workflows. |

---

## How the requirements map to the code

| # | Requirement | Where |
|---|---|---|
| R1 | Postgres checkpointing from `DATABASE_URL` | `src/checkpointer.ts` |
| R2 | Subagent dispatch via Render Workflows | `src/workflows/dispatch-middleware.ts`, `src/workflows/render-client.ts`, `src/workflow.ts` |
| R3 | Human-in-the-loop, interrupted state in Postgres | `interruptOn` in `src/agents/orchestrator.ts`; `/resume` in `src/server.ts` |
| R4 | Connection pooling sized to the plan | `DATABASE_POOL_MAX` → `pg.Pool` in `src/checkpointer.ts` |
| R5 | `render.yaml` provisions web + Postgres | `render.yaml` |
| R6 | 1 orchestrator + 2 subagents | `src/agents/orchestrator.ts`, `src/agents/subagents.ts` |
| R7 | Fork-and-customize | edit `src/agents/*`; infra untouched |
| R8 | Documented env vars | `.env.example` |
| R9 | README with local/deploy/customize | this file |

## License

MIT
