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
    expect(screen.getByText("Codex: user@example.com (Plus)")).toBeInTheDocument();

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

  it("アカウント操作を会話リストの先頭に表示し、送信ボタンは表示しない", () => {
    const host = fakeHost();
    render(<AgentPanel api={host.api} />);

    const conversation = screen.getByTestId("agent-conversation");
    const account = screen.getByTestId("agent-account");
    expect(conversation.firstElementChild?.firstElementChild).toBe(account);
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

  it("reasoning summaryを常に表示してストリーミング更新する", () => {
    const host = fakeHost();
    render(<AgentPanel api={host.api} />);

    act(() => host.emit({ type: "reasoning_started", reasoningId: "reasoning-1" }));
    expect(screen.getByText("reasoning")).toBeVisible();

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
    expect(reasoning.querySelector("details")).not.toBeInTheDocument();
    expect(screen.getByText("関連箇所を確認しました。")).toBeVisible();
    expect(screen.queryByText("reasoning")).not.toBeInTheDocument();
    expect(screen.queryByText("考え方")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("agent-reasoning")).toHaveLength(1);
  });

  it("MCPの進捗メッセージを完了後も表示する", () => {
    const host = fakeHost();
    render(<AgentPanel api={host.api} />);

    act(() => {
      host.emit({
        type: "activity",
        activityId: "call-1",
        status: "started",
        label: "daibase: list_namespaces",
      });
      host.emit({
        type: "activity",
        activityId: "call-1",
        status: "started",
        label: "namespace一覧を確認しています",
      });
      host.emit({
        type: "activity",
        activityId: "call-1",
        status: "completed",
      });
    });

    expect(screen.getByText("namespace一覧を確認しています")).toBeVisible();
    expect(screen.queryByText("daibase: list_namespaces")).not.toBeInTheDocument();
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
