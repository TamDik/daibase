import { SendRounded } from "@mui/icons-material";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import {
  sendExtensionRuntimeMessage,
  startExtensionRuntime,
  stopExtensionRuntime,
  type ExtensionRuntimeExitEvent,
  type ExtensionRuntimeOutputEvent,
} from "../api/tauriCommands";

const runtimeEntry = "ai-agent/agent.py";
const mcpUrl = "http://127.0.0.1:17620/mcp";

type AgentContext = {
  namespaceName: string | null;
  location: string | null;
};

type ConversationItem =
  | { id: number; kind: "user"; text: string }
  | { id: number; kind: "assistant"; messageId: string; text: string }
  | { id: number; kind: "activity"; activityId: string; label: string; status: string };

type RuntimePayload =
  | { type: "ready" }
  | {
      type: "account";
      authType:
        | "chatgpt"
        | "api_key"
        | "amazon_bedrock"
        | "not_logged_in"
        | "not_required"
        | "unknown";
      email?: string;
      plan?: string;
    }
  | { type: "account_login_started"; loginId: string; authUrl: string }
  | { type: "status"; status: "idle" | "running" }
  | { type: "assistant_delta"; messageId: string; delta: string }
  | { type: "assistant_complete"; messageId: string; text: string }
  | { type: "activity"; activityId: string; label: string; status: string }
  | { type: "complete" }
  | { type: "error"; message: string };

export function AgentPanel({ context, workspace }: { context: AgentContext; workspace: string }) {
  const [runtimeId, setRuntimeId] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [accountLabel, setAccountLabel] = useState("Codex: アカウントを確認中...");
  const [isSwitchingAccount, setIsSwitchingAccount] = useState(false);
  const [accountNotice, setAccountNotice] = useState<string | null>(null);
  const [accountLoginUrl, setAccountLoginUrl] = useState<string | null>(null);
  const [items, setItems] = useState<ConversationItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const nextId = useRef(1);
  const runtimeIdRef = useRef<string | null>(null);

  useEffect(() => {
    let mounted = true;
    let outputUnlisten: UnlistenFn | null = null;
    let exitUnlisten: UnlistenFn | null = null;
    let startedRuntimeId: string | null = null;

    listen<ExtensionRuntimeOutputEvent>("extension-runtime:output", (event) => {
      if (!mounted) return;
      if (event.payload.runtime_id !== runtimeIdRef.current) return;
      const payload = runtimePayload(event.payload.payload);
      if (!payload) return;
      if (payload.type === "ready") setIsReady(true);
      if (payload.type === "account") {
        setAccountLabel(formatAccountLabel(payload));
        if (payload.authType !== "not_logged_in") {
          setIsSwitchingAccount(false);
          setAccountNotice(null);
          setAccountLoginUrl(null);
        }
      }
      if (payload.type === "account_login_started") {
        setAccountNotice("ブラウザで Codex にログインしてください。");
        if (isTrustedAuthUrl(payload.authUrl)) {
          setAccountLoginUrl(payload.authUrl);
          void openUrl(payload.authUrl).catch((caught) => {
            setIsSwitchingAccount(false);
            setAccountNotice(null);
            setAccountLoginUrl(null);
            setError(String(caught));
          });
        } else {
          setIsSwitchingAccount(false);
          setAccountNotice(null);
          setAccountLoginUrl(null);
          setError("Codex から安全でない認証 URL が返されました。");
        }
      }
      if (payload.type === "status") {
        setIsRunning(payload.status === "running");
        if (payload.status === "idle") setItems(completeActivities);
      }
      if (payload.type === "assistant_delta") {
        setItems((current) =>
          updateAssistantMessage(
            current,
            payload.messageId,
            (text) => text + payload.delta,
            nextId,
          ),
        );
      }
      if (payload.type === "assistant_complete") {
        setItems((current) =>
          updateAssistantMessage(current, payload.messageId, () => payload.text, nextId),
        );
      }
      if (payload.type === "activity") {
        setItems((current) => {
          const index = current.findIndex(
            (item) => item.kind === "activity" && item.activityId === payload.activityId,
          );
          if (index === -1) {
            return [
              ...current,
              {
                id: nextId.current++,
                kind: "activity",
                activityId: payload.activityId,
                label: payload.label,
                status: payload.status,
              },
            ];
          }
          return current.map((item, itemIndex) =>
            itemIndex === index && item.kind === "activity"
              ? { ...item, label: payload.label, status: payload.status }
              : item,
          );
        });
      }
      if (payload.type === "complete") setItems(completeActivities);
      if (payload.type === "error") {
        setIsSwitchingAccount(false);
        setAccountNotice(null);
        setAccountLoginUrl(null);
        setError(payload.message);
      }
    }).then((unlisten) => {
      if (!mounted) {
        unlisten();
        return;
      }
      outputUnlisten = unlisten;
    });

    listen<ExtensionRuntimeExitEvent>("extension-runtime:exit", (event) => {
      if (!mounted) return;
      if (event.payload.runtime_id === runtimeIdRef.current) {
        setIsReady(false);
        setIsRunning(false);
        setError("エージェントプロセスが終了しました。");
      }
    }).then((unlisten) => {
      if (!mounted) {
        unlisten();
        return;
      }
      exitUnlisten = unlisten;
    });

    startExtensionRuntime(runtimeEntry)
      .then(async (runtime) => {
        if (!mounted) {
          void stopExtensionRuntime(runtime.id);
          return;
        }
        startedRuntimeId = runtime.id;
        runtimeIdRef.current = runtime.id;
        setRuntimeId(runtime.id);
        setIsReady(true);
        await sendExtensionRuntimeMessage(runtime.id, { type: "configure", workspace });
      })
      .catch((caught) => setError(String(caught)));

    return () => {
      mounted = false;
      outputUnlisten?.();
      exitUnlisten?.();
      runtimeIdRef.current = null;
      if (startedRuntimeId) void stopExtensionRuntime(startedRuntimeId);
    };
  }, []);

  const submit = async () => {
    const request = prompt.trim();
    if (!runtimeId || !request || isRunning) return;
    setError(null);
    setPrompt("");
    setItems((current) => [...current, { id: nextId.current++, kind: "user", text: request }]);
    try {
      await sendExtensionRuntimeMessage(runtimeId, {
        type: "prompt",
        prompt: request,
        workspace,
        mcpUrl,
        context,
      });
    } catch (caught) {
      setError(String(caught));
    }
  };

  const switchAccount = async () => {
    if (!runtimeId || isRunning || isSwitchingAccount) return;
    setError(null);
    setAccountNotice(null);
    setAccountLoginUrl(null);
    setIsSwitchingAccount(true);
    try {
      await sendExtensionRuntimeMessage(runtimeId, { type: "account_switch" });
    } catch (caught) {
      setIsSwitchingAccount(false);
      setError(String(caught));
    }
  };

  return (
    <Stack sx={{ flex: 1, minHeight: 0 }}>
      <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", p: 1.5 }}>
        <Stack spacing={1.25}>
          {items.length === 0 && (
            <Box sx={{ color: "text.secondary", px: 1, py: 3, textAlign: "center" }}>
              <Typography variant="body2">Daibase の内容について依頼できます。</Typography>
              <Typography variant="caption">編集は MCP server 経由で実行されます。</Typography>
            </Box>
          )}
          {items.map((item) =>
            item.kind === "activity" ? (
              <Stack key={item.id} direction="row" spacing={1} sx={{ alignItems: "center", px: 1 }}>
                {item.status === "started" && <CircularProgress size={13} />}
                <Typography color="text.secondary" variant="caption">
                  {item.label}
                </Typography>
              </Stack>
            ) : (
              <Paper
                key={item.id}
                variant="outlined"
                sx={{
                  alignSelf: item.kind === "user" ? "flex-end" : "stretch",
                  bgcolor: item.kind === "user" ? "#ddf4ff" : "#ffffff",
                  maxWidth: item.kind === "user" ? "88%" : "100%",
                  px: 1.5,
                  py: 1,
                }}
              >
                {item.kind === "assistant" ? (
                  <Box sx={{ "& > :first-of-type": { mt: 0 }, "& > :last-child": { mb: 0 } }}>
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.text}</ReactMarkdown>
                  </Box>
                ) : (
                  <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
                    {item.text}
                  </Typography>
                )}
              </Paper>
            ),
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </Box>
      <Stack spacing={1} sx={{ borderTop: "1px solid #d0d7de", p: 1.5 }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <Typography color="text.secondary" sx={{ flex: 1 }} variant="caption">
            {accountLabel}
          </Typography>
          <Button
            aria-label="Codex アカウントを切り替え"
            disabled={!isReady || isRunning || isSwitchingAccount}
            size="small"
            onClick={() => void switchAccount()}
          >
            {isSwitchingAccount ? "ログイン中..." : "切り替え"}
          </Button>
        </Stack>
        {accountNotice && (
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <Typography color="text.secondary" sx={{ flex: 1 }} variant="caption">
              {accountNotice}
            </Typography>
            {accountLoginUrl && (
              <Button
                aria-label="Codex ログインを再度開く"
                size="small"
                onClick={() => void openUrl(accountLoginUrl)}
              >
                再度開く
              </Button>
            )}
          </Stack>
        )}
        <TextField
          disabled={!isReady}
          maxRows={8}
          minRows={3}
          multiline
          placeholder={isReady ? "作業を依頼..." : "エージェントを起動中..."}
          size="small"
          slotProps={{ htmlInput: { "aria-label": "エージェントへの依頼" } }}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void submit();
            }
          }}
        />
        <Button
          disabled={!isReady || isRunning || !prompt.trim()}
          endIcon={isRunning ? <CircularProgress size={14} /> : <SendRounded />}
          size="small"
          variant="contained"
          onClick={() => void submit()}
        >
          送信
        </Button>
      </Stack>
    </Stack>
  );
}

function runtimePayload(payload: unknown): RuntimePayload | null {
  if (!payload || typeof payload !== "object" || !("type" in payload)) return null;
  return payload as RuntimePayload;
}

function completeActivities(items: ConversationItem[]) {
  return items.map((item) =>
    item.kind === "activity" && item.status === "started" ? { ...item, status: "completed" } : item,
  );
}

function updateAssistantMessage(
  items: ConversationItem[],
  messageId: string,
  updateText: (text: string) => string,
  nextId: { current: number },
) {
  const existing = items.find((item) => item.kind === "assistant" && item.messageId === messageId);
  if (!existing) {
    return [
      ...items,
      { id: nextId.current++, kind: "assistant" as const, messageId, text: updateText("") },
    ];
  }
  return items.map((item) =>
    item.kind === "assistant" && item.messageId === messageId
      ? { ...item, text: updateText(item.text) }
      : item,
  );
}

function formatAccountLabel(payload: Extract<RuntimePayload, { type: "account" }>) {
  if (payload.authType === "chatgpt") {
    const plan = payload.plan ? ` (${formatPlan(payload.plan)})` : "";
    return `Codex: ${payload.email || "ChatGPT"}${plan}`;
  }
  if (payload.authType === "api_key") return "Codex: API key";
  if (payload.authType === "amazon_bedrock") return "Codex: Amazon Bedrock";
  if (payload.authType === "not_logged_in") return "Codex: 未ログイン";
  if (payload.authType === "not_required") return "Codex: OpenAI 認証不要";
  return "Codex: アカウント不明";
}

function formatPlan(plan: string) {
  if (plan === "plus") return "Plus";
  if (plan === "pro") return "Pro";
  if (plan === "free") return "Free";
  if (plan === "team") return "Team";
  if (plan === "business") return "Business";
  if (plan === "enterprise") return "Enterprise";
  if (plan === "edu") return "Edu";
  return plan;
}

function isTrustedAuthUrl(value: string) {
  try {
    const url = new URL(value);
    const isOpenAiHost = url.hostname === "openai.com" || url.hostname.endsWith(".openai.com");
    const isChatGptHost = url.hostname === "chatgpt.com" || url.hostname.endsWith(".chatgpt.com");
    return url.protocol === "https:" && (isOpenAiHost || isChatGptHost);
  } catch {
    return false;
  }
}
