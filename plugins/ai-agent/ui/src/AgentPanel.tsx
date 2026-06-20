import { Alert, Box, Paper, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import {
  AgentActivity,
  ReasoningActivity,
  type ActivityDetail,
  type ActivityItem,
} from "./AgentActivity";
import {
  AgentStatus,
  type RateLimitsStatus,
  type SessionStatus,
  type TokenUsageStatus,
} from "./AgentStatus";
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
  | ActivityItem;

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
  | ({ type: "session" } & Omit<SessionStatus, "instructionSources"> & {
        instructionSources?: string[];
      })
  | { type: "thread_status"; status: string }
  | ({ type: "token_usage" } & TokenUsageStatus)
  | ({ type: "rate_limits" } & RateLimitsStatus)
  | { type: "assistant_delta"; messageId: string; delta: string }
  | { type: "assistant_complete"; messageId: string; text: string }
  | { type: "reasoning_started"; reasoningId: string }
  | { type: "reasoning_summary_delta"; reasoningId: string; delta: string }
  | { type: "reasoning_complete"; reasoningId: string; text: string }
  | {
      type: "activity";
      activityId: string;
      activityType: string;
      title: string;
      status: string;
      detail?: ActivityDetail;
    }
  | { type: "activity_output_delta"; activityId: string; delta: string }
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
  const [session, setSession] = useState<SessionStatus | null>(null);
  const [threadStatus, setThreadStatus] = useState("notLoaded");
  const [tokenUsage, setTokenUsage] = useState<TokenUsageStatus | null>(null);
  const [rateLimits, setRateLimits] = useState<RateLimitsStatus | null>(null);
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
      if (payload.type === "session") {
        setSession({ ...payload, instructionSources: payload.instructionSources ?? [] });
        setThreadStatus((current) => (current === "notLoaded" ? "idle" : current));
      }
      if (payload.type === "thread_status") setThreadStatus(payload.status);
      if (payload.type === "token_usage") setTokenUsage(payload);
      if (payload.type === "rate_limits") {
        setRateLimits((current) => ({ ...current, ...definedValues(payload) }));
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
        setItems((current) => updateActivity(current, payload, nextId));
      }
      if (payload.type === "activity_output_delta") {
        setItems((current) => appendActivityOutput(current, payload.activityId, payload.delta));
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
        setSession(null);
        setThreadStatus("notLoaded");
        setTokenUsage(null);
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
        sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: 2, py: 1.5 }}
      >
        <Stack spacing={1.5} sx={{ maxWidth: 760, mx: "auto" }}>
          <AgentStatus
            accountLabel={accountLabel}
            accountLoginUrl={accountLoginUrl}
            accountNotice={accountNotice}
            isReady={isReady}
            isRunning={isRunning}
            isSwitchingAccount={isSwitchingAccount}
            location={context?.location ?? null}
            mcpUrl={context?.mcpUrl ?? ""}
            namespaceName={context?.namespaceName ?? null}
            rateLimits={rateLimits}
            session={session}
            tokenUsage={tokenUsage}
            workspace={context?.workspace ?? "workspace未設定"}
            onOpenLogin={() => accountLoginUrl && api.external.open(accountLoginUrl)}
            onSwitchAccount={() => void switchAccount()}
          />
          {items.length === 0 && (
            <Box sx={{ color: "text.secondary", px: 1, py: 6, textAlign: "center" }}>
              <Typography color="text.primary" sx={{ fontWeight: 600 }} variant="body2">
                Daibase エージェント
              </Typography>
              <Typography variant="caption">ページの確認、作成、更新を依頼できます。</Typography>
            </Box>
          )}
          {items.map((item) =>
            item.kind === "reasoning" ? (
              <ReasoningActivity
                key={item.id}
                running={item.status === "started"}
                text={item.text}
              />
            ) : item.kind === "activity" ? (
              <AgentActivity key={item.id} item={item} />
            ) : item.kind === "user" ? (
              <Paper
                key={item.id}
                elevation={0}
                sx={{
                  alignSelf: "flex-end",
                  bgcolor: "action.hover",
                  borderRadius: "18px 18px 4px 18px",
                  maxWidth: "88%",
                  px: 1.75,
                  py: 1.1,
                }}
              >
                <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
                  {item.text}
                </Typography>
              </Paper>
            ) : (
              <Box key={item.id} data-testid="assistant-markdown" sx={markdownStyles}>
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.text}</ReactMarkdown>
              </Box>
            ),
          )}
          {error && <Alert severity="error">{error}</Alert>}
          <Box ref={conversationEndRef} aria-hidden />
        </Stack>
      </Box>
      <Stack
        data-testid="agent-composer"
        spacing={0.5}
        sx={{
          bgcolor: "background.default",
          borderTop: "1px solid",
          borderColor: "divider",
          flexShrink: 0,
          px: 2,
          py: 1.5,
        }}
      >
        <Box sx={{ maxWidth: 760, mx: "auto", width: "100%" }}>
          <TextField
            disabled={!isReady}
            maxRows={8}
            minRows={2}
            multiline
            placeholder={isReady ? "Codex に作業を依頼" : "エージェントを起動中..."}
            size="small"
            slotProps={{ htmlInput: { "aria-label": "エージェントへの依頼" } }}
            sx={{
              width: "100%",
              "& .MuiOutlinedInput-root": { bgcolor: "background.paper", borderRadius: 3 },
            }}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void submit();
              }
            }}
          />
          <Stack
            direction="row"
            sx={{ alignItems: "center", justifyContent: "space-between", mt: 0.5, px: 0.5 }}
          >
            <Typography color="text.secondary" component="div" variant="caption">
              Shift+Enterで送信
            </Typography>
            <Stack
              data-testid="agent-runtime-status"
              direction="row"
              spacing={0.5}
              sx={{ alignItems: "center" }}
            >
              <Box
                aria-hidden
                sx={{
                  bgcolor: runtimeStatusColor(threadStatus, isRunning, isReady),
                  borderRadius: "50%",
                  height: 7,
                  width: 7,
                }}
              />
              <Typography color="text.secondary" component="div" variant="caption">
                {formatRuntimeStatus(threadStatus, isRunning, isReady)}
              </Typography>
            </Stack>
          </Stack>
        </Box>
      </Stack>
    </Stack>
  );
}

function runtimePayload(payload: unknown): RuntimePayload | null {
  if (!payload || typeof payload !== "object" || !("type" in payload)) return null;
  return payload as RuntimePayload;
}

function definedValues<T extends object>(value: T) {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined),
  ) as Partial<T>;
}

function formatRuntimeStatus(threadStatus: string, isRunning: boolean, isReady: boolean) {
  if (!isReady || threadStatus === "notLoaded") return "起動中";
  if (threadStatus === "systemError") return "システムエラー";
  if (isRunning || threadStatus === "active") return "実行中";
  return "待機中";
}

function runtimeStatusColor(threadStatus: string, isRunning: boolean, isReady: boolean) {
  if (threadStatus === "systemError") return "error.main";
  if (!isReady || threadStatus === "notLoaded") return "text.disabled";
  if (isRunning || threadStatus === "active") return "primary.main";
  return "success.main";
}

function completeActivities(items: ConversationItem[]) {
  return items.map((item) =>
    (item.kind === "activity" || item.kind === "reasoning") && item.status === "started"
      ? { ...item, status: "completed" as const }
      : item,
  );
}

function updateActivity(
  items: ConversationItem[],
  payload: Extract<RuntimePayload, { type: "activity" }>,
  nextId: { current: number },
) {
  const existing = items.find(
    (item): item is ActivityItem =>
      item.kind === "activity" && item.activityId === payload.activityId,
  );
  if (!existing) {
    return [
      ...items,
      {
        id: nextId.current++,
        kind: "activity" as const,
        activityId: payload.activityId,
        activityType: payload.activityType,
        title: payload.title,
        status: payload.status,
        detail: payload.detail ?? {},
      },
    ];
  }
  return items.map((item) =>
    item.kind === "activity" && item.activityId === payload.activityId
      ? {
          ...item,
          activityType: payload.activityType || item.activityType,
          title: payload.title || item.title,
          status: payload.status,
          detail: { ...item.detail, ...payload.detail },
        }
      : item,
  );
}

function appendActivityOutput(items: ConversationItem[], activityId: string, delta: string) {
  return items.map((item) =>
    item.kind === "activity" && item.activityId === activityId
      ? { ...item, detail: { ...item.detail, output: `${item.detail.output ?? ""}${delta}` } }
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

const markdownStyles = {
  fontSize: 14,
  lineHeight: 1.65,
  minWidth: 0,
  overflowX: "auto",
  "& code": {
    bgcolor: "action.hover",
    borderRadius: 0.75,
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    fontSize: "0.88em",
    px: 0.5,
    py: 0.15,
  },
  "& pre": { bgcolor: "action.hover", borderRadius: 2, overflow: "auto", p: 1.5 },
  "& pre code": { bgcolor: "transparent", p: 0 },
  "& table": { borderCollapse: "collapse", minWidth: "100%" },
  "& th, & td": { border: "1px solid #8c959f", px: 1, py: 0.5, verticalAlign: "top" },
  "& th": { bgcolor: "#f6f8fa", fontWeight: 700 },
  "& tbody tr:nth-of-type(even)": { bgcolor: "#f6f8fa" },
  "& > :first-of-type": { mt: 0 },
  "& > :last-child": { mb: 0 },
} as const;
