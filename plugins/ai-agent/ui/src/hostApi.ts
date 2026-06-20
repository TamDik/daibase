export type PluginPanelContext = {
  namespaceName: string | null;
  location: string | null;
  workspace: string;
  mcpUrl: string;
  view: {
    pluginId: string;
    contributionId: string;
  };
};

export type DaibasePluginApi = {
  context: {
    get(): PluginPanelContext | null;
    onChange(listener: (context: PluginPanelContext) => void): () => void;
  };
  runtime: {
    send(message: unknown): void;
    onMessage(listener: (message: unknown) => void): () => void;
    onExit(listener: (code: number | null) => void): () => void;
  };
  external: {
    open(url: string): void;
  };
};

declare global {
  interface Window {
    daibase: DaibasePluginApi;
  }
}
