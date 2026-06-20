import {
  CheckRounded,
  ChevronRightRounded,
  CodeRounded,
  DescriptionOutlined,
  ErrorOutlineRounded,
  ExpandMoreRounded,
  SearchRounded,
  TerminalRounded,
  PsychologyAltOutlined,
} from "@mui/icons-material";
import { Box, CircularProgress, Collapse, IconButton, Stack, Typography } from "@mui/material";
import { useState, type ReactNode } from "react";

export type ActivityDetail = {
  server?: string;
  tool?: string;
  arguments?: string;
  result?: string;
  error?: string;
  command?: string;
  cwd?: string;
  output?: string;
  exitCode?: number;
  changes?: string;
  query?: string;
  action?: string;
  path?: string;
  item?: string;
  durationMs?: number;
};

export type ActivityItem = {
  id: number;
  kind: "activity";
  activityId: string;
  activityType: string;
  title: string;
  status: string;
  detail: ActivityDetail;
};

export function AgentActivity({ item }: { item: ActivityItem }) {
  const [expanded, setExpanded] = useState(false);
  const hasDetail = Object.keys(item.detail).length > 0;
  const label = `${item.title} の詳細を${expanded ? "閉じる" : "展開"}`;

  return (
    <Box sx={{ minWidth: 0 }}>
      <Stack
        direction="row"
        spacing={0.75}
        sx={{ alignItems: "center", minHeight: 28, color: "text.secondary" }}
      >
        {hasDetail ? (
          <IconButton
            aria-label={label}
            size="small"
            onClick={() => setExpanded((value) => !value)}
            sx={{ color: "text.secondary", ml: -0.75, p: 0.25 }}
          >
            {expanded ? (
              <ExpandMoreRounded fontSize="small" />
            ) : (
              <ChevronRightRounded fontSize="small" />
            )}
          </IconButton>
        ) : (
          <Box sx={{ width: 20 }} />
        )}
        <ActivityIcon type={item.activityType} />
        <Typography
          variant="body2"
          sx={{
            flex: 1,
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {item.title}
        </Typography>
        {item.status === "started" || item.status === "inProgress" ? (
          <CircularProgress size={13} thickness={5} />
        ) : item.status === "failed" || item.status === "error" ? (
          <ErrorOutlineRounded sx={{ color: "error.main", fontSize: 16 }} />
        ) : (
          <CheckRounded sx={{ color: "success.main", fontSize: 16 }} />
        )}
      </Stack>
      <Collapse in={expanded} unmountOnExit>
        <Stack
          spacing={1}
          sx={{
            borderLeft: "1px solid",
            borderColor: "divider",
            ml: 1.2,
            mt: 0.25,
            pl: 2,
            py: 0.75,
          }}
        >
          {item.detail.server && item.detail.tool && (
            <DetailText label="ツール" value={`${item.detail.server} / ${item.detail.tool}`} />
          )}
          {!item.detail.server && <DetailText label="ツール" value={item.detail.tool} />}
          <DetailCode label="コマンド" value={item.detail.command} />
          <DetailText label="作業ディレクトリ" value={item.detail.cwd} />
          <DetailText label="パス" value={item.detail.path} />
          <DetailText label="検索" value={item.detail.query} />
          <DetailCode label="検索詳細" value={item.detail.action} />
          <DetailCode label="引数" value={item.detail.arguments} />
          <DetailCode label="変更内容" value={item.detail.changes} />
          <DetailCode label="出力" value={item.detail.output} />
          <DetailCode label="結果" value={item.detail.result} />
          <DetailCode label="エラー" value={item.detail.error} tone="error" />
          <DetailCode label="詳細" value={item.detail.item} />
          {(item.detail.exitCode !== undefined || item.detail.durationMs !== undefined) && (
            <Typography color="text.secondary" variant="caption">
              {item.detail.exitCode !== undefined ? `終了コード ${item.detail.exitCode}` : ""}
              {item.detail.exitCode !== undefined && item.detail.durationMs !== undefined
                ? " · "
                : ""}
              {item.detail.durationMs !== undefined ? formatDuration(item.detail.durationMs) : ""}
            </Typography>
          )}
        </Stack>
      </Collapse>
    </Box>
  );
}

export function ReasoningActivity({ text, running }: { text: string; running: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const parts = text.split(/\n\s*\n/).filter(Boolean);
  const summary = parts[0] || "考えています";
  const hasDetail = parts.length > 1;

  return (
    <Box data-testid="agent-reasoning">
      <Stack
        direction="row"
        spacing={0.75}
        sx={{ alignItems: "center", minHeight: 28, color: "text.secondary" }}
      >
        {hasDetail ? (
          <IconButton
            aria-label={`思考過程を${expanded ? "閉じる" : "展開"}`}
            size="small"
            onClick={() => setExpanded((value) => !value)}
            sx={{ color: "text.secondary", ml: -0.75, p: 0.25 }}
          >
            {expanded ? (
              <ExpandMoreRounded fontSize="small" />
            ) : (
              <ChevronRightRounded fontSize="small" />
            )}
          </IconButton>
        ) : (
          <Box sx={{ width: 20 }} />
        )}
        <PsychologyAltOutlined sx={{ fontSize: 17 }} />
        <Typography variant="body2" sx={{ flex: 1 }}>
          {summary}
        </Typography>
        {running && <CircularProgress size={13} thickness={5} />}
      </Stack>
      <Collapse in={expanded} unmountOnExit>
        <Typography
          color="text.secondary"
          variant="body2"
          sx={{
            borderLeft: "1px solid",
            borderColor: "divider",
            ml: 1.2,
            mt: 0.25,
            pl: 2,
            py: 0.75,
            whiteSpace: "pre-wrap",
          }}
        >
          {parts.slice(1).join("\n\n")}
        </Typography>
      </Collapse>
    </Box>
  );
}

function ActivityIcon({ type }: { type: string }) {
  let icon: ReactNode = <CodeRounded sx={{ fontSize: 17 }} />;
  if (type === "commandExecution") icon = <TerminalRounded sx={{ fontSize: 17 }} />;
  if (type === "fileChange") icon = <DescriptionOutlined sx={{ fontSize: 17 }} />;
  if (type === "webSearch") icon = <SearchRounded sx={{ fontSize: 17 }} />;
  return <Box sx={{ display: "flex", flexShrink: 0 }}>{icon}</Box>;
}

function DetailText({ label, value }: { label: string; value?: string }) {
  if (!value) return null;
  return (
    <Box>
      <DetailLabel>{label}</DetailLabel>
      <Typography variant="body2" sx={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>
        {value}
      </Typography>
    </Box>
  );
}

function DetailCode({ label, value, tone }: { label: string; value?: string; tone?: "error" }) {
  if (!value) return null;
  return (
    <Box>
      <DetailLabel>{label}</DetailLabel>
      <Box
        component="pre"
        sx={{
          bgcolor: tone === "error" ? "error.50" : "action.hover",
          borderRadius: 1.5,
          color: tone === "error" ? "error.dark" : "text.primary",
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
          fontSize: 11.5,
          lineHeight: 1.55,
          m: 0,
          maxHeight: 260,
          overflow: "auto",
          p: 1.25,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
        }}
      >
        {value}
      </Box>
    </Box>
  );
}

function DetailLabel({ children }: { children: ReactNode }) {
  return (
    <Typography color="text.secondary" component="div" variant="caption" sx={{ mb: 0.35 }}>
      {children}
    </Typography>
  );
}

function formatDuration(durationMs: number) {
  return durationMs < 1000 ? `${durationMs} ms` : `${(durationMs / 1000).toFixed(1)} s`;
}
