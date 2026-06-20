import { Box, Button, Stack, Typography } from "@mui/material";
import type { ReactNode } from "react";

export type SessionStatus = {
  threadId?: string;
  model?: string;
  modelProvider?: string;
  serviceTier?: string;
  reasoningEffort?: string;
  cwd?: string;
  sandbox?: string;
  approvalPolicy?: string;
  instructionSources: string[];
};

export type TokenUsageStatus = {
  totalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  lastTokens: number;
  modelContextWindow?: number;
};

export type RateLimitsStatus = {
  primaryUsedPercent?: number;
  primaryWindowMinutes?: number;
  primaryResetsAt?: number;
  secondaryUsedPercent?: number;
  secondaryWindowMinutes?: number;
  secondaryResetsAt?: number;
  creditsBalance?: string;
  creditsUnlimited?: boolean;
};

type AgentStatusProps = {
  accountLabel: string;
  accountNotice: string | null;
  accountLoginUrl: string | null;
  isReady: boolean;
  isRunning: boolean;
  isSwitchingAccount: boolean;
  namespaceName: string | null;
  location: string | null;
  workspace: string;
  mcpUrl: string;
  session: SessionStatus | null;
  tokenUsage: TokenUsageStatus | null;
  rateLimits: RateLimitsStatus | null;
  onSwitchAccount(): void;
  onOpenLogin(): void;
};

export function AgentStatus(props: AgentStatusProps) {
  const contextPercent = contextUsagePercent(props.tokenUsage);
  return (
    <Box
      data-testid="agent-status"
      sx={{ borderBottom: "1px solid", borderColor: "divider", pb: 1.25 }}
    >
      <Stack spacing={0.25}>
        <StatusRow label="Account" testId="account">
          <Typography variant="caption" sx={valueStyles}>
            {removeCodexPrefix(props.accountLabel)}
          </Typography>
          <Button
            aria-label="Codex アカウントを切り替え"
            disabled={!props.isReady || props.isRunning || props.isSwitchingAccount}
            size="small"
            onClick={props.onSwitchAccount}
            sx={{ color: "text.secondary", minWidth: 0, ml: 0.5, px: 0.5, py: 0 }}
          >
            {props.isSwitchingAccount ? "ログイン中..." : "切り替え"}
          </Button>
        </StatusRow>
        {props.accountNotice && (
          <StatusRow label="Login">
            <Typography variant="caption" sx={valueStyles}>
              {props.accountNotice}
            </Typography>
            {props.accountLoginUrl && (
              <Button
                aria-label="Codex ログインを再度開く"
                size="small"
                onClick={props.onOpenLogin}
                sx={{ minWidth: 0, ml: 0.5, px: 0.5, py: 0 }}
              >
                再度開く
              </Button>
            )}
          </StatusRow>
        )}
        <StatusRow label="Model" value={props.session?.model || "モデル待機中"} testId="model" />
        <StatusRow label="Provider" value={props.session?.modelProvider} />
        <StatusRow label="Reasoning" value={props.session?.reasoningEffort} />
        <StatusRow
          label="Service tier"
          value={props.session?.serviceTier && formatServiceTier(props.session.serviceTier)}
        />
        <StatusRow
          label="Context used"
          value={contextPercent === null ? undefined : `${contextPercent}%`}
        />
        <StatusRow
          label="Tokens total"
          value={formatOptionalNumber(props.tokenUsage?.totalTokens)}
        />
        <StatusRow
          label="Tokens input"
          value={formatOptionalNumber(props.tokenUsage?.inputTokens)}
        />
        <StatusRow
          label="Tokens cached input"
          value={formatOptionalNumber(props.tokenUsage?.cachedInputTokens)}
        />
        <StatusRow
          label="Tokens output"
          value={formatOptionalNumber(props.tokenUsage?.outputTokens)}
        />
        <StatusRow
          label="Tokens reasoning"
          value={formatOptionalNumber(props.tokenUsage?.reasoningOutputTokens)}
        />
        <StatusRow
          label="Tokens last turn"
          value={formatOptionalNumber(props.tokenUsage?.lastTokens)}
        />
        <StatusRow
          label={`${rateLimitWindow(props.rateLimits?.primaryWindowMinutes)} limit remaining`}
          value={remainingPercent(props.rateLimits?.primaryUsedPercent)}
          testId="primary-limit"
        />
        <StatusRow
          label={`${rateLimitWindow(props.rateLimits?.primaryWindowMinutes)} limit resets`}
          value={formatResetTime(props.rateLimits?.primaryResetsAt)}
        />
        <StatusRow
          label={`${rateLimitWindow(props.rateLimits?.secondaryWindowMinutes)} limit remaining`}
          value={remainingPercent(props.rateLimits?.secondaryUsedPercent)}
          testId="secondary-limit"
        />
        <StatusRow
          label={`${rateLimitWindow(props.rateLimits?.secondaryWindowMinutes)} limit resets`}
          value={formatResetTime(props.rateLimits?.secondaryResetsAt)}
        />
        <StatusRow
          label="Credits"
          value={
            props.rateLimits?.creditsUnlimited
              ? "unlimited"
              : props.rateLimits?.creditsBalance
                ? `${props.rateLimits.creditsBalance} credits`
                : undefined
          }
        />
        <StatusRow label="Workspace" value={props.workspace} />
        <StatusRow label="Namespace" value={props.namespaceName || "未選択"} />
        <StatusRow label="Location" value={props.location || "未選択"} />
        <StatusRow label="Sandbox" value={props.session?.sandbox || "read-only"} />
        <StatusRow label="Approval" value={props.session?.approvalPolicy || "never"} />
        <StatusRow label="MCP" value={mcpHost(props.mcpUrl)} />
        <StatusRow
          label="Thread"
          value={props.session?.threadId && shortId(props.session.threadId)}
        />
        <StatusRow label="Working directory" value={props.session?.cwd} />
        {props.session?.instructionSources.map((path, index) => (
          <StatusRow key={path} label={`Instructions ${index + 1}`} value={path} />
        ))}
      </Stack>
    </Box>
  );
}

function StatusRow({
  children,
  label,
  testId,
  value,
}: {
  children?: ReactNode;
  label: string;
  testId?: string;
  value?: string;
}) {
  if (!children && value === undefined) return null;
  return (
    <Stack
      data-testid={testId ? `status-row-${testId}` : undefined}
      direction="row"
      spacing={1}
      sx={{ alignItems: "baseline", minHeight: 20, minWidth: 0 }}
    >
      <Typography
        color="text.secondary"
        variant="caption"
        sx={{ flex: "0 0 116px", textAlign: "right" }}
      >
        {label}:
      </Typography>
      {children ?? (
        <Typography variant="caption" sx={valueStyles}>
          {value}
        </Typography>
      )}
    </Stack>
  );
}

const valueStyles = {
  flex: 1,
  minWidth: 0,
  overflowWrap: "anywhere",
} as const;

function contextUsagePercent(usage: TokenUsageStatus | null) {
  if (!usage?.modelContextWindow) return null;
  return Math.min(100, Math.round((usage.totalTokens / usage.modelContextWindow) * 100));
}

function remainingPercent(usedPercent?: number) {
  if (usedPercent === undefined) return undefined;
  return `${Math.max(0, Math.min(100, Math.round(100 - usedPercent)))}%`;
}

function rateLimitWindow(minutes?: number) {
  if (minutes === 300) return "5時間";
  if (minutes === 10080) return "週間";
  return minutes ? `${minutes}分` : "Rate";
}

function formatResetTime(timestamp?: number) {
  if (timestamp === undefined) return undefined;
  return new Intl.DateTimeFormat("ja-JP", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(timestamp * 1000));
}

function formatServiceTier(tier: string) {
  return tier.toLowerCase() === "fast" ? "Fast" : tier;
}

function formatOptionalNumber(value?: number) {
  return value === undefined ? undefined : new Intl.NumberFormat("ja-JP").format(value);
}

function shortId(value: string) {
  return value.length <= 13 ? value : `${value.slice(0, 8)}…${value.slice(-4)}`;
}

function mcpHost(value: string) {
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
}

function removeCodexPrefix(value: string) {
  return value.replace(/^Codex:\s*/, "");
}
