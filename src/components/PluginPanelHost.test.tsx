import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  ExtensionRuntimeExitEvent,
  ExtensionRuntimeOutputEvent,
  InstalledPluginSummary,
} from "../api/tauriCommands";

const outputListeners = new Set<(event: { payload: ExtensionRuntimeOutputEvent }) => void>();
const exitListeners = new Set<(event: { payload: ExtensionRuntimeExitEvent }) => void>();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, listener: (event: never) => void) => {
    const listeners = name === "extension-runtime:output" ? outputListeners : exitListeners;
    listeners.add(listener as never);
    return () => listeners.delete(listener as never);
  }),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

vi.mock("../api/tauriCommands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/tauriCommands")>()),
  resolvePluginView: vi.fn(),
  sendExtensionRuntimeMessage: vi.fn(),
  startPluginRuntime: vi.fn(),
  stopExtensionRuntime: vi.fn(),
}));

const api = await import("../api/tauriCommands");
const { PluginPanelHost } = await import("./PluginPanelHost");

describe("PluginPanelHost", () => {
  afterEach(() => {
    cleanup();
    outputListeners.clear();
    exitListeners.clear();
    vi.clearAllMocks();
  });

  it("manifestで指定されたviewとruntimeを起動する", async () => {
    vi.mocked(api.resolvePluginView).mockResolvedValue({
      path: "/plugin/index.html",
      html: "<main />",
    });
    vi.mocked(api.startPluginRuntime).mockResolvedValue({ id: "runtime-1", entry: "agent" });

    render(
      <PluginPanelHost
        context={{ location: "Work:Main.md", namespaceName: "Work" }}
        contribution={panelContribution()}
        plugin={plugin()}
        workspace="/tmp/Work"
      />,
    );

    expect(await screen.findByTitle("AI Agent")).toHaveAttribute("sandbox", "allow-scripts");
    expect(api.resolvePluginView).toHaveBeenCalledWith("dev.daibase.ai-agent", "agent");
    expect(api.startPluginRuntime).toHaveBeenCalledWith("dev.daibase.ai-agent", "agent");
  });

  it("runtime出力をplugin iframeへ転送する", async () => {
    vi.mocked(api.resolvePluginView).mockResolvedValue({
      path: "/plugin/index.html",
      html: "<main />",
    });
    vi.mocked(api.startPluginRuntime).mockResolvedValue({ id: "runtime-1", entry: "agent" });
    render(
      <PluginPanelHost
        context={{ location: null, namespaceName: "Work" }}
        contribution={panelContribution()}
        plugin={plugin()}
        workspace="/tmp/Work"
      />,
    );
    const frame = await screen.findByTitle<HTMLIFrameElement>("AI Agent");
    const postMessage = vi.spyOn(frame.contentWindow!, "postMessage");

    act(() => {
      outputListeners.forEach((listener) =>
        listener({
          payload: { runtime_id: "runtime-1", stream: "stdout", payload: { type: "ready" } },
        }),
      );
    });

    await waitFor(() =>
      expect(postMessage).toHaveBeenCalledWith(
        { type: "daibase:runtime-message", payload: { type: "ready" } },
        "*",
      ),
    );
  });
});

function panelContribution() {
  return {
    kind: "panelView" as const,
    id: "agent",
    name: "AI Agent",
    view: { kind: "custom" as const, entry: "ui/dist/index.html" },
    runtime: "agent",
  };
}

function plugin(): InstalledPluginSummary {
  return {
    id: "dev.daibase.ai-agent",
    name: "AI Agent",
    version: "0.1.0",
    description: "Agent",
    enabled: true,
    load_error: null,
    source: { kind: "bundled", path: "/plugin" },
    manifest: {
      schemaVersion: 2,
      id: "dev.daibase.ai-agent",
      name: "AI Agent",
      version: "0.1.0",
      description: "Agent",
      main: "",
      runtimes: { agent: { kind: "python", entry: "agent.py", protocolVersion: 1 } },
      contributions: [panelContribution()],
      permissions: ["runtime-python", "external-url-open"],
    },
  };
}
