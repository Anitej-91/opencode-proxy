// OpenAI <-> OpenCode translation.

type ContentItem =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }
  | string;

function textOf(content: any): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (typeof p === "string" ? p : p?.type === "text" ? p.text ?? "" : ""))
      .join("");
  }
  return content == null ? "" : String(content);
}

/** OpenAI content -> OpenCode user content parts (text + best-effort image). */
function userParts(content: any): any[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) return [{ type: "text", text: textOf(content) }];
  const parts: any[] = [];
  for (const p of content) {
    if (typeof p === "string") {
      parts.push({ type: "text", text: p });
    } else if (p?.type === "text") {
      parts.push({ type: "text", text: p.text ?? "" });
    } else if (p?.type === "image_url") {
      const url: string = p.image_url?.url ?? "";
      const m = /^data:([^;]+);base64,(.*)$/.exec(url);
      if (m) parts.push({ type: "media", mime: m[1], data: m[2] });
      else if (url) parts.push({ type: "media", uri: url });
    }
  }
  return parts.length ? parts : [{ type: "text", text: "" }];
}

export type Translated = { system: any[]; messages: any[]; lastUserText: string };

/**
 * Convert an OpenAI `messages` array into an OpenCode system-parts array and a
 * message array with roles preserved. `system`/`developer` become the system
 * parts; user/assistant keep their roles; tool results are folded in as text.
 */
export function toOpenCode(messages: any[]): Translated {
  const system: any[] = [];
  const out: any[] = [];
  let lastUserText = "";

  for (const m of messages || []) {
    if (!m || typeof m.role !== "string") continue;
    if (m.role === "system" || m.role === "developer") {
      const t = textOf(m.content);
      if (t) system.push({ type: "text", text: t });
      continue;
    }
    if (m.role === "user") {
      const parts = userParts(m.content);
      out.push({ role: "user", content: parts });
      const t = textOf(m.content);
      if (t) lastUserText = t;
    } else if (m.role === "assistant") {
      const t = textOf(m.content);
      out.push({ role: "assistant", content: [{ type: "text", text: t }] });
    } else if (m.role === "tool") {
      const t = textOf(m.content);
      out.push({ role: "user", content: [{ type: "text", text: `[tool_result ${m.tool_call_id ?? ""}]\n${t}` }] });
    } else {
      // unknown role -> treat as user text so nothing is silently dropped
      out.push({ role: "user", content: [{ type: "text", text: textOf(m.content) }] });
    }
  }
  return { system, messages: out, lastUserText };
}

/** Map OpenAI sampling params onto OpenCode request options. */
export function toOptions(body: any): Record<string, any> {
  const o: Record<string, any> = {};
  if (typeof body.temperature === "number") o.temperature = body.temperature;
  const maxTok = body.max_completion_tokens ?? body.max_tokens;
  if (typeof maxTok === "number") o.maxTokens = maxTok;
  if (typeof body.top_p === "number") o.top_p = body.top_p;
  if (body.stop != null) o.stop = body.stop;
  if (typeof body.presence_penalty === "number") o.presencePenalty = body.presence_penalty;
  if (typeof body.frequency_penalty === "number") o.frequencyPenalty = body.frequency_penalty;
  if (body.reasoning_effort) o.reasoningEffort = body.reasoning_effort;
  return o;
}

// ---- OpenAI response shapes -------------------------------------------------

export function completionId(): string {
  return "chatcmpl-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function buildCompletion(args: {
  id: string;
  created: number;
  model: string;
  text: string;
  tokens: any;
  finish?: string;
}) {
  const pt = args.tokens?.input ?? 0;
  const ct = args.tokens?.output ?? 0;
  return {
    id: args.id,
    object: "chat.completion",
    created: args.created,
    model: args.model,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: args.text },
        finish_reason: args.finish ?? "stop",
      },
    ],
    usage: {
      prompt_tokens: pt,
      completion_tokens: ct,
      total_tokens: pt + ct,
    },
  };
}

export function makeChunk(args: {
  id: string;
  created: number;
  model: string;
  delta: any;
  finish?: string | null;
  usage?: any;
}) {
  const c: any = {
    id: args.id,
    object: "chat.completion.chunk",
    created: args.created,
    model: args.model,
    choices: [{ index: 0, delta: args.delta, finish_reason: args.finish ?? null }],
  };
  if (args.usage) c.usage = args.usage;
  return c;
}

/** Split text into a few pieces so streaming feels incremental. */
export function splitPieces(text: string, size = 240): string[] {
  if (!text) return [];
  const pieces: string[] = [];
  for (let i = 0; i < text.length; i += size) pieces.push(text.slice(i, i + size));
  return pieces;
}
