# AI Agent

Daibaseの右パネルからCodexを実行するバンドルプラグインです。MUI製のCustom ViewとPython runtimeを同じmanifestで提供します。

- `manifest.json`: `panelView`、Python runtime、permissionを宣言します。
- `ui/`: sandbox iframeで動くReact/MUI UIです。
- `agent.py`: Codex app-serverと通信するPython runtimeです。

UIとPythonはPlugin Hostのversioned message protocolだけで通信し、コンテンツ操作はDaibase MCP serverを経由します。UIの単一HTMLは`pnpm build:ai-agent-ui`で`ui/dist/index.html`へ生成します。
