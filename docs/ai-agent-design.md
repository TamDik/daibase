# AI エージェント設計

## 目的

Daibase の右側に会話型エージェント UI を提供し、Codex が Daibase MCP server を使ってコンテンツを参照・編集できるようにします。同時に、右パネルと外部プロセス実行を AI 固有実装から分離し、将来 Python プラグインとして切り出せる境界を維持します。

## 現在の構成

```text
HomePage
  -> RightPanel                    汎用の右パネル、開閉と幅変更
      -> PluginPanelHost           manifestに基づくiframe/runtime host
          -> ui/dist/index.html    MUI製の会話UI
          -> extension_runtime     検証済みPython entryの起動とevent中継
              -> agent.py          Codex app-server clientとevent正規化
                  -> Codex app-server
                      -> http://127.0.0.1:17620/mcp
```

責務:

- `src/components/RightPanel.tsx`: パネルのレイアウトだけを担当します。AI、Codex、plugin manifest を知りません。
- `src/components/PluginPanelHost.tsx`: `panelView`のsandbox iframe、runtime、表示contextを中継します。Codexのevent schemaを知りません。
- `src-tauri/src/extension_runtime.rs`: manifest検証後に解決された`.py` entryを起動し、標準入出力のJSON LinesをTauri eventへ中継します。
- `plugins/ai-agent/ui/`: MUI製の会話UIです。`window.daibase`以外のDaibase内部APIを使いません。
- `plugins/ai-agent/agent.py`: Codex CLI の起動、thread 継続、Codex event の正規化、MCP 利用を要求する system context を担当します。

## ランタイム protocol

ホストから Python へは 1 行 1 JSON で送信します。

```json
{
  "type": "prompt",
  "prompt": "Main を要約して",
  "workspace": "/path/to/namespace",
  "mcpUrl": "http://127.0.0.1:17620/mcp",
  "context": {
    "namespaceName": "Work",
    "location": "Work:Main.md"
  }
}
```

Python からホストへ返す主な message は次の通りです。

- `ready`: ランタイム初期化完了。
- `account`: Codex app-server が返す認証種別と表示用アカウント情報。認証 token は含めません。
- `account_login_started`: ChatGPT OAuth の login ID とブラウザで開く認証 URL。
- `status`: `running` または `idle`。
- `session`: model、provider、reasoning effort、service tier、thread ID、sandbox、approval policy、instruction source などのセッション設定。
- `thread_status`: thread の `notLoaded`、`idle`、`active`、`systemError` 状態。
- `token_usage`: thread の累積・直近 token 数と model context window。
- `rate_limits`: Codex の primary / secondary rate limit と、利用可能な場合の credit 残高。
- `assistant_delta`: `messageId` で識別する Markdown 回答の増分。
- `assistant_complete`: 同じ `messageId` の回答を確定する最終本文。
- `activity`: MCP tool call、command、file change などの作業状況と展開表示用の詳細。
- `activity_output_delta`: command などの実行出力の増分。
- `error`: 起動失敗、Codex の失敗、protocol error。

Tauri 側は payload を解釈せず、そのまま `extension-runtime:output` event に載せます。これにより別の Python 拡張でも同じプロセス境界を再利用できます。

## Codex と MCP

Python runtime の存続中は `codex app-server` を 1 プロセス起動し、`thread/start` で会話を作成した後、依頼ごとに `turn/start` を送ります。`item/agentMessage/delta` 通知をホスト用の `assistant_delta` に正規化するため、最終回答を待たずに UI へ Markdown 本文を逐次表示できます。Codex 固有の JSON-RPC は Python 内に閉じ、ホスト側の runtime protocol には露出させません。

パネル起動時はホストから `configure` message で workspace を渡し、Python が `account/read`、`account/rateLimits/read`、`model/list` を呼び出します。UI 上部には Codex の `/status` に相当する情報として、アカウント、既定または実際の model、reasoning effort、service tier、workspace、namespace、location、sandbox、approval policy、MCP endpoint、thread ID、instruction source、context 使用率、token 数、rate limit を表示します。ChatGPT 認証ではメールアドレスとプラン、API key などでは認証種別だけを `account` message として返します。access token、refresh token、API key はホストへ送信しません。アカウントや rate limit の取得が未対応または失敗した場合も、会話機能の開始は妨げません。

アカウント切り替えでは `account/logout` の後に `account/login/start` を呼び出し、返された OpenAI 管理ドメインの HTTPS OAuth URL を Tauri opener で OS の既定ブラウザに開きます。Python は `account/login/completed` 通知を待ち、成功後に `account/read` の結果を再送します。Daibase 自身は ChatGPT token を受け取らず、Codex app-server が認証情報の保存と更新を担当します。

OAuth のブラウザタブを閉じた場合に同じ認証セッションを再開できるよう、ログイン完了または失敗まで認証 URL を UI 状態に保持し、「再度開く」操作を表示します。

Codex には Daibase MCP endpoint を thread ごとの config として渡します。

非対話実行では MCP tool の承認 UI を表示できないため、Daibase MCP server に限って `default_tools_approval_mode = "approve"` を invocation ごとの config に設定します。他の shell や権限昇格は `approval_policy = "never"` のままです。現時点では Daibase MCP の読み取り・編集ツールを一括で承認するため、将来 plugin capability token と UI approval protocol を導入するときに、読み取りと変更操作を分離します。

コンテンツを namespace の実ファイルへ直接書き込ませないため、Codex sandbox は `read-only` とし、prompt でもページ・ファイル操作に Daibase MCP tool を必須とします。編集仕様、パス検証、履歴作成は既存 MCP tool と Rust ドメイン層が引き続き正です。

実行環境には `python3` とログイン済みの `codex` CLI が必要です。実行ファイル名は開発・配布環境向けに `DAIBASE_PYTHON` と `DAIBASE_CODEX` で上書きできます。

Vite だけを起動する `pnpm dev` では Tauri command、Python runtime、内蔵 MCP server が存在しないため AI エージェントは動作しません。開発時は `pnpm tauri dev` を使用します。

## セキュリティ境界

- フロントエンドから任意の executable は指定できません。
- runtime entry は `plugins/` 配下の相対 `.py` path に限定します。
- `..`、絶対 path、Windows separator、非 Python entry を拒否します。
- Python runtime は Tauri command を直接呼びません。コンテンツ操作は localhost の MCP endpoint を利用します。
- Codex に approval bypass や unrestricted sandbox は指定しません。

localhost MCP server は現状 origin 制限を持ちますが、将来外部プラグインを配布する前に、plugin ごとの capability token または session token を追加し、単に localhost へ接続できるプロセス全体へ編集権限を公開しないようにします。

## プラグイン境界

`plugins/ai-agent/manifest.json`は、`panelView`とPython runtimeを同じプラグインのcapabilityとして宣言します。Daibase本体はplugin ID、contribution ID、runtime IDだけを扱い、UI entryとPython entryはRust側でmanifestから解決します。

Plugin UIへ注入するAPI:

- `window.daibase.context.get/onChange`: namespace、location、workspace、MCP URLを参照する。
- `window.daibase.runtime.send/onMessage/onExit`: 対応するPython runtimeと通信する。
- `window.daibase.external.open`: `external-url-open` permissionを持つプラグインが外部URLを開く。

アプリ本体に残すものは`RightPanel`、panel registry、sandbox iframe host、検証済みPython process host、versioned protocolです。CodexのCLI引数、prompt、thread管理、会話表示はAI Agent plugin側にあります。

今後installable pluginとしてPython runtimeを許可する前に、pluginごとのMCP capability token、同時実行数、ログ保存上限、runtime dependency診断を追加します。

## 今後の機能

- 実行中ターンのキャンセルと再生成。
- 会話履歴の永続化と thread の明示的な新規作成。
- 現在ページ、選択テキスト、添付ファイルを context として渡す仕組み。
- approval が必要な操作を UI で確認する request/response protocol。
- 複数 panel contribution の切り替え、並び順、表示状態の保存。
- Codex CLI と Python の検出結果を設定画面で診断する機能。
