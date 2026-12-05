import { readJsonBody } from "../http";
import { isPrivateTeam } from "../deployment";

export type ModelSource = "claude" | "local";
type Provider = { source: "claude"; apiKey: string; model: string }
  | { source: "local"; endpoint: URL; model: string; token?: string };

/** A local configuration takes precedence, even if incomplete. Never fall back to a cloud model. */
export function configuredAiProvider(): Provider | null {
  const localUrl = process.env.VIZU_LOCAL_AI_URL?.trim();
  const localModel = process.env.VIZU_LOCAL_AI_MODEL?.trim();
  if (localUrl || localModel) {
    if (!localUrl || !localModel) return null;
    try {
      const endpoint = new URL(localUrl);
      if (!["https:", "http:"].includes(endpoint.protocol) || endpoint.username ||
          endpoint.password || endpoint.search || endpoint.hash) return null;
      return { source: "local", endpoint, model: localModel, token: process.env.VIZU_LOCAL_AI_TOKEN };
    } catch { return null; }
  }
  if (isPrivateTeam()) return null;
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  return apiKey ? { source: "claude", apiKey, model: process.env.ANTHROPIC_MODEL || "claude-sonnet-5" } : null;
}

interface Prompt {
  content: string;
  system?: string;
  maxTokens: number;
  singleAttempt?: boolean;
}

export async function requestCompletion(provider: Provider, prompt: Prompt, signal: AbortSignal) {
  if (provider.source === "local") {
    const messages = [];
    if (prompt.system) messages.push({ role: "system", content: prompt.system });
    messages.push({ role: "user", content: prompt.content });
    const response = await fetch(provider.endpoint, {
      method: "POST", signal, cache: "no-store", redirect: "error",
      headers: { "Content-Type": "application/json", ...(provider.token ? { Authorization: `Bearer ${provider.token}` } : {}) },
      body: JSON.stringify({ model: provider.model, messages, max_tokens: prompt.maxTokens, stream: false }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const data = await readJsonBody<{ choices?: { message?: { content?: unknown }; finish_reason?: string }[] }>(response, 128 * 1024, signal);
    const choice = data?.choices?.[0];
    return choice?.finish_reason === "stop" && typeof choice.message?.content === "string" ? choice.message.content : null;
  }

  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic({ apiKey: provider.apiKey, ...(prompt.singleAttempt ? { maxRetries: 0 } : {}) });
  const message = await client.messages.create({
    model: provider.model,
    max_tokens: prompt.maxTokens,
    ...(prompt.system ? { system: prompt.system } : {}),
    messages: [{ role: "user", content: prompt.content }],
  }, { signal });
  if (prompt.singleAttempt && message.stop_reason !== "end_turn") return null;
  const block = message.content.find(b => b.type === "text");
  return block?.type === "text" ? block.text : null;
}
