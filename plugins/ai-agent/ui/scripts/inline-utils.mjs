export function escapeInlineScript(script) {
  return script.replaceAll("</script", String.raw`<\/script`);
}

export function replaceLiteral(source, target, replacement) {
  return source.replace(target, () => replacement);
}
