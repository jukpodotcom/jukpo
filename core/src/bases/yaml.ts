// Strict, dependency-free YAML parser for Obsidian `.base` definitions.
// Hides indentation, flow syntax, and scalar decoding behind a bounded Result with line-numbered errors.

export type YamlObject = { readonly [key: string]: YamlValue };
export type YamlValue = null | boolean | number | string | readonly YamlValue[] | YamlObject;

export type YamlParseResult = { ok: true; value: YamlValue } | { ok: false; error: string; line: number };

const MAX_BYTES = 256 * 1024;
const MAX_DEPTH = 64;

type RawLine = {
  readonly lineNumber: number;
  readonly indent: number;
  readonly content: string;
  readonly raw: string;
};

class ParseError extends Error {
  readonly line: number;
  constructor(message: string, line: number) {
    super(message);
    this.line = line;
  }
}

/** Parses a `.base` YAML document into a plain value tree without throwing on malformed input. */
export function parseYaml(source: string): YamlParseResult {
  if (source.length > MAX_BYTES) {
    return { ok: false, error: `YAML exceeds ${MAX_BYTES} character limit.`, line: 1 };
  }
  const normalized = source.replace(/\r\n?/g, "\n");
  const rawLines = normalized.split("\n");
  const lines: RawLine[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i] ?? "";
    const trimmed = raw.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    if (trimmed === "---" || trimmed === "...") continue;
    const indent = countIndent(raw, i + 1);
    if (indent instanceof ParseError) {
      return { ok: false, error: indent.message, line: indent.line };
    }
    lines.push({ lineNumber: i + 1, indent, content: raw.slice(indent), raw });
  }
  if (lines.length === 0) return { ok: true, value: null };
  try {
    const state = { lines, rawLines, index: 0 };
    const value = parseBlock(state, lines[0]?.indent ?? 0, 0);
    if (state.index < state.lines.length) {
      const extra = state.lines[state.index];
      throw new ParseError("Unexpected trailing content.", extra?.lineNumber ?? 1);
    }
    return { ok: true, value };
  } catch (error: unknown) {
    if (error instanceof ParseError) {
      return { ok: false, error: error.message, line: error.line };
    }
    return { ok: false, error: error instanceof Error ? error.message : String(error), line: 1 };
  }
}

type ParserState = {
  readonly lines: readonly RawLine[];
  readonly rawLines: readonly string[];
  index: number;
};

function countIndent(raw: string, lineNumber: number): number | ParseError {
  let indent = 0;
  while (indent < raw.length) {
    const ch = raw[indent];
    if (ch === " ") indent++;
    else if (ch === "\t") return new ParseError("Tabs are not allowed for YAML indentation.", lineNumber);
    else break;
  }
  return indent;
}

function parseBlock(state: ParserState, expectedIndent: number, depth: number): YamlValue {
  if (depth > MAX_DEPTH) {
    const cur = state.lines[state.index];
    throw new ParseError("YAML nesting depth exceeded.", cur?.lineNumber ?? 1);
  }
  const first = state.lines[state.index];
  if (first === undefined) return null;
  if (isSequenceLine(first.content)) {
    return parseSequence(state, first.indent, depth);
  }
  const colonIdx = findMappingColon(first.content);
  if (colonIdx !== -1) {
    return parseMapping(state, first.indent, depth);
  }
  state.index++;
  if (first.indent < expectedIndent) {
    throw new ParseError("Unexpected indentation.", first.lineNumber);
  }
  return parseInlineValue(first.content, first.lineNumber, depth);
}

function isSequenceLine(content: string): boolean {
  return content === "-" || content.startsWith("- ");
}

function parseSequence(state: ParserState, seqIndent: number, depth: number): YamlValue[] {
  const items: YamlValue[] = [];
  while (state.index < state.lines.length) {
    const line = state.lines[state.index];
    if (line === undefined || line.indent < seqIndent) break;
    if (line.indent > seqIndent) {
      throw new ParseError("Unexpected indentation in sequence.", line.lineNumber);
    }
    if (!isSequenceLine(line.content)) break;
    const afterDash = line.content.slice(1);
    const trimmedAfter = afterDash.trim();
    state.index++;

    if (trimmedAfter === "" || trimmedAfter.startsWith("#")) {
      const next = state.lines[state.index];
      if (next !== undefined && next.indent > seqIndent) {
        items.push(parseBlock(state, next.indent, depth + 1));
      } else {
        items.push(null);
      }
      continue;
    }

    const itemIndent = seqIndent + 1 + (afterDash.length - afterDash.trimStart().length);
    const itemContent = afterDash.trimStart();

    if (isBlockScalarHeader(itemContent)) {
      items.push(parseBlockScalar(state, line.lineNumber, seqIndent, itemContent));
      continue;
    }

    if (isSequenceLine(itemContent)) {
      const nestedLine: RawLine = {
        lineNumber: line.lineNumber,
        indent: itemIndent,
        content: itemContent,
        raw: line.raw,
      };
      const nestedState: ParserState = {
        lines: [nestedLine, ...state.lines.slice(state.index)],
        rawLines: state.rawLines,
        index: 0,
      };
      const nested = parseSequence(nestedState, itemIndent, depth + 1);
      state.index += nestedState.index - 1;
      items.push(nested);
      continue;
    }

    const colonIdx = findMappingColon(itemContent);
    if (colonIdx !== -1) {
      const synthetic: RawLine = {
        lineNumber: line.lineNumber,
        indent: itemIndent,
        content: itemContent,
        raw: line.raw,
      };
      const subState: ParserState = {
        lines: [synthetic, ...state.lines.slice(state.index)],
        rawLines: state.rawLines,
        index: 0,
      };
      const map = parseMapping(subState, itemIndent, depth + 1);
      state.index += subState.index - 1;
      items.push(map);
      continue;
    }

    items.push(parseInlineValue(itemContent, line.lineNumber, depth + 1));
  }
  return items;
}

function parseMapping(state: ParserState, mapIndent: number, depth: number): YamlObject {
  const result: Record<string, YamlValue> = Object.create(null);
  while (state.index < state.lines.length) {
    const line = state.lines[state.index];
    if (line === undefined || line.indent < mapIndent) break;
    if (line.indent > mapIndent) {
      throw new ParseError("Unexpected indentation in mapping.", line.lineNumber);
    }
    if (isSequenceLine(line.content)) break;
    const colonIdx = findMappingColon(line.content);
    if (colonIdx === -1) {
      throw new ParseError("Expected ':' in mapping entry.", line.lineNumber);
    }
    const rawKey = line.content.slice(0, colonIdx).trim();
    const key = parseMappingKey(rawKey, line.lineNumber);
    const rest = line.content.slice(colonIdx + 1).trim();
    state.index++;

    if (rest === "" || rest.startsWith("#")) {
      const next = state.lines[state.index];
      if (
        next !== undefined &&
        (next.indent > mapIndent || (next.indent === mapIndent && isSequenceLine(next.content)))
      ) {
        result[key] = parseBlock(state, next.indent, depth + 1);
      } else {
        result[key] = null;
      }
      continue;
    }

    if (isBlockScalarHeader(rest)) {
      result[key] = parseBlockScalar(state, line.lineNumber, mapIndent, rest);
      continue;
    }

    result[key] = parseInlineValue(rest, line.lineNumber, depth + 1);
  }
  return result;
}

function isBlockScalarHeader(text: string): boolean {
  const cleaned = stripComment(text).trim();
  return /^[|>][+-]?$/.test(cleaned);
}

function parseBlockScalar(state: ParserState, headerLineNumber: number, parentIndent: number, header: string): string {
  const cleaned = stripComment(header).trim();
  const folded = cleaned.startsWith(">");
  const chomp = cleaned.endsWith("-") ? "strip" : cleaned.endsWith("+") ? "keep" : "clip";

  const collected: string[] = [];
  let blockIndent: number | undefined;
  let lineIdx = headerLineNumber; // 0-based index of line after headerLineNumber (which is 1-based)

  while (lineIdx < state.rawLines.length) {
    const raw = state.rawLines[lineIdx] ?? "";
    if (raw.trim() === "") {
      collected.push("");
      lineIdx++;
      continue;
    }
    const indent = countIndent(raw, lineIdx + 1);
    if (indent instanceof ParseError) throw indent;
    if (indent <= parentIndent) break;
    if (blockIndent === undefined) blockIndent = indent;
    collected.push(raw.slice(Math.min(blockIndent, indent)));
    lineIdx++;
  }

  // Advance parser state past all consumed non-empty lines.
  while (state.index < state.lines.length) {
    const next = state.lines[state.index];
    if (next === undefined || next.lineNumber > lineIdx) break;
    state.index++;
  }

  let trailingBlanks = 0;
  while (collected.length > 0 && collected[collected.length - 1] === "") {
    collected.pop();
    trailingBlanks++;
  }

  let body: string;
  if (folded) {
    const parts: string[] = [];
    for (let i = 0; i < collected.length; i++) {
      const cur = collected[i] ?? "";
      const prev = i > 0 ? (collected[i - 1] ?? "") : undefined;
      if (cur === "") {
        parts.push("\n");
      } else if (prev === undefined || prev === "") {
        parts.push(cur);
      } else {
        parts.push(` ${cur}`);
      }
    }
    body = parts.join("");
  } else {
    body = collected.join("\n");
  }

  if (chomp === "strip") return body;
  if (chomp === "keep") return `${body}${"\n".repeat(trailingBlanks + 1)}`;
  return collected.length === 0 ? "" : `${body}\n`;
}

function parseMappingKey(rawKey: string, lineNumber: number): string {
  if (rawKey === "") throw new ParseError("Empty mapping key.", lineNumber);
  if (rawKey.startsWith('"')) return parseDoubleQuoted(rawKey, lineNumber);
  if (rawKey.startsWith("'")) return parseSingleQuoted(rawKey, lineNumber);
  return rawKey;
}

function findMappingColon(content: string): number {
  let quote: '"' | "'" | null = null;
  let bracketDepth = 0;
  let braceDepth = 0;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (quote !== null) {
      if (quote === '"' && ch === "\\") {
        i++;
        continue;
      }
      if (quote === "'" && ch === "'" && content[i + 1] === "'") {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
    } else if (ch === "{") {
      braceDepth++;
    } else if (ch === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
    } else if (ch === "#" && (i === 0 || content[i - 1] === " ")) {
      return -1;
    } else if (ch === ":" && bracketDepth === 0 && braceDepth === 0) {
      const next = content[i + 1];
      if (next === undefined || next === " " || next === "\t") return i;
    }
  }
  return -1;
}

function stripComment(text: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote !== null) {
      if (quote === '"' && ch === "\\") {
        i++;
        continue;
      }
      if (quote === "'" && ch === "'" && text[i + 1] === "'") {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "#" && (i === 0 || text[i - 1] === " ")) return text.slice(0, i);
  }
  return text;
}

function parseInlineValue(raw: string, lineNumber: number, depth: number): YamlValue {
  if (depth > MAX_DEPTH) throw new ParseError("YAML nesting depth exceeded.", lineNumber);
  const text = stripComment(raw).trim();
  if (text === "") return null;
  if (text.startsWith("[")) return parseFlowSequence(text, lineNumber, depth + 1);
  if (text.startsWith("{")) return parseFlowMapping(text, lineNumber, depth + 1);
  if (text.startsWith('"')) return parseDoubleQuoted(text, lineNumber);
  if (text.startsWith("'")) return parseSingleQuoted(text, lineNumber);
  return parsePlainScalar(text);
}

function parseFlowSequence(text: string, lineNumber: number, depth: number): YamlValue[] {
  if (!text.endsWith("]")) throw new ParseError("Unterminated flow sequence '['.", lineNumber);
  const inner = text.slice(1, -1).trim();
  if (inner === "") return [];
  return splitFlowItems(inner, lineNumber).map((item) => parseInlineValue(item, lineNumber, depth + 1));
}

function parseFlowMapping(text: string, lineNumber: number, depth: number): YamlObject {
  if (!text.endsWith("}")) throw new ParseError("Unterminated flow mapping '{'.", lineNumber);
  const inner = text.slice(1, -1).trim();
  const out: Record<string, YamlValue> = Object.create(null);
  if (inner === "") return out;
  for (const entry of splitFlowItems(inner, lineNumber)) {
    const colon = findMappingColon(entry);
    if (colon === -1) throw new ParseError("Expected ':' in flow mapping.", lineNumber);
    const key = parseMappingKey(entry.slice(0, colon).trim(), lineNumber);
    const val = parseInlineValue(entry.slice(colon + 1).trim(), lineNumber, depth + 1);
    out[key] = val;
  }
  return out;
}

function splitFlowItems(inner: string, lineNumber: number): string[] {
  const parts: string[] = [];
  let start = 0;
  let quote: '"' | "'" | null = null;
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote !== null) {
      if (quote === '"' && ch === "\\") {
        i++;
        continue;
      }
      if (quote === "'" && ch === "'" && inner[i + 1] === "'") {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "[" || ch === "{") depth++;
    else if (ch === "]" || ch === "}") depth--;
    else if (ch === "," && depth === 0) {
      parts.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (quote !== null || depth !== 0) throw new ParseError("Malformed flow collection.", lineNumber);
  const tail = inner.slice(start).trim();
  if (tail !== "") parts.push(tail);
  return parts;
}

function parseDoubleQuoted(text: string, lineNumber: number): string {
  if (text.length < 2 || !text.endsWith('"')) {
    throw new ParseError("Unterminated double-quoted string.", lineNumber);
  }
  let out = "";
  for (let i = 1; i < text.length - 1; i++) {
    const ch = text[i];
    if (ch !== "\\") {
      out += ch ?? "";
      continue;
    }
    const next = text[++i];
    switch (next) {
      case "n":
        out += "\n";
        break;
      case "r":
        out += "\r";
        break;
      case "t":
        out += "\t";
        break;
      case '"':
        out += '"';
        break;
      case "\\":
        out += "\\";
        break;
      case "/":
        out += "/";
        break;
      case "u": {
        const hex = text.slice(i + 1, i + 5);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
          throw new ParseError("Invalid unicode escape in string.", lineNumber);
        }
        out += String.fromCharCode(Number.parseInt(hex, 16));
        i += 4;
        break;
      }
      default:
        out += next ?? "";
        break;
    }
  }
  return out;
}

function parseSingleQuoted(text: string, lineNumber: number): string {
  if (text.length < 2 || !text.endsWith("'")) {
    throw new ParseError("Unterminated single-quoted string.", lineNumber);
  }
  return text.slice(1, -1).replace(/''/g, "'");
}

function parsePlainScalar(text: string): YamlValue {
  if (text === "null" || text === "~") return null;
  if (text === "true") return true;
  if (text === "false") return false;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) {
    const num = Number(text);
    if (Number.isFinite(num)) return num;
  }
  return text;
}
