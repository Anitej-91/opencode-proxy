import { OpenCode } from "@opencode/client";
import { writeFileSync, rmSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  toOpenCode,
  toOptions,
  buildCompletion,
  makeChunk,
  splitPieces,
  completionId,
} from "./translate";

const PORT = Number(process.env.PROXY_PORT || 8787);
const HOST = process.env.PROXY_HOST || "127.0.0.1";
const DIR = process.env.PROXY_DIR || join("D:", "Opencode_Proxy");
const SERVER_URL = process.env.OPENCODE_SERVER_URL || "http://127.0.0.1:4100";
const SERVE_LOG = process.env.PROXY_SERVE_LOG || join(DIR, "serve.out");

function detectPassword(): string {
  if (process.env.OPENCODE_SERVER_PASSWORD) return process.env.OPENCODE_SERVER_PASSWORD;
  try {
    const txt = readFileSync(SERVE_LOG, "utf8");
    const m = /server password (\S+)/.exec(txt);
    if (m) return m[1];
  } catch {}
  return "";
}
const SERVER_PW = detectPassword();
const DEFAULT_MODEL = process.env.OPENCODE_MODEL || ""; // e.g. "opencode/deepseek-v4.1-flash-free"
const INBOX = process.env.PROXY_INBOX || join(DIR, ".proxy-inbox");

const client = OpenCode.make({
  baseUrl: SERVER_URL,
  headers: SERVER_PW
    ? { authorization: "Basic " + Buffer.from(`opencode:${SERVER_PW}`).toString("base64") }
    : undefined,
});

type ModelRef = { providerID: string; id: string };
let lookup = new Map<string, ModelRef>();
let chatModels: { id: string; name: string; created: number }[] = [];

function indexModels(models: any[]) {
  lookup = new Map();
  chatModels = [];
  for (const m of models) {
    if (m.enabled === false) continue;
    if (m.type && m.type !== "chat") continue;
    const ref: ModelRef = { providerID: m.providerID, id: m.id };
    for (const k of [`${m.providerID}/${m.id}`, `${m.providerID}/${m.modelID}`, m.id, m.modelID]) {
      if (k && !lookup.has(k)) lookup.set(k, ref);
    }
    chatModels.push({
      id: `${m.providerID}/${m.id}`,
      name: m.name || m.id,
      created: Math.floor((m.time?.released || Date.now()) / 1000),
    });
  }
}

function resolveModel(requested?: string): ModelRef | null {
  if (requested && lookup.has(requested)) return lookup.get(requested)!;
  if (requested && requested.includes("/")) {
    const [p, ...rest] = requested.split("/");
    const r = rest.join("/");
    for (const v of lookup.values()) if (v.providerID === p && v.id === r) return v;
  }
  if (DEFAULT_MODEL && lookup.has(DEFAULT_MODEL)) return lookup.get(DEFAULT_MODEL)!;
  return null;
}

// The opencode provider's catalog can finish loading AFTER our startup snapshot,
// so on a cache miss do a live refresh and retry before giving up.
async function resolveModelLive(requested?: string): Promise<ModelRef | null> {
  const hit = resolveModel(requested);
  if (hit) return hit;
  try { await refreshModels(); } catch {}
  return resolveModel(requested);
}

async function refreshModels() {
  const ml: any = await client.model.list({ location: { directory: DIR } });
  indexModels(ml?.data || []);
  console.log(`Harness reachable. ${chatModels.length} chat models.`);
  const byP: Record<string, number> = {};
  for (const m of chatModels) {
    const p = m.id.split("/")[0];
    byP[p] = (byP[p] || 0) + 1;
  }
  console.log("  by provider:", JSON.stringify(byP));
}

// The harness loads providers asynchronously after `opencode serve` prints its
// password; on a cold Render spin-up the proxy would otherwise index 0 models.
async function waitForModels(maxMs = 90000) {
  const t0 = Date.now();
  for (;;) {
    try { await refreshModels(); } catch { /* serve not ready yet */ }
    if (chatModels.length > 0) return;
    if (Date.now() - t0 > maxMs) { console.log("WARN: still 0 models after wait"); return; }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

async function main() {
  if (!existsSync(INBOX)) mkdirSync(INBOX, { recursive: true });
  await waitForModels();
  setInterval(() => { refreshModels().catch(() => {}); }, 30000).unref?.();

  const server = Bun.serve({
    hostname: HOST,
    port: PORT,
    async fetch(req) {
      const url = new URL(req.url);
      if (req.method === "GET" && (url.pathname === "/v1/models" || url.pathname === "/models")) {
        return Response.json({
          object: "list",
          data: chatModels.map((m) => ({ id: m.id, object: "model", created: m.created, owned_by: "opencode" })),
        });
      }
      if (req.method === "POST" && (url.pathname === "/v1/chat/completions" || url.pathname === "/chat/completions")) {
        return handleChat(req);
      }
      if (req.method === "GET" && url.pathname === "/health") return Response.json({ ok: true, models: chatModels.length });
      if (req.method === "GET" && url.pathname === "/debug/models") {
        const ml: any = await client.model.list({ location: { directory: DIR } });
        const all = ml?.data || [];
        const providers = [...new Set(all.map((m: any) => m.providerID))];
        const oc = all
          .filter((m: any) => m.providerID === "opencode" || m.providerID === "opencode-go")
          .map((m: any) => ({ id: m.id, enabled: m.enabled, type: m.type, cost: m.cost }));
        return Response.json({ total: all.length, providers, opencodeSample: oc.slice(0, 30), opencodeCount: oc.length });
      }
      return new Response("not found", { status: 404 });
    },
  });
  console.log(`OpenAI-compatible proxy on http://${server.hostname}:${server.port}/v1  ->  ${SERVER_URL}`);

  const shutdown = () => {
    console.log("\nStopping…");
    server.stop(true);
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function handleChat(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: { message: "invalid JSON body", type: "invalid_request_error" } }, { status: 400 });
  }

  const ref = await resolveModelLive(body.model);
  if (!ref) {
    return Response.json(
      { error: { message: `model "${body.model}" not found on opencode harness`, type: "invalid_request_error", code: "model_not_found" } },
      { status: 400 },
    );
  }

  const { system, messages, lastUserText } = toOpenCode(body.messages || []);
  const options = toOptions(body);
  const wantStream = body.stream === true;
  const includeUsage = body.stream_options?.include_usage === true;
  const id = completionId();
  const created = Math.floor(Date.now() / 1000);
  const modelLabel = body.model || `${ref.providerID}/${ref.id}`;

  let session: any;
  try {
    session = await client.session.create({ location: { directory: DIR }, model: { providerID: ref.providerID, id: ref.id } });
  } catch (e: any) {
    return Response.json({ error: { message: "session.create failed: " + (e?.message || e) } }, { status: 502 });
  }

  // hand the exact payload to the serve-side scrub plugin
  writeFileSync(join(INBOX, `${session.id}.json`), JSON.stringify({ system, messages, options }));

  try {
    const res: any = await client.session.generate({ sessionID: session.id, prompt: lastUserText || "" });
    const text: string = res?.text ?? "";
    const tokens = res?.tokens;

    if (!wantStream) {
      return Response.json(buildCompletion({ id, created, model: modelLabel, text, tokens }));
    }
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        const send = (o: any) => controller.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`));
        send(makeChunk({ id, created, model: modelLabel, delta: { role: "assistant", content: "" } }));
        for (const piece of splitPieces(text)) send(makeChunk({ id, created, model: modelLabel, delta: { content: piece } }));
        const pt = tokens?.input ?? 0, ct = tokens?.output ?? 0;
        send(makeChunk({ id, created, model: modelLabel, delta: {}, finish: "stop", usage: includeUsage ? { prompt_tokens: pt, completion_tokens: ct, total_tokens: pt + ct } : undefined }));
        controller.enqueue(enc.encode("data: [DONE]\n\n"));
        controller.close();
      },
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" } });
  } catch (e: any) {
    return Response.json({ error: { message: "generation failed: " + (e?.message || String(e)), type: "server_error" } }, { status: 502 });
  } finally {
    try { rmSync(join(INBOX, `${session.id}.json`)); } catch {}
    try { await client.session.remove({ sessionID: session.id }); } catch {}
  }
}

main().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});
