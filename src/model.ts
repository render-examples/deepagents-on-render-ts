/**
 * Model resolution.
 *
 * Deep Agents accepts either a model *string* (e.g. "anthropic:claude-sonnet-4-5")
 * or an initialized LangChain chat model. We resolve a single shared default from
 * the `MODEL` env var so every agent (orchestrator + subagents) uses the same model
 * unless a subagent overrides it. Swap the value in `.env` to change models without
 * touching code.
 */

const DEFAULT_MODEL = "anthropic:claude-sonnet-4-5";

export function defaultModel(): string {
  return process.env.MODEL?.trim() || DEFAULT_MODEL;
}

/**
 * Fail fast with a friendly message if no provider key is configured. The model
 * string's provider prefix (anthropic:/openai:) decides which key is required.
 */
export function assertModelCredentials(): void {
  const model = defaultModel();
  const provider = model.includes(":") ? model.split(":")[0] : "anthropic";

  const required: Record<string, string> = {
    anthropic: "ANTHROPIC_API_KEY",
    openai: "OPENAI_API_KEY",
  };

  const key = required[provider];
  if (key && !process.env[key]) {
    throw new Error(
      `Model "${model}" requires ${key} to be set. Add it to your environment (see .env.example).`,
    );
  }
}
