// Lexer and recursive-descent parser for Obsidian Bases filter and formula expressions.
// Produces a pure AST without eval or Function, enforcing strict token and depth bounds.

export type UnaryOp = "!" | "-" | "+";
export type BinaryOp = "||" | "&&" | "==" | "!=" | "<" | "<=" | ">" | ">=" | "+" | "-" | "*" | "/" | "%";

export type Expr =
  | { readonly kind: "literal"; readonly value: null | boolean | number | string }
  | { readonly kind: "ident"; readonly name: string }
  | { readonly kind: "member"; readonly object: Expr; readonly property: string }
  | { readonly kind: "index"; readonly object: Expr; readonly index: Expr }
  | { readonly kind: "unary"; readonly op: UnaryOp; readonly operand: Expr }
  | { readonly kind: "binary"; readonly op: BinaryOp; readonly left: Expr; readonly right: Expr }
  | { readonly kind: "call"; readonly callee: Expr; readonly args: readonly Expr[] }
  | { readonly kind: "array"; readonly elements: readonly Expr[] };

export type ExprParseResult = { ok: true; expr: Expr } | { ok: false; error: string; position: number };

const MAX_TOKENS = 4096;
const MAX_DEPTH = 64;

type Token =
  | { readonly kind: "number"; readonly value: number; readonly pos: number }
  | { readonly kind: "string"; readonly value: string; readonly pos: number }
  | { readonly kind: "ident"; readonly value: string; readonly pos: number }
  | { readonly kind: "op"; readonly value: string; readonly pos: number }
  | { readonly kind: "punct"; readonly value: string; readonly pos: number }
  | { readonly kind: "eof"; readonly pos: number };

class ExprError extends Error {
  readonly pos: number;
  constructor(message: string, pos: number) {
    super(message);
    this.pos = pos;
  }
}

/** Parses one Obsidian Bases filter or formula expression into a typed AST. */
export function parseExpr(source: string): ExprParseResult {
  try {
    const tokens = tokenize(source);
    const parser = new ExprParser(tokens);
    const expr = parser.parseExpression(0);
    const trailing = parser.peek();
    if (trailing.kind !== "eof") {
      throw new ExprError(`Unexpected token '${tokenLabel(trailing)}'.`, trailing.pos);
    }
    return { ok: true, expr };
  } catch (error: unknown) {
    if (error instanceof ExprError) {
      return { ok: false, error: error.message, position: error.pos };
    }
    return { ok: false, error: error instanceof Error ? error.message : String(error), position: 0 };
  }
}

function tokenLabel(token: Token): string {
  if (token.kind === "eof") return "end of expression";
  return String(token.value);
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  const push = (token: Token) => {
    if (tokens.length >= MAX_TOKENS) {
      throw new ExprError(`Expression exceeds ${MAX_TOKENS} tokens.`, token.pos);
    }
    tokens.push(token);
  };

  while (i < source.length) {
    const ch = source[i] ?? "";
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++;
      continue;
    }

    const pos = i;
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let str = "";
      let closed = false;
      while (i < source.length) {
        const cur = source[i] ?? "";
        if (cur === "\\") {
          i++;
          const esc = source[i];
          if (esc === undefined) throw new ExprError("Unterminated escape in string literal.", pos);
          switch (esc) {
            case "n":
              str += "\n";
              break;
            case "r":
              str += "\r";
              break;
            case "t":
              str += "\t";
              break;
            default:
              str += esc;
              break;
          }
          i++;
          continue;
        }
        if (cur === quote) {
          i++;
          closed = true;
          break;
        }
        str += cur;
        i++;
      }
      if (!closed) throw new ExprError("Unterminated string literal.", pos);
      push({ kind: "string", value: str, pos });
      continue;
    }

    if (isDigit(ch) || (ch === "." && isDigit(source[i + 1] ?? ""))) {
      let end = i;
      let sawDot = false;
      while (end < source.length) {
        const cur = source[end] ?? "";
        if (isDigit(cur)) {
          end++;
        } else if (cur === "." && !sawDot && isDigit(source[end + 1] ?? "")) {
          sawDot = true;
          end++;
        } else {
          break;
        }
      }
      const num = Number(source.slice(i, end));
      if (!Number.isFinite(num)) throw new ExprError("Invalid numeric literal.", pos);
      push({ kind: "number", value: num, pos });
      i = end;
      continue;
    }

    if (isIdentStart(ch)) {
      let end = i + 1;
      while (end < source.length && isIdentContinue(source[end] ?? "")) end++;
      push({ kind: "ident", value: source.slice(i, end), pos });
      i = end;
      continue;
    }

    const two = source.slice(i, i + 2);
    if (two === "==" || two === "!=" || two === "<=" || two === ">=" || two === "&&" || two === "||") {
      push({ kind: "op", value: two, pos });
      i += 2;
      continue;
    }

    if (ch === "!" || ch === "<" || ch === ">" || ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "%") {
      push({ kind: "op", value: ch, pos });
      i++;
      continue;
    }

    if (ch === "(" || ch === ")" || ch === "[" || ch === "]" || ch === "." || ch === ",") {
      push({ kind: "punct", value: ch, pos });
      i++;
      continue;
    }

    throw new ExprError(`Unexpected character '${ch}'.`, pos);
  }

  tokens.push({ kind: "eof", pos: source.length });
  return tokens;
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isIdentStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$";
}

function isIdentContinue(ch: string): boolean {
  return isIdentStart(ch) || isDigit(ch);
}

class ExprParser {
  private readonly tokens: readonly Token[];
  private cursor = 0;

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  peek(): Token {
    return this.tokens[this.cursor] ?? { kind: "eof", pos: 0 };
  }

  private consume(): Token {
    const token = this.peek();
    if (token.kind !== "eof") this.cursor++;
    return token;
  }

  private matchOp(op: string): boolean {
    const token = this.peek();
    if (token.kind === "op" && token.value === op) {
      this.cursor++;
      return true;
    }
    return false;
  }

  private matchPunct(punct: string): boolean {
    const token = this.peek();
    if (token.kind === "punct" && token.value === punct) {
      this.cursor++;
      return true;
    }
    return false;
  }

  private expectPunct(punct: string): void {
    const token = this.peek();
    if (token.kind === "punct" && token.value === punct) {
      this.cursor++;
      return;
    }
    throw new ExprError(`Expected '${punct}' before '${tokenLabel(token)}'.`, token.pos);
  }

  parseExpression(depth: number): Expr {
    if (depth > MAX_DEPTH) throw new ExprError("Expression nesting depth exceeded.", this.peek().pos);
    return this.parseOr(depth + 1);
  }

  private parseOr(depth: number): Expr {
    let left = this.parseAnd(depth);
    while (this.matchOp("||")) {
      left = { kind: "binary", op: "||", left, right: this.parseAnd(depth) };
    }
    return left;
  }

  private parseAnd(depth: number): Expr {
    let left = this.parseEquality(depth);
    while (this.matchOp("&&")) {
      left = { kind: "binary", op: "&&", left, right: this.parseEquality(depth) };
    }
    return left;
  }

  private parseEquality(depth: number): Expr {
    let left = this.parseComparison(depth);
    for (;;) {
      if (this.matchOp("==")) {
        left = { kind: "binary", op: "==", left, right: this.parseComparison(depth) };
      } else if (this.matchOp("!=")) {
        left = { kind: "binary", op: "!=", left, right: this.parseComparison(depth) };
      } else {
        return left;
      }
    }
  }

  private parseComparison(depth: number): Expr {
    let left = this.parseAdditive(depth);
    for (;;) {
      if (this.matchOp("<")) {
        left = { kind: "binary", op: "<", left, right: this.parseAdditive(depth) };
      } else if (this.matchOp("<=")) {
        left = { kind: "binary", op: "<=", left, right: this.parseAdditive(depth) };
      } else if (this.matchOp(">")) {
        left = { kind: "binary", op: ">", left, right: this.parseAdditive(depth) };
      } else if (this.matchOp(">=")) {
        left = { kind: "binary", op: ">=", left, right: this.parseAdditive(depth) };
      } else {
        return left;
      }
    }
  }

  private parseAdditive(depth: number): Expr {
    let left = this.parseMultiplicative(depth);
    for (;;) {
      if (this.matchOp("+")) {
        left = { kind: "binary", op: "+", left, right: this.parseMultiplicative(depth) };
      } else if (this.matchOp("-")) {
        left = { kind: "binary", op: "-", left, right: this.parseMultiplicative(depth) };
      } else {
        return left;
      }
    }
  }

  private parseMultiplicative(depth: number): Expr {
    let left = this.parseUnary(depth);
    for (;;) {
      if (this.matchOp("*")) {
        left = { kind: "binary", op: "*", left, right: this.parseUnary(depth) };
      } else if (this.matchOp("/")) {
        left = { kind: "binary", op: "/", left, right: this.parseUnary(depth) };
      } else if (this.matchOp("%")) {
        left = { kind: "binary", op: "%", left, right: this.parseUnary(depth) };
      } else {
        return left;
      }
    }
  }

  private parseUnary(depth: number): Expr {
    if (depth > MAX_DEPTH) throw new ExprError("Expression nesting depth exceeded.", this.peek().pos);
    if (this.matchOp("!")) return { kind: "unary", op: "!", operand: this.parseUnary(depth + 1) };
    if (this.matchOp("-")) return { kind: "unary", op: "-", operand: this.parseUnary(depth + 1) };
    if (this.matchOp("+")) return { kind: "unary", op: "+", operand: this.parseUnary(depth + 1) };
    return this.parsePostfix(depth);
  }

  private parsePostfix(depth: number): Expr {
    let expr = this.parsePrimary(depth);
    for (;;) {
      if (this.matchPunct(".")) {
        const next = this.peek();
        if (next.kind !== "ident") {
          throw new ExprError(`Expected property name after '.', got '${tokenLabel(next)}'.`, next.pos);
        }
        this.consume();
        expr = { kind: "member", object: expr, property: next.value };
      } else if (this.matchPunct("[")) {
        const index = this.parseExpression(depth + 1);
        this.expectPunct("]");
        expr = { kind: "index", object: expr, index };
      } else if (this.matchPunct("(")) {
        const args: Expr[] = [];
        if (!this.matchPunct(")")) {
          for (;;) {
            args.push(this.parseExpression(depth + 1));
            if (this.matchPunct(")")) break;
            this.expectPunct(",");
          }
        }
        expr = { kind: "call", callee: expr, args };
      } else {
        return expr;
      }
    }
  }

  private parsePrimary(depth: number): Expr {
    const token = this.peek();
    if (token.kind === "number") {
      this.consume();
      return { kind: "literal", value: token.value };
    }
    if (token.kind === "string") {
      this.consume();
      return { kind: "literal", value: token.value };
    }
    if (token.kind === "ident") {
      this.consume();
      if (token.value === "true") return { kind: "literal", value: true };
      if (token.value === "false") return { kind: "literal", value: false };
      if (token.value === "null") return { kind: "literal", value: null };
      return { kind: "ident", name: token.value };
    }
    if (this.matchPunct("(")) {
      const inner = this.parseExpression(depth + 1);
      this.expectPunct(")");
      return inner;
    }
    if (this.matchPunct("[")) {
      const elements: Expr[] = [];
      if (!this.matchPunct("]")) {
        for (;;) {
          elements.push(this.parseExpression(depth + 1));
          if (this.matchPunct("]")) break;
          this.expectPunct(",");
        }
      }
      return { kind: "array", elements };
    }
    throw new ExprError(`Unexpected token '${tokenLabel(token)}'.`, token.pos);
  }
}
