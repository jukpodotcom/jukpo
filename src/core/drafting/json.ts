/**
 * Reading JSON out of a model's reply: whole once it has ended, and in part while it is still being written.
 *
 * Hides that a streamed reply is not yet JSON (it ends mid-string or mid-key) and that a model sometimes wraps its
 * answer in a code fence or a sentence.
 *
 * Callers may rely on: neither function throws or checks the shape; `partialJson` never has a key whose value has not
 * started. A partial value is only for showing: the reply is read whole, and validated, before anything is written.
 */

/** The whole text as JSON, or the first `{` to the last `}`. `undefined` if there is none. */
export function findJson(text: string): unknown {
  const whole = tryParse(text.trim());
  if (whole !== undefined) return whole;
  const from = text.indexOf("{");
  const to = text.lastIndexOf("}");
  return from >= 0 && to > from ? tryParse(text.slice(from, to + 1)) : undefined;
}

/** The value a reply has said so far, with open strings, lists and objects closed; `undefined` before an object. */
export function partialJson(text: string): unknown {
  const from = text.indexOf("{");
  if (from < 0) return undefined;
  return tryParse(repair(text.slice(from)));
}

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

interface Open {
  readonly kind: "{" | "[";
  expectKey: boolean;
  keyStart: number;
}

function repair(text: string): string {
  const stack: Open[] = [];
  let inString = false;
  let isKey = false;
  let escape = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    const top = stack[stack.length - 1];
    if (inString) {
      if (escape) escape = false;
      else if (c === "\\") escape = true;
      else if (c === '"') {
        inString = false;
        if (isKey && top) top.expectKey = false;
      }
      continue;
    }
    if (c === '"') {
      inString = true;
      isKey = top?.kind === "{" && top.expectKey;
      if (isKey && top) top.keyStart = i;
    } else if (c === "{" || c === "[") stack.push({ kind: c, expectKey: c === "{", keyStart: i });
    else if (c === "}" || c === "]") stack.pop();
    else if (c === "," && top?.kind === "{") top.expectKey = true;
  }

  let body = text;
  if (inString) {
    const top = stack[stack.length - 1];
    if (isKey && top) body = text.slice(0, top.keyStart);
    else {
      body = text.slice(0, escape ? text.length - 1 : text.length).replace(/\\u[0-9a-fA-F]{0,3}$/, "");
      body += '"';
    }
  } else {
    // A bare word at the end (a number, true, null) is only known once something follows it.
    body = body.replace(/[^\s,:[\]{}"]+$/, "");
  }

  for (;;) {
    const trimmed = body.replace(/\s+$/, "");
    const top = stack[stack.length - 1];
    if (trimmed.endsWith(",")) body = trimmed.slice(0, -1);
    else if (trimmed.endsWith(":") && top) body = trimmed.slice(0, top.keyStart);
    else if (top?.kind === "{" && top.expectKey === false && endsWithKey(trimmed, top.keyStart))
      body = trimmed.slice(0, top.keyStart);
    else {
      body = trimmed;
      break;
    }
  }
  return (
    body +
    [...stack]
      .reverse()
      .map((o) => (o.kind === "{" ? "}" : "]"))
      .join("")
  );
}

function endsWithKey(text: string, keyStart: number): boolean {
  return keyStart < text.length && text[keyStart] === '"' && /^"(?:[^"\\]|\\.)*"$/.test(text.slice(keyStart));
}
