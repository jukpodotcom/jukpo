/**
 * Code as a fenced block of the renderer's Markdown, so it is drawn highlighted by the one code
 * renderer (Prose). The fence is longer than any run of backticks inside the code, so what the
 * learner wrote can never close it early; an unknown language is drawn plain.
 */
export function fenced(code: string, language: string): string {
  const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${/^[a-z0-9+#.-]*$/.test(language) ? language : ""}\n${code}\n${fence}`;
}
