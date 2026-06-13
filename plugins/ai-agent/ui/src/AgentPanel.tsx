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
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import type { DaibasePluginApi, PluginPanelContext } from "./hostApi";

type ConversationItem =
  | { id: number; kind: "user"; text: string }
  | { id: number; kind: "assistant"; messageId: string; text: string }
  | {
      id: number;
      kind: "reasoning";
      reasoningId: string;
      text: string;
      status: "started" | "completed";
    }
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
  | { type: "reasoning_started"; reasoningId: string }
  | { type: "reasoning_summary_delta"; reasoningId: string; delta: string }
  | { type: "reasoning_complete"; reasoningId: string; text: string }
  | { type: "activity"; activityId: string; label: string; status: string }
  | { type: "complete" }
  | { type: "error"; message: string };

export function AgentPanel({ api }: { api: DaibasePluginApi }) {
  const [context, setContext] = useState<PluginPanelContext | null>(() => api.context.get());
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
  const configuredWorkspaceRef = useRef<string | null>(null);
  const conversationEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const stopMessages = api.runtime.onMessage((message) => {
      const payload = runtimePayload(message);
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
          api.external.open(payload.authUrl);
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
      if (payload.type === "reasoning_started") {
        setItems((current) =>
          updateReasoningSummary(current, payload.reasoningId, (text) => text, "started", nextId),
        );
      }
      if (payload.type === "reasoning_summary_delta") {
        setItems((current) =>
          updateReasoningSummary(
            current,
            payload.reasoningId,
            (text) => text + payload.delta,
            "started",
            nextId,
          ),
        );
      }
      if (payload.type === "reasoning_complete") {
        setItems((current) =>
          updateReasoningSummary(
            current,
            payload.reasoningId,
            (text) => payload.text || text,
            "completed",
            nextId,
          ),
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
    });
    const stopExit = api.runtime.onExit(() => {
      setIsReady(false);
      setIsRunning(false);
      setError("エージェントプロセスが終了しました。");
    });
    const stopContext = api.context.onChange((nextContext) => {
      setContext(nextContext);
      if (configuredWorkspaceRef.current !== nextContext.workspace) {
        configuredWorkspaceRef.current = nextContext.workspace;
        setIsReady(true);
        api.runtime.send({ type: "configure", workspace: nextContext.workspace });
      }
    });

    return () => {
      stopMessages();
      stopExit();
      stopContext();
    };
  }, [api]);

  useEffect(() => {
    if (items.length === 0) return;
    const end = conversationEndRef.current;
    if (typeof end?.scrollIntoView === "function") {
      end.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [items]);

  const submit = async () => {
    const request = prompt.trim();
    if (!context || !request || isRunning) return;
    setError(null);
    setPrompt("");
    setItems((current) => [...current, { id: nextId.current++, kind: "user", text: request }]);
    try {
      api.runtime.send({
        type: "prompt",
        prompt: request,
        workspace: context.workspace,
        mcpUrl: context.mcpUrl,
        context: {
          namespaceName: context.namespaceName,
          location: context.location,
        },
      });
    } catch (caught) {
      setError(String(caught));
    }
  };

  const switchAccount = async () => {
    if (!context || isRunning || isSwitchingAccount) return;
    setError(null);
    setAccountNotice(null);
    setAccountLoginUrl(null);
    setIsSwitchingAccount(true);
    try {
      api.runtime.send({ type: "account_switch" });
    } catch (caught) {
      setIsSwitchingAccount(false);
      setError(String(caught));
    }
  };

  return (
    <Stack data-testid="agent-panel" sx={{ height: "100%", minHeight: 0, overflow: "hidden" }}>
      <Box
        data-testid="agent-conversation"
        sx={{ flex: 1, minHeight: 0, overflowY: "auto", p: 1.5 }}
      >
        <Stack spacing={1.25}>
          <Paper data-testid="agent-account" variant="outlined" sx={{ px: 1.5, py: 1 }}>
            <Stack spacing={0.5}>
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
                      onClick={() => api.external.open(accountLoginUrl)}
                    >
                      再度開く
                    </Button>
                  )}
                </Stack>
              )}
            </Stack>
          </Paper>
          {items.length === 0 && (
            <Box sx={{ color: "text.secondary", px: 1, py: 3, textAlign: "center" }}>
              <Typography variant="body2">Daibase の内容について依頼できます。</Typography>
              <Typography variant="caption">編集は MCP server 経由で実行されます。</Typography>
            </Box>
          )}
          {items.map((item) =>
            item.kind === "reasoning" ? (
              <Paper
                key={item.id}
                data-testid="agent-reasoning"
                variant="outlined"
                sx={{ bgcolor: "#f6f8fa", px: 1.5, py: 1 }}
              >
                <Box component="details">
                  <Box component="summary" sx={{ cursor: "pointer", userSelect: "none" }}>
                    <Stack
                      component="span"
                      direction="row"
                      spacing={1}
                      sx={{ alignItems: "center", display: "inline-flex" }}
                    >
                      {item.status === "started" && <CircularProgress size={13} />}
                      <Typography component="span" color="text.secondary" variant="caption">
                        考え方
                      </Typography>
                    </Stack>
                  </Box>
                  <Typography
                    color="text.secondary"
                    variant="body2"
                    sx={{ mt: 1, whiteSpace: "pre-wrap" }}
                  >
                    {item.text || "要約を生成中..."}
                  </Typography>
                </Box>
              </Paper>
            ) : item.kind === "activity" ? (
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
                  <Box
                    data-testid="assistant-markdown"
                    sx={{
                      overflowX: "auto",
                      "& table": {
                        borderCollapse: "collapse",
                        minWidth: "100%",
                      },
                      "& th, & td": {
                        border: "1px solid #8c959f",
                        px: 1,
                        py: 0.5,
                        verticalAlign: "top",
                      },
                      "& th": {
                        bgcolor: "#f6f8fa",
                        fontWeight: 700,
                      },
                      "& tbody tr:nth-of-type(even)": {
                        bgcolor: "#f6f8fa",
                      },
                      "& > :first-of-type": { mt: 0 },
                      "& > :last-child": { mb: 0 },
                    }}
                  >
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
          <Box ref={conversationEndRef} aria-hidden />
        </Stack>
      </Box>
      <Stack
        data-testid="agent-composer"
        spacing={1}
        sx={{ borderTop: "1px solid #d0d7de", flexShrink: 0, p: 1.5 }}
      >
        <TextField
          disabled={!isReady}
          helperText="Enterで改行 / Shift+Enterで送信"
          maxRows={8}
          minRows={3}
          multiline
          placeholder={isReady ? "作業を依頼..." : "エージェントを起動中..."}
          size="small"
          slotProps={{ htmlInput: { "aria-label": "エージェントへの依頼" } }}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
        />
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
    (item.kind === "activity" || item.kind === "reasoning") && item.status === "started"
      ? { ...item, status: "completed" as const }
      : item,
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

function updateReasoningSummary(
  items: ConversationItem[],
  reasoningId: string,
  updateText: (text: string) => string,
  status: "started" | "completed",
  nextId: { current: number },
) {
  const existing = items.find(
    (item) => item.kind === "reasoning" && item.reasoningId === reasoningId,
  );
  if (!existing) {
    return [
      ...items,
      {
        id: nextId.current++,
        kind: "reasoning" as const,
        reasoningId,
        text: updateText(""),
        status,
      },
    ];
  }
  return items.map((item) =>
    item.kind === "reasoning" && item.reasoningId === reasoningId
      ? { ...item, text: updateText(item.text), status }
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
