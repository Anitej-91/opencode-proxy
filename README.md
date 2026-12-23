# OpenCode → OpenAI-compatible proxy (context-stripped)

An OpenAI-compatible **`/v1/chat/completions` + `/v1/models`** façade that runs on top of
the **OpenCode harness** and sends **nothing but your messages** — no OpenCode system
prompt, no tools, no skills/references/project context, no history. The outgoing wire
body is a plain OpenAI chat-completions request, and the **actual payload is logged** so
the cleanliness is proven, not assumed.

```
your client  ──OpenAI──▶  proxy (Bun, :8787)  ──@opencode/client──▶  opencode serve (:4100, harness)
                              │  writes .proxy-inbox/<session>.json         │  loads .opencode/plugins/scrub.ts
                              │                                             │   - context/generate hook: injects EXACTLY your messages,
                              ▼                                             │     drops OpenCode system + all tools
                    OpenAI-shaped JSON / SSE                                │   - http.request hook: appends real wire body to wire.log
                                                                            ▼
                                                                  provider (opencode free / openrouter / …)
```

## Why this shape (findings baked into the design)

- The **installed CLI was 2.2.5**, which uses the **V1 plugin API** (`@opencode-ai/plugin`,
  `chat.params`/`chat.headers`) — it has **no `context`/`http.request` hooks**, so it cannot
  fully strip injected context. We install **`@opencode/cli` 2.6.7 locally** (matches the
  `@opencode/sdk`/`@opencode/plugin` 2.6.7 packages) which has the V2 hooks.
- The **embedded `@opencode/sdk` host loaded 0 providers** in this environment, so we drive a
  real **`opencode serve`** over **`@opencode/client`**. The serve is the actual harness (holds
  your OpenCode Console/Go auth + provider catalog).
- The harness `opencode` provider is itself **OpenAI-compatible** (`@opencode/ai/providers/openai-compatible`
  → `https://opencode.ai/inference/openai/v1`), so after scrubbing, the wire body is already OpenAI-shaped.
- Proxy and serve are separate processes, so per-request payloads are handed to the plugin via a
  **shared inbox file** keyed by session id (no cross-process memory).

## Files

| Path | Role |
|---|---|
| `.opencode/plugins/scrub.ts` | Serve-side V2 plugin: strips context, injects your messages, logs the wire. |
| `src/server.ts` | OpenAI-compatible HTTP proxy (`@opencode/client` → serve). |
| `src/translate.ts` | OpenAI `messages`/params ↔ OpenCode + response/SSE builders. |
| `run-serve-local.cmd` | Launches the local 2.6.7 `opencode serve` with a clean env. |
| `run-proxy.cmd` | Launches the proxy (`bun run src/server.ts`). |

## Run

Requires **bun** and the local `@opencode/cli` (already installed under `node_modules`).

```bat
:: 1) start the harness (port 4100) — prints a server password to serve.out
cmd /c D:\Opencode_Proxy\run-serve-local.cmd 4100

:: 2) start the proxy (port 8787) — auto-reads the password from serve.out
cmd /c D:\Opencode_Proxy\run-proxy.cmd
```

Both launcher scripts **clear the ambient `OPENCODE_*` env vars** first. On this machine those
were being injected by another harness (`OPENCODE_PROVIDER_BASE_URL`, `OPENCODE_CLIENT=acp`,
`OPENCODE_DB=…qwenwork.db`, `OPENCODE_DISABLE_PROJECT_CONFIG=true`, …) which otherwise blanks
the real OpenCode config/providers.

## Use

```bat
curl http://127.0.0.1:8787/v1/models

curl -X POST http://127.0.0.1:8787/v1/chat/completions ^
  -H "content-type: application/json" ^
  -d "{\"model\":\"opencode/deepseek-v4.1-flash-free\",\"messages\":[{\"role\":\"system\",\"content\":\"Reply in ALL CAPS.\"},{\"role\":\"user\",\"content\":\"Say hello.\"}],\"max_tokens\":40}"
```

Streaming: add `"stream": true` (and optionally `"stream_options":{"include_usage":true}`).

## Configuration (env)

| Var | Default | Meaning |
|---|---|---|
| `PROXY_PORT` / `PROXY_HOST` | `8787` / `127.0.0.1` | Proxy listen address. |
| `OPENCODE_SERVER_URL` | `http://127.0.0.1:4100` | The `opencode serve` to drive. |
| `OPENCODE_SERVER_PASSWORD` | auto from `serve.out` | Basic-auth password (`opencode:<pw>`). |
| `OPENCODE_MODEL` | `opencode/deepseek-v4.1-flash-free` | Default model when a request omits `model`. |
| `PROXY_DIR` | `D:\Opencode_Proxy` | Location directory for sessions (where the plugin is discovered). |
| `PROXY_INBOX` | `D:\Opencode_Proxy\.proxy-inbox` | Handoff dir (proxy → plugin). |
| `PROXY_WIRE_LOG` | `D:\Opencode_Proxy\wire.log` | Where the real outgoing payload is logged. |

## Verified on this machine

- `/v1/models` returns the harness catalog incl. free `opencode/*` models.
- Non-stream + stream completions return correct OpenAI shapes.
- **`wire.log` proves the strip**: outgoing body contains only your `messages` (system+user
  preserved), **no OpenCode system prompt, no `tools`**, to an OpenAI-compatible endpoint.
- Free `opencode` provider reaches the OpenCode gateway (this account currently returns
  *"Free usage limit reached"* — a quota state; see caveats).

## Caveats

- **Free-tier auth/quota.** The `opencode` free models require a valid **OpenCode Console/Go**
  login and are rate/usage-limited. Getting *"Reconnect OpenCode Console"* → sign in via
  `/connect`; *"Free usage limit reached"* → the account's free allowance is spent (OpenCode Go
  or wait for reset). This is account state, not the proxy.
- **Version match.** Plugin (V2 hooks) needs a **2.6.x** serve. A 2.2.5 serve won't load
  `.opencode/plugins/scrub.ts`'s `Plugin.define`/`context` hooks.
- **ToS.** Presenting harness-gated free models as a generic OpenAI endpoint may be subject to
  OpenCode's terms; the free-tier gating is intentional. Review before deploying.
- The wire body still carries standard OpenAI/provider-plumbing fields (`stream`,
  `stream_options`, `usage`, `prompt_cache_key`, `cache_control`) — these are OpenAI-compatible,
  not injected *context*. To remove them, rewrite `event.request` in the `http.request` hook.
