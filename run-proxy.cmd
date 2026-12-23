@echo off
set PROXY_PORT=8787
set PROXY_HOST=127.0.0.1
set PROXY_DIR=D:\Opencode_Proxy
set OPENCODE_SERVER_URL=http://127.0.0.1:4100
set PROXY_INBOX=D:\Opencode_Proxy\.proxy-inbox
set PROXY_WIRE_LOG=D:\Opencode_Proxy\wire.log
set OPENCODE_MODEL=opencode/deepseek-v4.1-flash-free
cd /d D:\Opencode_Proxy
bun run src/server.ts > D:\Opencode_Proxy\proxy.out 2>&1
