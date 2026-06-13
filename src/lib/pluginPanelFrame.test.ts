import { describe, expect, it } from "vitest";

import { injectPluginPanelApi } from "./pluginPanelFrame";

describe("injectPluginPanelApi", () => {
  it("plugin runtime APIをHTMLへ注入する", () => {
    const html = injectPluginPanelApi("<html><head></head><body>Agent</body></html>");

    expect(html).toContain("window.daibase");
    expect(html).toContain("daibase:runtime-send");
    expect(html).toContain("daibase:external-open");
    expect(html.indexOf("window.daibase")).toBeLessThan(html.indexOf("</head>"));
  });
});
