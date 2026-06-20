import { Alert, CircularProgress, Stack, Typography } from "@mui/material";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  type ExtensionRuntimeExitEvent,
  type ExtensionRuntimeOutputEvent,
  type InstalledPluginSummary,
  type PluginContribution,
  resolvePluginView,
  sendExtensionRuntimeMessage,
  startPluginRuntime,
  stopExtensionRuntime,
} from "../api/tauriCommands";
import { injectPluginPanelApi } from "../lib/pluginPanelFrame";

type PanelContribution = Extract<PluginContribution, { kind: "panelView" }>;

export function PluginPanelHost({
  context,
  contribution,
  plugin,
  workspace,
}: {
  context: { namespaceName: string | null; location: string | null };
  contribution: PanelContribution;
  plugin: InstalledPluginSummary;
  workspace: string;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const runtimeIdRef = useRef<string | null>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const frameHtml = useMemo(() => (html ? injectPluginPanelApi(html) : undefined), [html]);

  useEffect(() => {
    let mounted = true;
    let startedRuntimeId: string | null = null;
    let outputUnlisten: (() => void) | undefined;
    let exitUnlisten: (() => void) | undefined;

    void listen<ExtensionRuntimeOutputEvent>("extension-runtime:output", (event) => {
      if (event.payload.runtime_id !== runtimeIdRef.current) return;
      iframeRef.current?.contentWindow?.postMessage(
        { type: "daibase:runtime-message", payload: event.payload.payload },
        "*",
      );
    }).then((unlisten) => {
      if (!mounted) unlisten();
      else outputUnlisten = unlisten;
    });

    void listen<ExtensionRuntimeExitEvent>("extension-runtime:exit", (event) => {
      if (event.payload.runtime_id !== runtimeIdRef.current) return;
      iframeRef.current?.contentWindow?.postMessage(
        { type: "daibase:runtime-exit", code: event.payload.code },
        "*",
      );
    }).then((unlisten) => {
      if (!mounted) unlisten();
      else exitUnlisten = unlisten;
    });

    void resolvePluginView(plugin.id, contribution.id)
      .then(async (view) => {
        const runtime = await startPluginRuntime(plugin.id, contribution.runtime);
        if (!mounted) {
          void stopExtensionRuntime(runtime.id);
          return;
        }
        startedRuntimeId = runtime.id;
        runtimeIdRef.current = runtime.id;
        setHtml(view.html);
      })
      .catch((caught) => {
        if (mounted) setError(String(caught));
      });

    return () => {
      mounted = false;
      outputUnlisten?.();
      exitUnlisten?.();
      runtimeIdRef.current = null;
      if (startedRuntimeId) void stopExtensionRuntime(startedRuntimeId);
    };
  }, [contribution.id, contribution.runtime, plugin.id]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow || !event.data) return;
      if (event.data.type === "daibase:runtime-send" && runtimeIdRef.current) {
        void sendExtensionRuntimeMessage(runtimeIdRef.current, event.data.message).catch((caught) =>
          setError(String(caught)),
        );
      }
      if (event.data.type === "daibase:external-open") {
        if (!plugin.manifest.permissions.includes("external-url-open")) {
          setError("external-url-open permission が必要です。");
          return;
        }
        void openUrl(String(event.data.url)).catch((caught) => setError(String(caught)));
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [plugin.manifest.permissions]);

  const postContext = () => {
    iframeRef.current?.contentWindow?.postMessage(
      {
        type: "daibase:render",
        context: {
          namespaceName: context.namespaceName,
          location: context.location,
          workspace,
          mcpUrl: "http://127.0.0.1:17620/mcp",
          view: { pluginId: plugin.id, contributionId: contribution.id },
        },
      },
      "*",
    );
  };

  useEffect(postContext, [
    context.location,
    context.namespaceName,
    contribution.id,
    plugin.id,
    workspace,
  ]);

  if (error) return <Alert severity="error">プラグインを読み込めません: {error}</Alert>;
  if (!frameHtml) {
    return (
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", p: 2 }}>
        <CircularProgress size={16} />
        <Typography color="text.secondary" variant="body2">
          プラグインを読み込み中
        </Typography>
      </Stack>
    );
  }

  return (
    <iframe
      ref={iframeRef}
      sandbox="allow-scripts"
      srcDoc={frameHtml}
      title={contribution.name}
      onLoad={postContext}
      style={{ border: 0, display: "block", height: "100%", width: "100%" }}
    />
  );
}
