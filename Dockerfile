# OpenCode harness + OpenAI-compatible proxy, single container (Render).
# Serves the free `opencode` tier via an un-logged-in serve (anonymous
# apiKey:"public"). Base = Bun (Debian/glibc). The native `opencode` binary
# comes from a platform-specific optionalDependency; because bun.lock was
# authored on Windows x64, we provision the CURRENT-arch binary explicitly
# (Render free = ARM64 Graviton) and verify it runs.
FROM oven/bun:1.2

WORKDIR /app

# Keep the harness clean of ambient config; free tier needs no key.
ENV HOME=/app \
    XDG_DATA_HOME=/app/.local/share \
    XDG_CONFIG_HOME=/app/.config

COPY package.json bun.lock ./
RUN set -eux; \
    bun install; \
    if [ ! -x node_modules/@opencode/cli/bin/opencode ]; then \
      ARCH="$(uname -m)"; \
      case "$ARCH" in aarch64|arm64) PKG="@opencode/cli-linux-arm64";; *) PKG="@opencode/cli-linux-x64";; esac; \
      bun add --no-save "${PKG}@2.6.7"; \
      SRC="$(ls node_modules/${PKG}/bin/opencode | head -1)"; \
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
