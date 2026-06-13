import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ExtensionRuntimeOutputEvent } from "../api/tauriCommands";

const outputListeners = new Set<(event: { payload: ExtensionRuntimeOutputEvent }) => void>();
const exitListeners = new Set<
  (event: { payload: { runtime_id: string; code: number | null } }) => void
>();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((eventName, callback) => {
    const listeners = eventName === "extension-runtime:output" ? outputListeners : exitListeners;
    listeners.add(callback);
    return Promise.resolve(() => listeners.delete(callback));
  }),
}));

vi.mock("../api/tauriCommands", () => ({
  sendExtensionRuntimeMessage: vi.fn(),
  startExtensionRuntime: vi.fn(),
  stopExtensionRuntime: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

const api = await import("../api/tauriCommands");
const opener = await import("@tauri-apps/plugin-opener");
const { AgentPanel } = await import("./AgentPanel");

describe("AgentPanel", () => {
  afterEach(() => {
    cleanup();
    outputListeners.clear();
    exitListeners.clear();
    vi.mocked(api.sendExtensionRuntimeMessage).mockReset();
    vi.mocked(api.startExtensionRuntime).mockReset();
    vi.mocked(api.stopExtensionRuntime).mockReset();
    vi.mocked(opener.openUrl).mockReset();
  });

  it("Python runtime に現在のコンテキストと依頼を送る", async () => {
    vi.mocked(api.startExtensionRuntime).mockResolvedValue({
      id: "runtime-1",
      entry: "ai-agent/agent.py",
    });
    const user = userEvent.setup();

    render(
      <AgentPanel
        context={{ location: "Work:Main.md", namespaceName: "Work" }}
        workspace="/tmp/work"
      />,
    );
    await waitFor(() => expect(api.startExtensionRuntime).toHaveBeenCalled());
    await act(async () => undefined);
    expect(api.sendExtensionRuntimeMessage).toHaveBeenCalledWith("runtime-1", {
      type: "configure",
      workspace: "/tmp/work",
    });
    act(() => {
      emitOutput({
        payload: { runtime_id: "runtime-1", stream: "stdout", payload: { type: "ready" } },
      });
    });

    await user.type(screen.getByRole("textbox", { name: "エージェントへの依頼" }), "要約して");
    await user.click(screen.getByRole("button", { name: "送信" }));

    expect(api.sendExtensionRuntimeMessage).toHaveBeenCalledWith("runtime-1", {
      type: "prompt",
      prompt: "要約して",
      workspace: "/tmp/work",
      mcpUrl: "http://127.0.0.1:17620/mcp",
      context: { location: "Work:Main.md", namespaceName: "Work" },
    });
    expect(screen.getByText("要約して")).toBeInTheDocument();
  });

  it("Codex の利用アカウントを表示する", async () => {
    vi.mocked(api.startExtensionRuntime).mockResolvedValue({
      id: "runtime-1",
      entry: "ai-agent/agent.py",
    });
    render(<AgentPanel context={{ location: null, namespaceName: null }} workspace="/tmp/work" />);
    await waitFor(() => expect(api.startExtensionRuntime).toHaveBeenCalled());
    await act(async () => undefined);

    act(() => {
      emitOutput({
        payload: {
          runtime_id: "runtime-1",
          stream: "stdout",
          payload: {
            type: "account",
            authType: "chatgpt",
            email: "user@example.com",
            plan: "plus",
          },
        },
      });
    });

    expect(screen.getByText("Codex: user@example.com (Plus)")).toBeInTheDocument();
  });

  it("Codex アカウントを切り替えて認証 URL を開く", async () => {
    vi.mocked(api.startExtensionRuntime).mockResolvedValue({
      id: "runtime-1",
      entry: "ai-agent/agent.py",
    });
    vi.mocked(opener.openUrl).mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<AgentPanel context={{ location: null, namespaceName: null }} workspace="/tmp/work" />);
    await waitFor(() => expect(api.startExtensionRuntime).toHaveBeenCalled());
    await act(async () => undefined);

    await user.click(screen.getByRole("button", { name: "Codex アカウントを切り替え" }));

    expect(api.sendExtensionRuntimeMessage).toHaveBeenCalledWith("runtime-1", {
      type: "account_switch",
    });

    act(() => {
      emitOutput({
        payload: {
          runtime_id: "runtime-1",
          stream: "stdout",
          payload: {
            type: "account_login_started",
            loginId: "login-1",
            authUrl: "https://auth.openai.com/",
          },
        },
      });
    });

    expect(opener.openUrl).toHaveBeenCalledWith("https://auth.openai.com/");
    expect(screen.getByText("ブラウザで Codex にログインしてください。")).toBeInTheDocument();

    vi.mocked(opener.openUrl).mockClear();
    await user.click(screen.getByRole("button", { name: "Codex ログインを再度開く" }));

    expect(opener.openUrl).toHaveBeenCalledWith("https://auth.openai.com/");
  });

  it("OpenAI 管理外の認証 URL は開かない", async () => {
    vi.mocked(api.startExtensionRuntime).mockResolvedValue({
      id: "runtime-1",
      entry: "ai-agent/agent.py",
    });
    render(<AgentPanel context={{ location: null, namespaceName: null }} workspace="/tmp/work" />);
    await waitFor(() => expect(api.startExtensionRuntime).toHaveBeenCalled());
    await act(async () => undefined);

    act(() => {
      emitOutput({
        payload: {
          runtime_id: "runtime-1",
          stream: "stdout",
          payload: {
            type: "account_login_started",
            loginId: "login-1",
            authUrl: "https://example.com/login",
          },
        },
      });
    });

    expect(opener.openUrl).not.toHaveBeenCalled();
    expect(screen.getByText("Codex から安全でない認証 URL が返されました。")).toBeInTheDocument();
  });

  it("Codex の回答と作業状態を表示する", async () => {
    vi.mocked(api.startExtensionRuntime).mockResolvedValue({
      id: "runtime-1",
      entry: "ai-agent/agent.py",
    });
    render(<AgentPanel context={{ location: null, namespaceName: null }} workspace="/tmp/work" />);
    await waitFor(() => expect(api.startExtensionRuntime).toHaveBeenCalled());
    await act(async () => undefined);

    act(() => {
      emitOutput({
        payload: {
          runtime_id: "runtime-1",
          stream: "stdout",
          payload: {
            type: "activity",
            activityId: "call-1",
            status: "started",
            label: "mcp tool call",
          },
        },
      });
      emitOutput({
        payload: {
          runtime_id: "runtime-1",
          stream: "stdout",
          payload: {
            type: "activity",
            activityId: "call-1",
            status: "completed",
            label: "mcp tool call",
          },
        },
      });
      emitOutput({
        payload: {
          runtime_id: "runtime-1",
          stream: "stdout",
          payload: { type: "assistant_delta", messageId: "message-1", delta: "更新" },
        },
      });
      emitOutput({
        payload: {
          runtime_id: "runtime-1",
          stream: "stdout",
          payload: { type: "assistant_delta", messageId: "message-1", delta: "しました。" },
        },
      });
      emitOutput({
        payload: {
          runtime_id: "runtime-1",
          stream: "stdout",
          payload: {
            type: "assistant_complete",
            messageId: "message-1",
            text: "更新しました。",
          },
        },
      });
    });

    expect(await screen.findByText("mcp tool call")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByText("更新しました。")).toBeInTheDocument();
    expect(screen.getAllByText("更新しました。")).toHaveLength(1);
  });

  it("ターン終了時に未完了の activity spinner を停止する", async () => {
    vi.mocked(api.startExtensionRuntime).mockResolvedValue({
      id: "runtime-1",
      entry: "ai-agent/agent.py",
    });
    render(<AgentPanel context={{ location: null, namespaceName: null }} workspace="/tmp/work" />);
    await waitFor(() => expect(api.startExtensionRuntime).toHaveBeenCalled());
    await act(async () => undefined);

    act(() => {
      emitOutput({
        payload: {
          runtime_id: "runtime-1",
          stream: "stdout",
          payload: {
            type: "activity",
            activityId: "call-1",
            status: "started",
            label: "mcp tool call",
          },
        },
      });
      emitOutput({
        payload: {
          runtime_id: "runtime-1",
          stream: "stdout",
          payload: { type: "status", status: "idle" },
        },
      });
    });

    expect(screen.getByText("mcp tool call")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("StrictMode でも同じ runtime event を一度だけ表示する", async () => {
    vi.mocked(api.startExtensionRuntime)
      .mockResolvedValueOnce({ id: "runtime-stale", entry: "ai-agent/agent.py" })
      .mockResolvedValueOnce({ id: "runtime-1", entry: "ai-agent/agent.py" });

    render(
      <StrictMode>
        <AgentPanel context={{ location: null, namespaceName: null }} workspace="/tmp/work" />
      </StrictMode>,
    );
    await waitFor(() => expect(api.startExtensionRuntime).toHaveBeenCalledTimes(2));
    await act(async () => undefined);

    act(() => {
      emitOutput({
        payload: {
          runtime_id: "runtime-1",
          stream: "stdout",
          payload: {
            type: "assistant_complete",
            messageId: "message-1",
            text: "一度だけ表示",
          },
        },
      });
    });

    expect(screen.getAllByText("一度だけ表示")).toHaveLength(1);
  });

  it("runtime が終了した場合は送信中を解除してエラーを表示する", async () => {
    vi.mocked(api.startExtensionRuntime).mockResolvedValue({
      id: "runtime-1",
      entry: "ai-agent/agent.py",
    });
    render(<AgentPanel context={{ location: null, namespaceName: null }} workspace="/tmp/work" />);
    await waitFor(() => expect(api.startExtensionRuntime).toHaveBeenCalled());
    await act(async () => undefined);

    act(() => {
      emitOutput({
        payload: {
          runtime_id: "runtime-1",
          stream: "stdout",
          payload: { type: "status", status: "running" },
        },
      });
      emitExit({ payload: { runtime_id: "runtime-1", code: 1 } });
    });

    expect(screen.getByText("エージェントプロセスが終了しました。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "送信" })).not.toHaveTextContent("送信中");
  });
});

function emitOutput(event: { payload: ExtensionRuntimeOutputEvent }) {
  for (const listener of [...outputListeners]) listener(event);
}

function emitExit(event: { payload: { runtime_id: string; code: number | null } }) {
  for (const listener of [...exitListeners]) listener(event);
}
