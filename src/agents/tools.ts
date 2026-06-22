/**
 * Example tools.
 *
 * These exist only to make the example domain runnable end to end. They are the
 * first thing you should replace when you fork this repo: swap in your real
 * tools (search APIs, internal services, databases) and the rest of the scaffold
 * — checkpointing, Workflow dispatch, human-in-the-loop — keeps working.
 */
import { tool } from "langchain";
import { z } from "zod";

/**
 * A stand-in "web search" tool. With no external API wired up it returns a
 * deterministic placeholder so the example runs offline. Replace the body with
 * a real search integration (Tavily, Exa, your own index, etc.).
 */
export const webSearch = tool(
  async ({ query }: { query: string }) => {
    return [
      `Search results for "${query}" (placeholder).`,
      "Replace src/agents/tools.ts:webSearch with a real search integration.",
      "Until then, rely on the model's own knowledge to draft findings.",
    ].join("\n");
  },
  {
    name: "web_search",
    description: "Search the web for information about a topic. Returns short text snippets.",
    schema: z.object({
      query: z.string().describe("The search query"),
    }),
  },
);

/**
 * A *sensitive* action used to demonstrate human-in-the-loop (R3). The
 * orchestrator must call this to finish, and it is gated behind an interrupt so
 * a human approves the final report before it is "published".
 */
export const publishReport = tool(
  async ({ title }: { title: string; body: string }) => {
    return `Published report "${title}".`;
  },
  {
    name: "publish_report",
    description:
      "Publish the final report. This is a sensitive action and requires human approval before it runs.",
    schema: z.object({
      title: z.string().describe("The report title"),
      body: z.string().describe("The full report body in markdown"),
    }),
  },
);
