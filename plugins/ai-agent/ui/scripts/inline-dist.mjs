import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const uiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const assetsRoot = resolve(uiRoot, "dist-assets");
const outputRoot = resolve(uiRoot, "dist");
let html = await readFile(resolve(assetsRoot, "index.html"), "utf8");

for (const match of [...html.matchAll(/<link rel="stylesheet" crossorigin href="([^"]+)">/g)]) {
  const css = await readFile(resolve(assetsRoot, `.${match[1]}`), "utf8");
  html = html.replace(match[0], `<style>${css}</style>`);
}

for (const match of [
  ...html.matchAll(/<script type="module" crossorigin src="([^"]+)"><\/script>/g),
]) {
  const script = await readFile(resolve(assetsRoot, `.${match[1]}`), "utf8");
  html = html.replace(match[0], `<script type="module">${script}</script>`);
}

await rm(outputRoot, { force: true, recursive: true });
await mkdir(outputRoot, { recursive: true });
await writeFile(resolve(outputRoot, "index.html"), html);
await rm(assetsRoot, { force: true, recursive: true });
