/**
 * Reading JSON out of a model's reply: whole, once it has ended, and in part,
 * while it is still being written.
 *
 * Hides: that a reply streamed so far is not JSON (it ends mid-string,
 * mid-key, after a comma), that a model sometimes wraps its answer in a code
 * fence or a sentence, and that a string is only a preview until its closing
 * quote has come.
 *
 * What a caller may rely on: neither function throws; `partialJson` gives the
 * value as far as it is known (never a key whose value has not started, so an
 * object only ever has what it has said), or `undefined` when nothing is known
 * yet; and neither checks anything about the shape. A partial value is only
 * ever for showing: the reply is read whole, and validated, by its own schema
 * (schema.ts) before anything is written.
 */

/**
 * The JSON value in a finished reply: the whole text, or the first `{` to the last `}` (a fence or a sentence around it
 * is ignored). `undefined` if there is none.
 */
export function findJson(text: string): unknown {
  const whole = tryParse(text.trim());
  if (whole !== undefined) return whole;
  const from = text.indexOf("{");
  const to = text.lastIndexOf("}");
  return from >= 0 && to > from ? tryParse(text.slice(from, to + 1)) : undefined;
}

/**
 * The JSON value a reply has said so far, with every open string, list and object closed; `undefined` if it has not
 * begun an object yet.
 */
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
  /** In an object: the next string is a key. */
  expectKey: boolean;
  /** Where the key now being written or just written began. */
  keyStart: number;
}

/** `text` (which starts at a `{`) cut back to something that can be closed, and closed. */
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
      // A value being written: shown as far as it goes, without a half escape.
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

/** The text ends with the object's current key and nothing after it (no colon yet). */
function endsWithKey(text: string, keyStart: number): boolean {
  return keyStart < text.length && text[keyStart] === '"' && /^"(?:[^"\\]|\\.)*"$/.test(text.slice(keyStart));
}
