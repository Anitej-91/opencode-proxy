// Lean OpenAI-compatible proxy -> OpenRouter (BYOK).
// Runs as a single Bun process with NO external deps and NO native binaries,
// so it fits Render's free tier (512 MB, ARM64) and works headless.
//
// It is a faithful OpenAI-compatible facade: callers hit /v1/chat/completions
// and /v1/models with standard OpenAI payloads; we forward to OpenRouter's
// OpenAI-compatible API with the account key and pass the response straight
// back (including SSE streaming). Nothing is injected — the request body is
// sent as-is (only the model slug is normalized and auth is attached).

const PORT = Number(process.env.PORT || 10000);
const HOST = process.env.PROXY_HOST || "0.0.0.0";
const KEY = process.env.OPENROUTER_API_KEY || "";
const UPSTREAM = "https://openrouter.ai/api/v1";

// Default model when the request omits one. Accepts "openrouter/<slug>" or "<slug>".
const DEFAULT_MODEL = normalizeModel(
  process.env.OPENROUTER_MODEL || process.env.OPENCODE_MODEL || "deepseek/deepseek-chat",
);

function normalizeModel(m: string): string {
  if (!m) return m;
  // The harness-style id "openrouter/foo/bar" -> OpenRouter slug "foo/bar".
  return m.startsWith("openrouter/") ? m.slice("openrouter/".length) : m;
}

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function upstreamHeaders(): Record<string, string> {
  const h: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${KEY}`,
  };
  // OpenRouter attribution headers (optional, harmless).
  h["HTTP-Referer"] = "https://github.com/Anitej-91/opencode-proxy";
  h["X-Title"] = "opencode-proxy";
  return h;
}

async function handleChat(req: Request): Promise<Response> {
  if (!KEY) return json({ error: { message: "OPENROUTER_API_KEY not set on server" } }, 500);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: { message: "invalid JSON body" } }, 400);
  }
  if (!body.messages || !Array.isArray(body.messages)) {
    return json({ error: { message: "`messages` array is required" } }, 400);
  }
  body.model = normalizeModel(body.model || DEFAULT_MODEL);

  let up: Response;
  try {
    up = await fetch(`${UPSTREAM}/chat/completions`, {
      method: "POST",
      headers: upstreamHeaders(),
      body: JSON.stringify(body),
    });
  } catch (e) {
    return json({ error: { message: `upstream fetch failed: ${String(e)}` } }, 502);
  }

  if (body.stream) {
    // Pass OpenRouter's SSE stream through unchanged (it is OpenAI-compatible).
    return new Response(up.body, {
      status: up.status,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive",
      },
    });
  }

  const text = await up.text();
  return new Response(text, {
    status: up.status,
    headers: { "content-type": "application/json" },
  });
}

let modelsCache: { at: number; data: any } | null = null;
async function handleModels(): Promise<Response> {
  if (!KEY) return json({ error: { message: "OPENROUTER_API_KEY not set on server" } }, 500);
  if (modelsCache && Date.now() - modelsCache.at < 300_000) return json(modelsCache.data);
  try {
    const r = await fetch(`${UPSTREAM}/models`, { headers: { authorization: `Bearer ${KEY}` } });
    const data = await r.json();
    modelsCache = { at: Date.now(), data };
    return json(data);
  } catch (e) {
    return json({ error: { message: `models fetch failed: ${String(e)}` } }, 502);
  }
}

Bun.serve({
  hostname: HOST,
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const p = url.pathname;
    if (req.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(),
      });
    }
    if (p === "/health" || p === "/") return json({ ok: true, service: "lean-openai-proxy" });
    if (p === "/v1/models" && req.method === "GET") return withCors(await handleModels());
    if (p === "/v1/chat/completions" && req.method === "POST") return withCors(await handleChat(req));
    return json({ error: { message: `no route: ${req.method} ${p}` } }, 404);
  },
});

function corsHeaders(): Record<string, string> {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization,content-type",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  };
}
function withCors(r: Response): Response {
  const h = new Headers(r.headers);
  for (const [k, v] of Object.entries(corsHeaders())) h.set(k, v);
  return new Response(r.body, { status: r.status, headers: h });
}

console.log(`[lean-proxy] listening on ${HOST}:${PORT} -> ${UPSTREAM}`);
