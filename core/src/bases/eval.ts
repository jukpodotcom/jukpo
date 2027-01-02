// Deterministic, eval-free evaluator for Obsidian Bases filter and formula expressions.
// Supports note.*, file.*, formula.*, this.*, dates, links, lists, and built-in methods under a strict step budget.

import { foldTag, type NoteProperty } from "../note-doc";
import type { BinaryOp, Expr } from "./expr";

/** A calendar date or timestamp represented in UTC milliseconds, preserving whether a time component was given. */
export type BaseDate = {
  readonly kind: "date";
  readonly ms: number;
  readonly hasTime: boolean;
};

/** A duration in milliseconds, produced by `duration("7d")` or date subtraction. */
export type BaseDuration = {
  readonly kind: "duration";
  readonly ms: number;
};

/** A reference to another Page by ID or title, matching Obsidian Bases' Link type. */
export type BaseLink = {
  readonly kind: "link";
  readonly target: string;
  readonly label: string | null;
};

/** A Page's file metadata and properties exposed to Base expressions (`file.*`, `note.*`, `this.*`). */
export type BaseRecord = {
  readonly id: string;
  readonly name: string;
  readonly folder: string;
  readonly path: string;
  readonly createdAt: number | null;
  readonly updatedAt: number;
  readonly tags: readonly string[];
  readonly links: readonly string[];
  readonly backlinks: readonly string[];
  readonly embeds?: readonly string[];
  readonly properties: Readonly<Record<string, NoteProperty>>;
  readonly size?: number;
};

export type BaseFileValue = {
  readonly kind: "file";
  readonly record: BaseRecord;
};

export type BaseObject = {
  readonly kind: "object";
  readonly entries: Readonly<Record<string, BaseValue>>;
};

export type BaseValue =
  | null
  | boolean
  | number
  | string
  | BaseDate
  | BaseDuration
  | BaseLink
  | BaseFileValue
  | BaseObject
  | readonly BaseValue[];

export type EvalResult = { ok: true; value: BaseValue } | { ok: false; error: string };

export type EvalContext = {
  readonly record: BaseRecord;
  readonly host?: BaseRecord;
  readonly formulas?: Readonly<Record<string, Expr>>;
  readonly recordsById?: ReadonlyMap<string, BaseRecord>;
  readonly recordsByName?: ReadonlyMap<string, BaseRecord>;
  readonly nowMs?: number;
};

const MAX_STEPS = 10_000;
const MS_PER_SECOND = 1_000;
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

class EvalError extends Error {}

type Runtime = {
  readonly ctx: EvalContext;
  readonly formulaCache: Map<string, BaseValue>;
  readonly formulaStack: Set<string>;
  readonly nowMs: number;
  locals: Readonly<Record<string, BaseValue>> | undefined;
  steps: number;
};

/** Evaluates one parsed expression against a BaseRecord without throwing. */
export function evalExpr(expr: Expr, ctx: EvalContext): EvalResult {
  const runtime: Runtime = {
    ctx,
    formulaCache: new Map(),
    formulaStack: new Set(),
    nowMs: ctx.nowMs ?? Date.now(),
    locals: undefined,
    steps: 0,
  };
  return runEval(expr, runtime);
}

/** Evaluates a custom column summary expression with `values` bound to the column's evaluated values. */
export function evalSummaryExpr(expr: Expr, values: readonly BaseValue[], nowMs = Date.now()): EvalResult {
  const emptyRecord: BaseRecord = {
    id: "",
    name: "",
    folder: "",
    path: "",
    createdAt: null,
    updatedAt: nowMs,
    tags: [],
    links: [],
    backlinks: [],
    embeds: [],
    properties: {},
  };
  const runtime: Runtime = {
    ctx: { record: emptyRecord, nowMs },
    formulaCache: new Map(),
    formulaStack: new Set(),
    nowMs,
    locals: { values: [...values] },
    steps: 0,
  };
  return runEval(expr, runtime);
}

/** Creates a reusable evaluator bound to one BaseRecord so formulas memoize across filter, sort, and column reads. */
export function createRecordEvaluator(ctx: EvalContext): {
  eval(expr: Expr): EvalResult;
  evalFormula(name: string): EvalResult;
  resolvePropertyRef(ref: string): EvalResult;
} {
  const runtime: Runtime = {
    ctx,
    formulaCache: new Map(),
    formulaStack: new Set(),
    nowMs: ctx.nowMs ?? Date.now(),
    locals: undefined,
    steps: 0,
  };

  return {
    eval(expr) {
      runtime.steps = 0;
      return runEval(expr, runtime);
    },
    evalFormula(name) {
      runtime.steps = 0;
      try {
        return { ok: true, value: evaluateFormula(name, runtime) };
      } catch (error: unknown) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    resolvePropertyRef(ref) {
      runtime.steps = 0;
      try {
        return { ok: true, value: resolveQualifiedRef(ref, runtime) };
      } catch (error: unknown) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

/** Converts a NoteProperty into its BaseValue representation. */
export function propertyToBaseValue(prop: NoteProperty | undefined): BaseValue {
  if (prop === undefined) return null;
  switch (prop.type) {
    case "text":
      return prop.value;
    case "number":
      return prop.value;
    case "checkbox":
      return prop.value;
    case "date":
      return prop.value === null ? null : (parseDateString(prop.value) ?? prop.value);
    case "page":
      return prop.value === null ? null : { kind: "link", target: prop.value, label: null };
    case "list":
    case "tags":
      return prop.value;
  }
}

/** Returns truthiness following Obsidian Bases semantics (null, false, 0, "", empty list are falsy). */
export function isTruthy(value: BaseValue): boolean {
  if (value === null || value === false) return false;
  if (typeof value === "number") return value !== 0 && !Number.isNaN(value);
  if (typeof value === "string") return value.length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

/** Deterministic total ordering over BaseValues for sorting; null always sorts last. */
export function compareBaseValues(a: BaseValue, b: BaseValue, direction: "asc" | "desc" = "asc"): number {
  const aNull = a === null;
  const bNull = b === null;
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;

  const cmp = compareNonNull(a, b);
  return direction === "asc" ? cmp : -cmp;
}

function compareNonNull(a: BaseValue, b: BaseValue): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  if (isDate(a) && isDate(b)) return a.ms - b.ms;
  if (isDuration(a) && isDuration(b)) return a.ms - b.ms;
  const sa = valueToString(a);
  const sb = valueToString(b);
  return sa.localeCompare(sb, undefined, { numeric: true, sensitivity: "base" });
}

/** Converts any BaseValue to a human-readable string for display, concatenation, or fallback comparison. */
export function valueToString(value: BaseValue): string {
  if (value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(valueToString).join(", ");
  if (isDate(value)) return formatDate(value, value.hasTime ? "YYYY-MM-DD HH:mm" : "YYYY-MM-DD");
  if (isDuration(value)) return `${value.ms}ms`;
  if (isLink(value)) return value.label ?? value.target;
  if (isFile(value)) return value.record.name;
  return "";
}

function runEval(expr: Expr, runtime: Runtime): EvalResult {
  try {
    return { ok: true, value: evaluate(expr, runtime) };
  } catch (error: unknown) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function tick(runtime: Runtime): void {
  runtime.steps++;
  if (runtime.steps > MAX_STEPS) {
    throw new EvalError("Expression evaluation exceeded step limit.");
  }
}

function evaluate(expr: Expr, runtime: Runtime): BaseValue {
  tick(runtime);
  switch (expr.kind) {
    case "literal":
      return expr.value;
    case "ident":
      return resolveIdent(expr.name, runtime);
    case "array":
      return expr.elements.map((el) => evaluate(el, runtime));
    case "unary": {
      const val = evaluate(expr.operand, runtime);
      if (expr.op === "!") return !isTruthy(val);
      const num = toNumber(val);
      if (num === null) return null;
      return expr.op === "-" ? -num : num;
    }
    case "binary":
      return evalBinary(expr.op, expr.left, expr.right, runtime);
    case "member":
      return evalMember(expr.object, expr.property, runtime);
    case "index": {
      const target = evaluate(expr.object, runtime);
      const key = evaluate(expr.index, runtime);
      if (Array.isArray(target) && typeof key === "number" && Number.isInteger(key)) {
        const idx = key < 0 ? target.length + key : key;
        return target[idx] ?? null;
      }
      if (isObject(target) && typeof key === "string") {
        return target.entries[key] ?? null;
      }
      if (isFile(target) && typeof key === "string") {
        return getFileProperty(target.record, key);
      }
      if (typeof target === "string" && typeof key === "number" && Number.isInteger(key)) {
        const idx = key < 0 ? target.length + key : key;
        return target[idx] ?? null;
      }
      return null;
    }
    case "call":
      return evalCall(expr.callee, expr.args, runtime);
  }
}

function resolveIdent(name: string, runtime: Runtime): BaseValue {
  if (runtime.locals !== undefined && Object.prototype.hasOwnProperty.call(runtime.locals, name)) {
    return runtime.locals[name] ?? null;
  }
  if (name === "file") return { kind: "file", record: runtime.ctx.record };
  if (name === "this") {
    return runtime.ctx.host !== undefined ? { kind: "file", record: runtime.ctx.host } : null;
  }
  if (name === "note") return recordPropertiesObject(runtime.ctx.record);
  if (name === "formula") return formulasNamespaceObject(runtime);
  return lookupRecordProperty(runtime.ctx.record, name);
}

function resolveQualifiedRef(ref: string, runtime: Runtime): BaseValue {
  if (ref.startsWith("formula.")) return evaluateFormula(ref.slice("formula.".length), runtime);
  if (ref.startsWith("file.")) return getFileProperty(runtime.ctx.record, ref.slice("file.".length));
  if (ref.startsWith("note.")) return lookupRecordProperty(runtime.ctx.record, ref.slice("note.".length));
  if (ref.startsWith("this.")) {
    if (runtime.ctx.host === undefined) return null;
    const sub = ref.slice("this.".length);
    if (sub.startsWith("file.")) return getFileProperty(runtime.ctx.host, sub.slice("file.".length));
    return lookupRecordProperty(runtime.ctx.host, sub);
  }
  return lookupRecordProperty(runtime.ctx.record, ref);
}

function lookupRecordProperty(record: BaseRecord, key: string): BaseValue {
  const direct = record.properties[key];
  if (direct !== undefined) return propertyToBaseValue(direct);
  const lower = key.toLowerCase();
  for (const [k, prop] of Object.entries(record.properties)) {
    if (k.toLowerCase() === lower) return propertyToBaseValue(prop);
  }
  return null;
}

function recordPropertiesObject(record: BaseRecord): BaseObject {
  const entries: Record<string, BaseValue> = Object.create(null);
  for (const [key, prop] of Object.entries(record.properties)) {
    entries[key] = propertyToBaseValue(prop);
  }
  return { kind: "object", entries };
}

function formulasNamespaceObject(runtime: Runtime): BaseObject {
  const entries: Record<string, BaseValue> = Object.create(null);
  const formulas = runtime.ctx.formulas;
  if (formulas !== undefined) {
    for (const key of Object.keys(formulas)) {
      entries[key] = evaluateFormula(key, runtime);
    }
  }
  return { kind: "object", entries };
}

function evaluateFormula(name: string, runtime: Runtime): BaseValue {
  if (runtime.formulaCache.has(name)) {
    return runtime.formulaCache.get(name) ?? null;
  }
  const formulaExpr = runtime.ctx.formulas?.[name];
  if (formulaExpr === undefined) return null;
  if (runtime.formulaStack.has(name)) {
    throw new EvalError(`Circular formula reference: '${name}'.`);
  }
  runtime.formulaStack.add(name);
  try {
    const val = evaluate(formulaExpr, runtime);
    runtime.formulaCache.set(name, val);
    return val;
  } finally {
    runtime.formulaStack.delete(name);
  }
}

function evalMember(objectExpr: Expr, property: string, runtime: Runtime): BaseValue {
  // Fast-path namespaces so `formula.x` is lazy and `note.x` doesn't allocate a map of all properties.
  if (objectExpr.kind === "ident") {
    if (objectExpr.name === "formula") return evaluateFormula(property, runtime);
    if (objectExpr.name === "note") return lookupRecordProperty(runtime.ctx.record, property);
    if (objectExpr.name === "file") return getFileProperty(runtime.ctx.record, property);
    if (objectExpr.name === "this") {
      if (runtime.ctx.host === undefined) return null;
      if (property === "file") return { kind: "file", record: runtime.ctx.host };
      return lookupRecordProperty(runtime.ctx.host, property);
    }
  }

  const target = evaluate(objectExpr, runtime);
  if (target === null) return null;
  if (isFile(target)) return getFileProperty(target.record, property);
  if (isObject(target)) return target.entries[property] ?? null;
  if (typeof target === "string") {
    if (property === "length") return target.length;
    return null;
  }
  if (Array.isArray(target)) {
    if (property === "length") return target.length;
    return null;
  }
  if (isDate(target)) return getDateProperty(target, property);
  if (isDuration(target)) return getDurationProperty(target, property);
  return null;
}

function getFileProperty(record: BaseRecord, prop: string): BaseValue {
  switch (prop) {
    case "name":
    case "basename":
      return record.name;
    case "folder":
      return record.folder;
    case "path":
      return record.path;
    case "ext":
      return "md";
    case "ctime":
      return record.createdAt !== null ? { kind: "date", ms: record.createdAt, hasTime: true } : null;
    case "mtime":
      return { kind: "date", ms: record.updatedAt, hasTime: true };
    case "tags":
      return record.tags;
    case "links":
      return record.links.map((id) => ({ kind: "link", target: id, label: null }));
    case "backlinks":
      return record.backlinks.map((id) => ({ kind: "link", target: id, label: null }));
    case "embeds":
      return (record.embeds ?? []).map((id) => ({ kind: "link", target: id, label: null }));
    case "properties":
      return recordPropertiesObject(record);
    case "size":
      return record.size ?? 0;
    case "file":
      return { kind: "file", record };
    default:
      return lookupRecordProperty(record, prop);
  }
}

function getDateProperty(date: BaseDate, prop: string): BaseValue {
  const d = new Date(date.ms);
  switch (prop) {
    case "year":
      return d.getUTCFullYear();
    case "month":
      return d.getUTCMonth() + 1;
    case "day":
      return d.getUTCDate();
    case "hour":
      return d.getUTCHours();
    case "minute":
      return d.getUTCMinutes();
    case "second":
      return d.getUTCSeconds();
    case "millisecond":
      return d.getUTCMilliseconds();
    default:
      return null;
  }
}

function getDurationProperty(dur: BaseDuration, prop: string): BaseValue {
  switch (prop) {
    case "days":
      return dur.ms / MS_PER_DAY;
    case "hours":
      return dur.ms / MS_PER_HOUR;
    case "minutes":
      return dur.ms / MS_PER_MINUTE;
    case "seconds":
      return dur.ms / MS_PER_SECOND;
    case "milliseconds":
      return dur.ms;
    default:
      return null;
  }
}

function evalBinary(op: BinaryOp, leftExpr: Expr, rightExpr: Expr, runtime: Runtime): BaseValue {
  if (op === "&&") {
    const left = evaluate(leftExpr, runtime);
    return isTruthy(left) ? evaluate(rightExpr, runtime) : left;
  }
  if (op === "||") {
    const left = evaluate(leftExpr, runtime);
    return isTruthy(left) ? left : evaluate(rightExpr, runtime);
  }

  const left = evaluate(leftExpr, runtime);
  const right = evaluate(rightExpr, runtime);

  switch (op) {
    case "==":
      return valuesEqual(left, right);
    case "!=":
      return !valuesEqual(left, right);
    case "<":
    case "<=":
    case ">":
    case ">=":
      return evalOrder(op, left, right);
    case "+":
      return evalAdd(left, right);
    case "-":
      return evalSub(left, right);
    case "*": {
      const a = toNumber(left);
      const b = toNumber(right);
      return a !== null && b !== null ? a * b : null;
    }
    case "/": {
      const a = toNumber(left);
      const b = toNumber(right);
      if (a === null || b === null || b === 0) return null;
      return a / b;
    }
    case "%": {
      const a = toNumber(left);
      const b = toNumber(right);
      if (a === null || b === null || b === 0) return null;
      return a % b;
    }
  }
}

function valuesEqual(a: BaseValue, b: BaseValue): boolean {
  if (a === null || b === null) return a === b;
  if (typeof a === "boolean" && typeof b === "boolean") return a === b;
  if (typeof a === "number" && typeof b === "number") return a === b;
  if (typeof a === "string" && typeof b === "string") return a === b;
  if (isDate(a) && isDate(b)) return a.ms === b.ms;
  if (isDuration(a) && isDuration(b)) return a.ms === b.ms;
  if (isFile(a) && isFile(b)) return a.record.id === b.record.id;
  if (isLink(a) && isLink(b)) return a.target === b.target;
  if (isLink(a) && isFile(b)) return linkMatchesRecord(a, b.record);
  if (isFile(a) && isLink(b)) return linkMatchesRecord(b, a.record);
  if (isLink(a) && typeof b === "string") return a.target === b || a.label === b;
  if (typeof a === "string" && isLink(b)) return b.target === a || b.label === a;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, idx) => valuesEqual(item, b[idx] ?? null));
  }
  return false;
}

function evalOrder(op: "<" | "<=" | ">" | ">=", a: BaseValue, b: BaseValue): boolean {
  if (a === null || b === null) return false;
  let cmp: number;
  if (typeof a === "number" && typeof b === "number") {
    cmp = a - b;
  } else if (isDate(a) && isDate(b)) {
    cmp = a.ms - b.ms;
  } else if (isDuration(a) && isDuration(b)) {
    cmp = a.ms - b.ms;
  } else if (typeof a === "string" && typeof b === "string") {
    cmp = a < b ? -1 : a > b ? 1 : 0;
  } else {
    return false;
  }
  if (op === "<") return cmp < 0;
  if (op === "<=") return cmp <= 0;
  if (op === ">") return cmp > 0;
  return cmp >= 0;
}

function evalAdd(a: BaseValue, b: BaseValue): BaseValue {
  if (typeof a === "number" && typeof b === "number") return a + b;
  if (typeof a === "string" || typeof b === "string") {
    if (isDate(a) && typeof b === "string") {
      const dur = parseDurationString(b);
      if (dur !== null) return { kind: "date", ms: a.ms + dur.ms, hasTime: a.hasTime };
    }
    return valueToString(a) + valueToString(b);
  }
  if (isDate(a) && isDuration(b)) return { kind: "date", ms: a.ms + b.ms, hasTime: a.hasTime };
  if (isDuration(a) && isDate(b)) return { kind: "date", ms: b.ms + a.ms, hasTime: b.hasTime };
  if (isDuration(a) && isDuration(b)) return { kind: "duration", ms: a.ms + b.ms };
  return null;
}

function evalSub(a: BaseValue, b: BaseValue): BaseValue {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (isDate(a) && isDate(b)) return { kind: "duration", ms: a.ms - b.ms };
  if (isDate(a) && isDuration(b)) return { kind: "date", ms: a.ms - b.ms, hasTime: a.hasTime };
  if (isDate(a) && typeof b === "string") {
    const dur = parseDurationString(b);
    if (dur !== null) return { kind: "date", ms: a.ms - dur.ms, hasTime: a.hasTime };
  }
  if (isDuration(a) && isDuration(b)) return { kind: "duration", ms: a.ms - b.ms };
  return null;
}

function evalCall(callee: Expr, args: readonly Expr[], runtime: Runtime): BaseValue {
  if (callee.kind === "ident") {
    return callGlobal(callee.name, args, runtime);
  }
  if (callee.kind === "member") {
    const receiver = evaluate(callee.object, runtime);
    if (
      Array.isArray(receiver) &&
      (callee.property === "filter" || callee.property === "map" || callee.property === "reduce")
    ) {
      return evalHigherOrderListMethod(receiver, callee.property, args, runtime);
    }
    const evaluatedArgs = args.map((arg) => evaluate(arg, runtime));
    return callMethod(receiver, callee.property, evaluatedArgs, runtime);
  }
  throw new EvalError("Expression is not callable.");
}

function evalHigherOrderListMethod(
  list: readonly BaseValue[],
  method: "filter" | "map" | "reduce",
  args: readonly Expr[],
  runtime: Runtime,
): BaseValue {
  const body = args[0];
  if (body === undefined) throw new EvalError(`List.${method}() requires an expression argument.`);
  const prevLocals = runtime.locals;
  try {
    if (method === "filter") {
      const out: BaseValue[] = [];
      for (let i = 0; i < list.length; i++) {
        tick(runtime);
        const value = list[i] ?? null;
        runtime.locals = { ...prevLocals, value, index: i };
        if (isTruthy(evaluate(body, runtime))) out.push(value);
      }
      return out;
    }
    if (method === "map") {
      const out: BaseValue[] = [];
      for (let i = 0; i < list.length; i++) {
        tick(runtime);
        const value = list[i] ?? null;
        runtime.locals = { ...prevLocals, value, index: i };
        out.push(evaluate(body, runtime));
      }
      return out;
    }
    let acc: BaseValue = args[1] !== undefined ? evaluate(args[1], runtime) : null;
    for (let i = 0; i < list.length; i++) {
      tick(runtime);
      const value = list[i] ?? null;
      runtime.locals = { ...prevLocals, acc, value, index: i };
      acc = evaluate(body, runtime);
    }
    return acc;
  } finally {
    runtime.locals = prevLocals;
  }
}

function callGlobal(name: string, args: readonly Expr[], runtime: Runtime): BaseValue {
  if (name === "if") {
    const cond = args[0] !== undefined ? evaluate(args[0], runtime) : null;
    if (isTruthy(cond)) return args[1] !== undefined ? evaluate(args[1], runtime) : null;
    return args[2] !== undefined ? evaluate(args[2], runtime) : null;
  }

  const values = args.map((arg) => evaluate(arg, runtime));
  switch (name) {
    case "today": {
      const d = new Date(runtime.nowMs);
      const startOfDay = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
      return { kind: "date", ms: startOfDay, hasTime: false };
    }
    case "now":
      return { kind: "date", ms: runtime.nowMs, hasTime: true };
    case "date": {
      const first = values[0] ?? null;
      if (isDate(first)) return first;
      if (typeof first === "number") return { kind: "date", ms: first, hasTime: true };
      if (typeof first === "string") return parseDateString(first);
      return null;
    }
    case "duration": {
      const first = values[0] ?? null;
      if (isDuration(first)) return first;
      if (typeof first === "number") return { kind: "duration", ms: first };
      if (typeof first === "string") return parseDurationString(first);
      return null;
    }
    case "number":
      return toNumber(values[0] ?? null);
    case "string":
      return valueToString(values[0] ?? null);
    case "list": {
      const first = values[0] ?? null;
      if (first === null) return [];
      return Array.isArray(first) ? first : [first];
    }
    case "link": {
      const target = values[0] ?? null;
      const label = values[1] ?? null;
      if (isLink(target)) return target;
      if (isFile(target)) return { kind: "link", target: target.record.id, label: target.record.name };
      if (typeof target === "string") {
        return { kind: "link", target, label: typeof label === "string" ? label : null };
      }
      return null;
    }
    case "min":
      return numericAggregate(values, (a, b) => Math.min(a, b));
    case "max":
      return numericAggregate(values, (a, b) => Math.max(a, b));
    case "empty":
      return isEmptyValue(values[0] ?? null);
    case "isTruthy":
      return isTruthy(values[0] ?? null);
    default:
      throw new EvalError(`Unknown function '${name}'.`);
  }
}

function callMethod(receiver: BaseValue, method: string, args: readonly BaseValue[], runtime: Runtime): BaseValue {
  if (method === "isEmpty") return isEmptyValue(receiver);
  if (method === "toString") return valueToString(receiver);

  if (receiver === null) return null;

  if (isFile(receiver)) {
    return callFileMethod(receiver.record, method, args);
  }
  if (isLink(receiver)) {
    return callLinkMethod(receiver, method, args, runtime);
  }
  if (typeof receiver === "string") {
    return callStringMethod(receiver, method, args);
  }
  if (typeof receiver === "number") {
    return callNumberMethod(receiver, method, args);
  }
  if (Array.isArray(receiver)) {
    return callListMethod(receiver, method, args);
  }
  if (isDate(receiver)) {
    return callDateMethod(receiver, method, args, runtime);
  }
  throw new EvalError(`Unknown method '${method}'.`);
}

function callFileMethod(record: BaseRecord, method: string, args: readonly BaseValue[]): BaseValue {
  switch (method) {
    case "hasTag": {
      const needles = args.flatMap((arg) => (Array.isArray(arg) ? arg : [arg])).map(valueToString);
      return needles.some((needle) => recordHasTag(record, needle));
    }
    case "hasLink": {
      const target = args[0] ?? null;
      return recordHasLink(record, target);
    }
    case "inFolder": {
      const folder = valueToString(args[0] ?? null).replace(/^\/+|\/+$/g, "");
      if (folder === "") return true;
      const recFolder = record.folder.replace(/^\/+|\/+$/g, "");
      return recFolder === folder || recFolder.startsWith(`${folder}/`);
    }
    case "hasProperty": {
      const key = valueToString(args[0] ?? null);
      return lookupRecordProperty(record, key) !== null;
    }
    default:
      throw new EvalError(`Unknown file method '${method}'.`);
  }
}

function callLinkMethod(link: BaseLink, method: string, args: readonly BaseValue[], runtime: Runtime): BaseValue {
  switch (method) {
    case "asFile": {
      const found =
        runtime.ctx.recordsById?.get(link.target) ?? runtime.ctx.recordsByName?.get(link.target.toLowerCase());
      return found !== undefined ? { kind: "file", record: found } : null;
    }
    case "linksTo": {
      const target = args[0] ?? null;
      if (isFile(target)) return linkMatchesRecord(link, target.record);
      if (isLink(target)) return link.target === target.target;
      if (typeof target === "string") return link.target === target || link.label === target;
      return false;
    }
    default:
      throw new EvalError(`Unknown link method '${method}'.`);
  }
}

function callStringMethod(str: string, method: string, args: readonly BaseValue[]): BaseValue {
  switch (method) {
    case "contains":
      return str.includes(valueToString(args[0] ?? null));
    case "containsAny":
      return args.some((arg) => str.includes(valueToString(arg)));
    case "containsAll":
      return args.every((arg) => str.includes(valueToString(arg)));
    case "startsWith":
      return str.startsWith(valueToString(args[0] ?? null));
    case "endsWith":
      return str.endsWith(valueToString(args[0] ?? null));
    case "lower":
      return str.toLowerCase();
    case "upper":
      return str.toUpperCase();
    case "trim":
      return str.trim();
    case "slice": {
      const start = toNumber(args[0] ?? null) ?? 0;
      const end = args[1] !== undefined ? (toNumber(args[1]) ?? undefined) : undefined;
      return str.slice(start, end);
    }
    case "split": {
      const sep = valueToString(args[0] ?? null);
      const limit = args[1] !== undefined ? (toNumber(args[1]) ?? undefined) : undefined;
      return str.split(sep, limit);
    }
    case "replace": {
      const search = valueToString(args[0] ?? null);
      const replacement = valueToString(args[1] ?? null);
      return str.split(search).join(replacement);
    }
    case "title":
      return str.replace(/\b\w/g, (ch) => ch.toUpperCase());
    default:
      throw new EvalError(`Unknown string method '${method}'.`);
  }
}

function callNumberMethod(num: number, method: string, args: readonly BaseValue[]): BaseValue {
  switch (method) {
    case "abs":
      return Math.abs(num);
    case "ceil":
      return Math.ceil(num);
    case "floor":
      return Math.floor(num);
    case "round": {
      const digits = toNumber(args[0] ?? null) ?? 0;
      const factor = 10 ** Math.max(0, Math.min(10, Math.trunc(digits)));
      return Math.round(num * factor) / factor;
    }
    case "toFixed": {
      const digits = Math.max(0, Math.min(20, Math.trunc(toNumber(args[0] ?? null) ?? 0)));
      return num.toFixed(digits);
    }
    default:
      throw new EvalError(`Unknown number method '${method}'.`);
  }
}

function callListMethod(list: readonly BaseValue[], method: string, args: readonly BaseValue[]): BaseValue {
  switch (method) {
    case "contains": {
      const needle = args[0] ?? null;
      return list.some((item) => valuesEqual(item, needle));
    }
    case "containsAny":
      return args.some((needle) => list.some((item) => valuesEqual(item, needle)));
    case "containsAll":
      return args.every((needle) => list.some((item) => valuesEqual(item, needle)));
    case "join":
      return list.map(valueToString).join(args[0] !== undefined ? valueToString(args[0]) : ", ");
    case "unique": {
      const out: BaseValue[] = [];
      for (const item of list) {
        if (!out.some((existing) => valuesEqual(existing, item))) out.push(item);
      }
      return out;
    }
    case "sort":
      return [...list].sort((a, b) => compareBaseValues(a, b, "asc"));
    case "reverse":
      return [...list].reverse();
    case "slice": {
      const start = toNumber(args[0] ?? null) ?? 0;
      const end = args[1] !== undefined ? (toNumber(args[1]) ?? undefined) : undefined;
      return list.slice(start, end);
    }
    case "flat": {
      const out: BaseValue[] = [];
      for (const item of list) {
        if (Array.isArray(item)) out.push(...item);
        else out.push(item);
      }
      return out;
    }
    case "sum": {
      const nums = list.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      return nums.reduce((acc, n) => acc + n, 0);
    }
    case "mean": {
      const nums = list.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      return nums.length === 0 ? null : nums.reduce((acc, n) => acc + n, 0) / nums.length;
    }
    case "median": {
      const nums = list.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
      if (nums.length === 0) return null;
      const mid = Math.floor(nums.length / 2);
      return nums.length % 2 === 1 ? (nums[mid] ?? null) : ((nums[mid - 1] ?? 0) + (nums[mid] ?? 0)) / 2;
    }
    case "stddev": {
      const nums = list.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      if (nums.length === 0) return null;
      const avg = nums.reduce((acc, n) => acc + n, 0) / nums.length;
      const variance = nums.reduce((acc, n) => acc + (n - avg) ** 2, 0) / nums.length;
      return Math.sqrt(variance);
    }
    case "min": {
      const nums = list.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      return nums.length === 0 ? null : Math.min(...nums);
    }
    case "max": {
      const nums = list.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      return nums.length === 0 ? null : Math.max(...nums);
    }
    default:
      throw new EvalError(`Unknown list method '${method}'.`);
  }
}

function callDateMethod(date: BaseDate, method: string, args: readonly BaseValue[], runtime: Runtime): BaseValue {
  switch (method) {
    case "date": {
      const d = new Date(date.ms);
      return { kind: "date", ms: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()), hasTime: false };
    }
    case "time":
      return formatDate(date, "HH:mm:ss");
    case "format":
      return formatDate(date, valueToString(args[0] ?? null) || "YYYY-MM-DD");
    case "relative": {
      const diffMs = date.ms - runtime.nowMs;
      const absDays = Math.round(Math.abs(diffMs) / MS_PER_DAY);
      if (absDays === 0) return "today";
      return diffMs < 0 ? `${absDays}d ago` : `in ${absDays}d`;
    }
    default:
      throw new EvalError(`Unknown date method '${method}'.`);
  }
}

function recordHasTag(record: BaseRecord, rawNeedle: string): boolean {
  const needle = foldTag(rawNeedle.replace(/^#/, ""));
  if (needle === "") return false;
  return record.tags.some((tag) => {
    const folded = foldTag(tag.replace(/^#/, ""));
    return folded === needle || folded.startsWith(`${needle}/`);
  });
}

function recordHasLink(record: BaseRecord, target: BaseValue): boolean {
  if (target === null) return false;
  if (isFile(target)) return record.links.includes(target.record.id);
  if (isLink(target)) return record.links.includes(target.target);
  if (typeof target === "string") return record.links.includes(target);
  return false;
}

function linkMatchesRecord(link: BaseLink, record: BaseRecord): boolean {
  return link.target === record.id || link.target.toLowerCase() === record.name.toLowerCase();
}

function isEmptyValue(value: BaseValue): boolean {
  if (value === null) return true;
  if (typeof value === "string") return value.length === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (isObject(value)) return Object.keys(value.entries).length === 0;
  return false;
}

function toNumber(value: BaseValue): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function numericAggregate(values: readonly BaseValue[], op: (a: number, b: number) => number): number | null {
  const flat = values.flatMap((v) => (Array.isArray(v) ? v : [v]));
  let acc: number | null = null;
  for (const item of flat) {
    const num = toNumber(item);
    if (num === null) continue;
    acc = acc === null ? num : op(acc, num);
  }
  return acc;
}

/** Parses ISO date strings (`YYYY-MM-DD` or `YYYY-MM-DDTHH:mm[:ss]`). */
export function parseDateString(raw: string): BaseDate | null {
  const trimmed = raw.trim();
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnly !== null) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const ms = Date.UTC(year, month - 1, day);
    const check = new Date(ms);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
      return null;
    }
    return { kind: "date", ms, hasTime: false };
  }
  const dateTime = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:Z)?$/.exec(trimmed);
  if (dateTime !== null) {
    const ms = Date.UTC(
      Number(dateTime[1]),
      Number(dateTime[2]) - 1,
      Number(dateTime[3]),
      Number(dateTime[4]),
      Number(dateTime[5]),
      Number(dateTime[6] ?? "0"),
    );
    return Number.isFinite(ms) ? { kind: "date", ms, hasTime: true } : null;
  }
  return null;
}

/** Parses Obsidian Bases duration strings such as `7d`, `2w`, `12h`, `30m`, `1y`. */
export function parseDurationString(raw: string): BaseDuration | null {
  const match = /^(-?\d+(?:\.\d+)?)\s*(y|years?|M|months?|w|weeks?|d|days?|h|hours?|m|minutes?|s|seconds?)$/.exec(
    raw.trim(),
  );
  if (match === null) return null;
  const amount = Number(match[1]);
  const unit = match[2] ?? "";
  if (!Number.isFinite(amount)) return null;
  switch (unit) {
    case "y":
    case "year":
    case "years":
      return { kind: "duration", ms: amount * 365 * MS_PER_DAY };
    case "M":
    case "month":
    case "months":
      return { kind: "duration", ms: amount * 30 * MS_PER_DAY };
    case "w":
    case "week":
    case "weeks":
      return { kind: "duration", ms: amount * 7 * MS_PER_DAY };
    case "d":
    case "day":
    case "days":
      return { kind: "duration", ms: amount * MS_PER_DAY };
    case "h":
    case "hour":
    case "hours":
      return { kind: "duration", ms: amount * MS_PER_HOUR };
    case "m":
    case "minute":
    case "minutes":
      return { kind: "duration", ms: amount * MS_PER_MINUTE };
    case "s":
    case "second":
    case "seconds":
      return { kind: "duration", ms: amount * MS_PER_SECOND };
    default:
      return null;
  }
}

function formatDate(date: BaseDate, pattern: string): string {
  const d = new Date(date.ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return pattern
    .replace(/YYYY/g, String(d.getUTCFullYear()))
    .replace(/MM/g, pad(d.getUTCMonth() + 1))
    .replace(/DD/g, pad(d.getUTCDate()))
    .replace(/HH/g, pad(d.getUTCHours()))
    .replace(/mm/g, pad(d.getUTCMinutes()))
    .replace(/ss/g, pad(d.getUTCSeconds()));
}

function isDate(value: BaseValue): value is BaseDate {
  return typeof value === "object" && value !== null && "kind" in value && value.kind === "date";
}

function isDuration(value: BaseValue): value is BaseDuration {
  return typeof value === "object" && value !== null && "kind" in value && value.kind === "duration";
}

function isLink(value: BaseValue): value is BaseLink {
  return typeof value === "object" && value !== null && "kind" in value && value.kind === "link";
}

function isFile(value: BaseValue): value is BaseFileValue {
  return typeof value === "object" && value !== null && "kind" in value && value.kind === "file";
}

function isObject(value: BaseValue): value is BaseObject {
  return typeof value === "object" && value !== null && "kind" in value && value.kind === "object";
}
