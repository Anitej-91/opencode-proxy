// Serve-side OpenCode V2 plugin (loaded by `opencode serve` from .opencode/plugins).
//
// Turns the harness into a bare pass-through for sessions this proxy manages:
//   - `context` / `generate` hooks: replace the outgoing request with EXACTLY the
//     caller's system + messages, drop OpenCode's own instructions and all tools.
//   - `http.request` hook: append the REAL wire payload to wire.log so cleanliness
//     is proven, not assumed (secrets redacted).
//
// The proxy runs in a separate process, so per-request payloads are handed over via
// a shared inbox file keyed by session id (cross-process, no IPC needed).

import { Plugin } from "@opencode/plugin";
import { readFileSync, appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const INBOX = process.env.PROXY_INBOX || join("D:", "Opencode_Proxy", ".proxy-inbox");
const WIRE = process.env.PROXY_WIRE_LOG || join("D:", "Opencode_Proxy", "wire.log");

function readInjection(sessionID: string): any | null {
  try {
    const p = join(INBOX, `${sessionID}.json`);
    if (!existsSync(p)) return null;
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

function redact(name: string, value: string): string {
  if (/authorization|cookie|api-key|apikey|token/i.test(name)) {
    return value.length > 12 ? value.slice(0, 6) + "…" + value.slice(-4) : "***";
  }
  return value;
}

export default Plugin.define({
  id: "proxy.scrub",
  async setup(ctx: any) {
    if (!existsSync(INBOX)) mkdirSync(INBOX, { recursive: true });

    const scrub = async (event: any) => {
      const inj = readInjection(event.sessionID);
      if (!inj) return; // not ours -> leave OpenCode behavior intact
      event.system = Array.isArray(inj.system) ? inj.system : [];
      event.messages = Array.isArray(inj.messages) ? inj.messages : [];
      event.tools = {};
      event.options = { ...(event.options || {}), ...(inj.options || {}) };
    };

    await ctx.session.hook("context", scrub);
    await ctx.session.hook("generate", scrub);

    await ctx.session.hook("http.request", async (event: any) => {
      try {
        const req: Request = event.request;
        let body = "";
        try {
          body = await req.clone().text();
        } catch {
          body = "<unreadable stream body>";
        }
        const headers: Record<string, string> = {};
        req.headers.forEach((v: string, k: string) => (headers[k] = redact(k, v)));
        appendFileSync(
          WIRE,
          `\n===== ${new Date().toISOString()}  session=${event.sessionID}  kind=${event.kind} =====\n` +
            `${req.method} ${req.url}\n` +
            Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join("\n") +
            `\n--- body ---\n${body}\n`,
        );
      } catch {
        /* logging must never break the request */
      }
    });
  },
});
