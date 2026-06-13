const bridgeScript = String.raw`<script>
(() => {
  const runtimeListeners = new Set();
  const exitListeners = new Set();
  const contextListeners = new Set();
  let currentContext = null;

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (!message || typeof message !== "object") return;
    if (message.type === "daibase:render") {
      currentContext = message.context;
      contextListeners.forEach((listener) => listener(currentContext));
    }
    if (message.type === "daibase:runtime-message") {
      runtimeListeners.forEach((listener) => listener(message.payload));
    }
    if (message.type === "daibase:runtime-exit") {
      exitListeners.forEach((listener) => listener(message.code));
    }
  });

  window.daibase = Object.freeze({
    context: {
      get: () => currentContext,
      onChange: (listener) => {
        contextListeners.add(listener);
        if (currentContext) listener(currentContext);
        return () => contextListeners.delete(listener);
      },
    },
    runtime: {
      send: (message) => parent.postMessage({ type: "daibase:runtime-send", message }, "*"),
      onMessage: (listener) => {
        runtimeListeners.add(listener);
        return () => runtimeListeners.delete(listener);
      },
      onExit: (listener) => {
        exitListeners.add(listener);
        return () => exitListeners.delete(listener);
      },
    },
    external: {
      open: (url) => parent.postMessage({ type: "daibase:external-open", url }, "*"),
    },
  });
})();
</script>`;

export function injectPluginPanelApi(html: string) {
  if (html.includes("</head>")) {
    return html.replace("</head>", `${bridgeScript}</head>`);
  }
  return `${bridgeScript}${html}`;
}
