import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ExtensionRuntimeOutputEvent } from "../api/tauriCommands";

let outputListener: ((event: { payload: ExtensionRuntimeOutputEvent }) => void) | null = null;
let exitListener:
  | ((event: { payload: { runtime_id: string; code: number | null } }) => void)
  | null = null;

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((eventName, callback) => {
    if (eventName === "extension-runtime:output") outputListener = callback;
    if (eventName === "extension-runtime:exit") exitListener = callback;
    return Promise.resolve(vi.fn());
  }),
}));

vi.mock("../api/tauriCommands", () => ({
  sendExtensionRuntimeMessage: vi.fn(),
  startExtensionRuntime: vi.fn(),
  stopExtensionRuntime: vi.fn(),
}));

const api = await import("../api/tauriCommands");
const { AgentPanel } = await import("./AgentPanel");

describe("AgentPanel", () => {
  afterEach(() => {
    cleanup();
    outputListener = null;
    exitListener = null;
    vi.mocked(api.sendExtensionRuntimeMessage).mockReset();
    vi.mocked(api.startExtensionRuntime).mockReset();
    vi.mocked(api.stopExtensionRuntime).mockReset();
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
    act(() => {
      outputListener?.({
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

  it("Codex の回答と作業状態を表示する", async () => {
    vi.mocked(api.startExtensionRuntime).mockResolvedValue({
      id: "runtime-1",
      entry: "ai-agent/agent.py",
    });
    render(<AgentPanel context={{ location: null, namespaceName: null }} workspace="/tmp/work" />);
    await waitFor(() => expect(api.startExtensionRuntime).toHaveBeenCalled());
    await act(async () => undefined);

    act(() => {
      outputListener?.({
        payload: {
          runtime_id: "runtime-1",
          stream: "stdout",
          payload: { type: "activity", status: "started", label: "mcp tool call" },
        },
      });
      outputListener?.({
        payload: {
          runtime_id: "runtime-1",
          stream: "stdout",
          payload: { type: "assistant", text: "更新しました。" },
        },
      });
    });

    expect(await screen.findByText("mcp tool call")).toBeInTheDocument();
    expect(screen.getByText("更新しました。")).toBeInTheDocument();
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
      outputListener?.({
        payload: {
          runtime_id: "runtime-1",
          stream: "stdout",
          payload: { type: "status", status: "running" },
        },
      });
      exitListener?.({ payload: { runtime_id: "runtime-1", code: 1 } });
    });

    expect(screen.getByText("エージェントプロセスが終了しました。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "送信" })).not.toHaveTextContent("送信中");
  });
});
