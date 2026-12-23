# OpenCode harness + OpenAI-compatible proxy, single container (for Render free/paid).
# Base = Bun (Debian/glibc). @opencode/cli postinstall fetches the Linux native binary.
FROM oven/bun:1.2

WORKDIR /app

# Keep the harness clean of ambient config; providers come from env keys (BYOK).
ENV HOME=/app \
    XDG_DATA_HOME=/app/.local/share \
    XDG_CONFIG_HOME=/app/.config

# Install dependencies. The native `opencode` binary comes from a platform-specific
# optionalDependency (@opencode/cli-linux-x64) copied into bin/opencode by postinstall.
# Because bun.lock was authored on Windows, `bun install` on the Linux builder may not
# materialize the Linux binary — so provision it explicitly and verify it runs.
COPY package.json bun.lock ./
RUN set -eux; \
    bun install; \
    if [ ! -x node_modules/@opencode/cli/bin/opencode ]; then \
      bun add --no-save @opencode/cli-linux-x64@2.6.7 || bun add --no-save @opencode/cli-linux-x64-baseline@2.6.7; \
      SRC="$(ls node_modules/@opencode/cli-linux-x64*/bin/opencode 2>/dev/null | head -1)"; \
      test -n "$SRC"; \
      mkdir -p node_modules/@opencode/cli/bin; \
      cp "$SRC" node_modules/@opencode/cli/bin/opencode; \
      chmod +x node_modules/@opencode/cli/bin/opencode; \
    fi; \
    node_modules/@opencode/cli/bin/opencode --version

# App source + serve-side scrub plugin.
COPY src ./src
COPY .opencode ./.opencode
COPY docker-entrypoint.sh ./docker-entrypoint.sh
RUN chmod +x ./docker-entrypoint.sh && mkdir -p /app/.proxy-inbox

# Render provides PORT; the proxy binds 0.0.0.0:$PORT. serve stays on 127.0.0.1:4100.
EXPOSE 10000
ENTRYPOINT ["/app/docker-entrypoint.sh"]
