import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentPanel } from "./AgentPanel";
import type { DaibasePluginApi, PluginPanelContext } from "./hostApi";

describe("AgentPanel plugin UI", () => {
  afterEach(cleanup);

  it("host runtimeへcontextと依頼を送る", async () => {
    const host = fakeHost();
    const user = userEvent.setup();
    render(<AgentPanel api={host.api} />);

    expect(host.send).toHaveBeenCalledWith({ type: "configure", workspace: "/tmp/Work" });
    const input = screen.getByRole("textbox", { name: "エージェントへの依頼" });
    await user.type(input, "要約して");
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });

    expect(host.send).toHaveBeenLastCalledWith({
      type: "prompt",
      prompt: "要約して",
      workspace: "/tmp/Work",
      mcpUrl: "http://127.0.0.1:17620/mcp",
      context: { namespaceName: "Work", location: "Work:Main.md" },
    });
  });

  it("Codexアカウントと認証URLを表示する", async () => {
    const host = fakeHost();
    const user = userEvent.setup();
    render(<AgentPanel api={host.api} />);

    act(() =>
      host.emit({ type: "account", authType: "chatgpt", email: "user@example.com", plan: "plus" }),
    );
    expect(screen.getByTestId("status-row-account")).toHaveTextContent(
      "Account:user@example.com (Plus)",
    );

    await user.click(screen.getByRole("button", { name: "Codex アカウントを切り替え" }));
    act(() =>
      host.emit({
        type: "account_login_started",
        loginId: "login-1",
        authUrl: "https://auth.openai.com/",
      }),
    );
    expect(host.open).toHaveBeenCalledWith("https://auth.openai.com/");
    expect(screen.getByText("ブラウザで Codex にログインしてください。")).toBeInTheDocument();
  });

  it("Codex status相当のセッション情報を最上部に表示する", () => {
    const host = fakeHost();
    render(<AgentPanel api={host.api} />);

    act(() => {
      host.emit({
        type: "session",
        threadId: "thread-1234567890",
        model: "gpt-5.4",
        modelProvider: "openai",
        serviceTier: "fast",
        reasoningEffort: "high",
        cwd: "/tmp/Work",
        sandbox: "read-only",
        approvalPolicy: "never",
        instructionSources: ["/tmp/Work/AGENTS.md"],
      });
      host.emit({ type: "thread_status", status: "active" });
      host.emit({
        type: "token_usage",
        totalTokens: 12500,
        inputTokens: 10000,
        cachedInputTokens: 4000,
        outputTokens: 2500,
        reasoningOutputTokens: 900,
        lastTokens: 3200,
        modelContextWindow: 128000,
      });
      host.emit({
        type: "rate_limits",
        primaryUsedPercent: 21,
        primaryWindowMinutes: 300,
        primaryResetsAt: 1781370000,
        secondaryUsedPercent: 44,
        secondaryWindowMinutes: 10080,
        secondaryResetsAt: 1781974800,
        creditsBalance: "12.50",
      });
    });

    const status = screen.getByTestId("agent-status");
    expect(status).toHaveTextContent("gpt-5.4");
    expect(status).toHaveTextContent("high");
    expect(status).toHaveTextContent("Fast");
    expect(screen.getByTestId("agent-runtime-status")).toHaveTextContent("実行中");
    expect(status).toHaveTextContent("Context used:10%");
    expect(screen.getByTestId("status-row-primary-limit")).toHaveTextContent(
      "5時間 limit remaining:79%",
    );
    expect(screen.getByTestId("status-row-secondary-limit")).toHaveTextContent(
      "週間 limit remaining:56%",
    );
    expect(status).toHaveTextContent("12.50 credits");
    expect(status).toHaveTextContent("read-only");
    expect(status).toHaveTextContent("Approval:never");
    expect(status).toHaveTextContent("thread-1…7890");
    expect(status).toHaveTextContent("Work:Main.md");
    expect(status).toHaveTextContent("AGENTS.md");
  });

  it("ステータスを会話リストの先頭に表示し、送信ボタンは表示しない", () => {
    const host = fakeHost();
    render(<AgentPanel api={host.api} />);

    const conversation = screen.getByTestId("agent-conversation");
    const status = screen.getByTestId("agent-status");
    expect(conversation.firstElementChild?.firstElementChild).toBe(status);
    expect(screen.getByTestId("agent-composer")).toContainElement(
      screen.getByRole("textbox", { name: "エージェントへの依頼" }),
    );
    expect(screen.queryByRole("button", { name: "送信" })).not.toBeInTheDocument();
  });

  it("streaming回答を同じメッセージへ追記する", () => {
    const host = fakeHost();
    render(<AgentPanel api={host.api} />);

    act(() => {
      host.emit({ type: "assistant_delta", messageId: "message-1", delta: "更新" });
      host.emit({ type: "assistant_delta", messageId: "message-1", delta: "しました。" });
      host.emit({ type: "assistant_complete", messageId: "message-1", text: "更新しました。" });
    });

    expect(screen.getAllByText("更新しました。")).toHaveLength(1);
  });

  it("reasoning summaryを一行で表示し、展開すると全文を表示する", async () => {
    const host = fakeHost();
    const user = userEvent.setup();
    render(<AgentPanel api={host.api} />);

    act(() => host.emit({ type: "reasoning_started", reasoningId: "reasoning-1" }));
    expect(screen.getByText("考えています")).toBeVisible();

    act(() => {
      host.emit({
        type: "reasoning_summary_delta",
        reasoningId: "reasoning-1",
        delta: "関連箇所を確認します。",
      });
      host.emit({
        type: "reasoning_complete",
        reasoningId: "reasoning-1",
        text: "関連箇所を確認しました。",
      });
    });

    const reasoning = screen.getByTestId("agent-reasoning");
    expect(reasoning).toHaveTextContent("関連箇所を確認しました。");
    expect(screen.queryByText("既存パターンに合わせます。")).not.toBeInTheDocument();

    act(() => {
      host.emit({
        type: "reasoning_complete",
        reasoningId: "reasoning-1",
        text: "関連箇所を確認しました。\n\n既存パターンに合わせます。",
      });
    });
    await user.click(screen.getByRole("button", { name: "思考過程を展開" }));
    expect(screen.getByText("既存パターンに合わせます。")).toBeVisible();
    expect(screen.getAllByTestId("agent-reasoning")).toHaveLength(1);
  });

  it("ツールの進捗を一行表示し、展開すると引数と結果を表示する", async () => {
    const host = fakeHost();
    const user = userEvent.setup();
    render(<AgentPanel api={host.api} />);

    act(() => {
      host.emit({
        type: "activity",
        activityId: "call-1",
        activityType: "mcpToolCall",
        status: "started",
        title: "namespace一覧を確認",
        detail: {
          server: "daibase",
          tool: "list_namespaces",
          arguments: '{\n  "includeHidden": false\n}',
        },
      });
      host.emit({
        type: "activity",
        activityId: "call-1",
        activityType: "mcpToolCall",
        status: "started",
        title: "namespace一覧を確認しています",
      });
      host.emit({
        type: "activity",
        activityId: "call-1",
        activityType: "mcpToolCall",
        status: "completed",
        title: "namespace一覧を確認しました",
        detail: { result: "Work\nArchive" },
      });
    });

    expect(screen.getByText("namespace一覧を確認しました")).toBeVisible();
    expect(screen.queryByText("includeHidden")).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "namespace一覧を確認しました の詳細を展開" }),
    );
    expect(screen.getByText("daibase / list_namespaces")).toBeVisible();
    expect(screen.getByText(/includeHidden/)).toBeVisible();
    expect(screen.getByText(/Work\s+Archive/)).toBeVisible();
  });

  it("コマンドのストリーミング出力を同じ詳細へ追記する", async () => {
    const host = fakeHost();
    const user = userEvent.setup();
    render(<AgentPanel api={host.api} />);

    act(() => {
      host.emit({
        type: "activity",
        activityId: "command-1",
        activityType: "commandExecution",
        status: "started",
        title: "テストを実行しています",
        detail: { command: "pnpm test", cwd: "/tmp/Work" },
      });
      host.emit({
        type: "activity_output_delta",
        activityId: "command-1",
        delta: "PASS AgentPanel\n",
      });
    });

    await user.click(screen.getByRole("button", { name: "テストを実行しています の詳細を展開" }));
    expect(screen.getByText("pnpm test")).toBeVisible();
    expect(screen.getByText(/PASS AgentPanel/)).toBeVisible();
  });

  it("Markdown表に見やすい罫線とヘッダー背景を適用する", () => {
    const host = fakeHost();
    render(<AgentPanel api={host.api} />);

    act(() => {
      host.emit({
        type: "assistant_complete",
        messageId: "message-1",
        text: "| 名前 | 件数 |\n| --- | ---: |\n| Main | 3 |",
      });
    });

    expect(screen.getByTestId("assistant-markdown")).toHaveStyle({ overflowX: "auto" });
    expect(screen.getByRole("table")).toHaveStyle({ borderCollapse: "collapse" });
    expect(screen.getByRole("columnheader", { name: "名前" })).toHaveStyle({
      backgroundColor: "#f6f8fa",
      border: "1px solid #8c959f",
    });
    expect(screen.getByRole("cell", { name: "Main" })).toHaveStyle({
      border: "1px solid #8c959f",
    });
  });

  it("メッセージ更新時に会話の末尾へスクロールする", () => {
    const host = fakeHost();
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(<AgentPanel api={host.api} />);
    scrollIntoView.mockClear();

    act(() => {
      host.emit({ type: "assistant_delta", messageId: "message-1", delta: "回答" });
    });

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "end" });
  });

  it("入力UIをパネル下部の固定領域にする", () => {
    const host = fakeHost();
    render(<AgentPanel api={host.api} />);

    expect(screen.getByTestId("agent-panel")).toHaveStyle({ height: "100%" });
    expect(screen.getByTestId("agent-conversation")).toHaveStyle({ overflowY: "auto" });
    expect(screen.getByTestId("agent-composer")).toHaveStyle({ flexShrink: "0" });
    expect(screen.getByTestId("agent-runtime-status")).toHaveTextContent("起動中");
  });

  it("Shift+Enterで送信し、通常EnterとIME確定Enterでは送信しない", async () => {
    const host = fakeHost();
    const user = userEvent.setup();
    render(<AgentPanel api={host.api} />);
    const input = screen.getByRole("textbox", { name: "エージェントへの依頼" });
    await user.type(input, "一行目");
    host.send.mockClear();

    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true, isComposing: true });
    expect(host.send).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(host.send).toHaveBeenCalledWith(
      expect.objectContaining({ type: "prompt", prompt: "一行目" }),
    );
  });
});

function fakeHost() {
  const messageListeners = new Set<(message: unknown) => void>();
  const context: PluginPanelContext = {
    namespaceName: "Work",
    location: "Work:Main.md",
    workspace: "/tmp/Work",
    mcpUrl: "http://127.0.0.1:17620/mcp",
    view: { pluginId: "dev.daibase.ai-agent", contributionId: "agent" },
  };
  const send = vi.fn();
  const open = vi.fn();
  const api: DaibasePluginApi = {
    context: {
      get: () => context,
      onChange: (listener) => {
        listener(context);
        return () => undefined;
      },
    },
    runtime: {
      send,
      onMessage: (listener) => {
        messageListeners.add(listener);
        return () => messageListeners.delete(listener);
      },
      onExit: () => () => undefined,
    },
    external: { open },
  };
  return {
    api,
    emit: (message: unknown) => messageListeners.forEach((listener) => listener(message)),
    open,
    send,
  };
}
