# AI Agent

Daibaseの右パネルからCodexを実行するバンドルプラグインです。MUI製のCustom ViewとPython runtimeを同じmanifestで提供します。

- `manifest.json`: `panelView`、Python runtime、permissionを宣言します。
- `ui/`: sandbox iframeで動くReact/MUI UIです。
- `agent.py`: Codex app-serverと通信するPython runtimeです。

UIとPythonはPlugin Hostのversioned message protocolだけで通信し、コンテンツ操作はDaibase MCP serverを経由します。UIの単一HTMLは`pnpm build:ai-agent-ui`で`ui/dist/index.html`へ生成します。

Codexが公開するreasoning summaryは、会話内へ常時表示してストリーミングします。内部の生の推論に相当する`item/reasoning/textDelta`はPlugin Hostへ渡さず、表示・保存しません。

Codex app-serverがMCPツールの進捗メッセージを通知した場合は、その文を会話内のアクティビティへ表示します。ツールごとの説明はプラグイン側にハードコードせず、進捗通知がない場合だけ`server: tool`をフォールバック表示します。
