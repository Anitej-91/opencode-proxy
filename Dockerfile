# Lean OpenAI-compatible proxy -> OpenRouter (BYOK). Single Bun process, no
# native binaries / no npm deps, so it fits Render free tier (512 MB, ARM64)
# and runs headless. The opencode harness variant lives in src/server.ts for
# local use; this image ships src/lean-server.ts.
FROM oven/bun:1.2

WORKDIR /app

COPY package.json ./
COPY src ./src

# Render injects PORT; bind it. serve/proxy internals are gone (no harness).
ENV PORT=10000
EXPOSE 10000

CMD ["bun", "run", "src/lean-server.ts"]
