import assert from "node:assert/strict";
import test from "node:test";

import { escapeInlineScript, replaceLiteral } from "./inline-utils.mjs";

test("インラインscriptを途中で閉じる文字列をエスケープする", () => {
  const script = 'const markup = "</script><main>text</main>";';

  const escaped = escapeInlineScript(script);

  assert.equal(escaped, String.raw`const markup = "<\/script><main>text</main>";`);
  assert.equal(escaped.includes("</script"), false);
});

test("バンドル内の置換パターンを文字列として保持する", () => {
  const html = '<script src="app.js"></script><main>body</main>';
  const script = "const marker = '$`';";

  const inlined = replaceLiteral(
    html,
    '<script src="app.js"></script>',
    `<script>${script}</script>`,
  );

  assert.equal(inlined, `<script>${script}</script><main>body</main>`);
});
