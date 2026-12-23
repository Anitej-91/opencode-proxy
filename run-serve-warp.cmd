@echo off
REM Launch the LOCAL OpenCode 2.6.7 serve with egress forced through the local
REM Cloudflare WARP proxy (127.0.0.1:40000). Used only for the WARP egress test.
set OPENCODE_PROVIDER_NAME=
set OPENCODE_PROVIDER_BASE_URL=
set OPENCODE_MODEL=
set OPENCODE_CLIENT=
set OPENCODE_DB=
set OPENCODE_PURE=
set OPENCODE_DISABLE_DEFAULT_PLUGINS=
set OPENCODE_DISABLE_PROJECT_CONFIG=
set OPENCODE_DISABLE_AUTOUPDATE=
set OPENCODE_DISABLE_SHARE=
set OPENCODE_DISABLE_EMBEDDED_WEB_UI=
set OPENCODE_DISABLE_TERMINAL_TITLE=
set OPENCODE_DISABLE_CLAUDE_CODE_PROMPT=
set OPENCODE_LOG_DIR=
set OPENCODE_LOG_FILE=
set OPENCODE_PRINT_LOGS=
set OPENCODE_PID=
set OPENCODE_TEST_HOME=
set HTTPS_PROXY=http://127.0.0.1:40000
set HTTP_PROXY=http://127.0.0.1:40000
set ALL_PROXY=http://127.0.0.1:40000
cd /d D:\Opencode_Proxy
"D:\Opencode_Proxy\node_modules\@opencode\cli\bin\opencode.exe" serve --hostname 127.0.0.1 --port %1 > D:\Opencode_Proxy\serve.out 2>&1
