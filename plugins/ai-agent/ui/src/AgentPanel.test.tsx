import { act, cleanup, render, screen } from "@testing-library/react";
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
    await user.type(screen.getByRole("textbox", { name: "エージェントへの依頼" }), "要約して");
    await user.click(screen.getByRole("button", { name: "送信" }));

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

  it("入力UIをパネル下部の固定領域にする", () => {
    const host = fakeHost();
    render(<AgentPanel api={host.api} />);

    expect(screen.getByTestId("agent-panel")).toHaveStyle({ height: "100%" });
    expect(screen.getByTestId("agent-conversation")).toHaveStyle({ overflowY: "auto" });
    expect(screen.getByTestId("agent-composer")).toHaveStyle({ flexShrink: "0" });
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
