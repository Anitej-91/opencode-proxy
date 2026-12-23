# OpenCode harness + OpenAI-compatible proxy, single container (for Render free/paid).
# Base = Bun (Debian/glibc). @opencode/cli postinstall fetches the Linux native binary.
FROM oven/bun:1.2

WORKDIR /app

# Keep the harness clean of ambient config; providers come from env keys (BYOK).
ENV HOME=/app \
    XDG_DATA_HOME=/app/.local/share \
    XDG_CONFIG_HOME=/app/.config

# Install dependencies first (cached layer). trustedDependencies runs the
# @opencode/cli postinstall that downloads the platform-native `opencode` binary.
COPY package.json bun.lock ./
RUN bun install --trust

# App source + serve-side scrub plugin.
COPY src ./src
COPY .opencode ./.opencode
COPY docker-entrypoint.sh ./docker-entrypoint.sh
RUN chmod +x ./docker-entrypoint.sh && mkdir -p /app/.proxy-inbox

# Render provides PORT; the proxy binds 0.0.0.0:$PORT. serve stays on 127.0.0.1:4100.
EXPOSE 10000
ENTRYPOINT ["/app/docker-entrypoint.sh"]
