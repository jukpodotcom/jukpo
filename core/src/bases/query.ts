// Pure query execution engine for Obsidian Bases over a Space's BaseRecords.
// Evaluates global + view filters, lazy memoized formulas, multi-column sorting, grouping, and limits.

import {
  compareBaseValues,
  createRecordEvaluator,
  isTruthy,
  valueToString,
  type BaseRecord,
  type BaseValue,
} from "./eval";
import type { BaseDefinition, BaseFilterNode, BaseViewDefinition } from "./schema";

export type BaseRow = {
  readonly record: BaseRecord;
  readonly values: Readonly<Record<string, BaseValue>>;
  readonly errors: Readonly<Record<string, string>>;
};

export type BaseGroup = {
  readonly key: BaseValue;
  readonly label: string;
  readonly rows: readonly BaseRow[];
};

export type BaseQueryOptions = {
  readonly viewName?: string;
  readonly host?: BaseRecord;
  readonly nowMs?: number;
};

export type BaseQueryResult = {
  readonly view: BaseViewDefinition;
  readonly columns: readonly string[];
  readonly rows: readonly BaseRow[];
  readonly groups?: readonly BaseGroup[];
  readonly totalMatched: number;
};

/** Evaluates a parsed BaseDefinition against a set of BaseRecords for one view. */
export function evaluateBase(
  definition: BaseDefinition,
  records: readonly BaseRecord[],
  options: BaseQueryOptions = {},
): BaseQueryResult {
  const view = selectView(definition, options.viewName);
  const nowMs = options.nowMs ?? Date.now();

  const recordsById = new Map<string, BaseRecord>();
  const recordsByName = new Map<string, BaseRecord>();
  for (const record of records) {
    recordsById.set(record.id, record);
    const lower = record.name.toLowerCase();
    if (!recordsByName.has(lower)) recordsByName.set(lower, record);
  }

  const sortProps = view.sort ?? [];
  const groupProp = view.groupBy?.property;

  type EvaluatedEntry = {
    readonly row: BaseRow;
    readonly sortKeys: readonly BaseValue[];
    readonly groupKey: BaseValue;
  };

  const matchedRecords: {
    readonly record: BaseRecord;
    readonly evaluator: ReturnType<typeof createRecordEvaluator>;
  }[] = [];

  for (const record of records) {
    const evaluator = createRecordEvaluator({
      record,
      ...(options.host !== undefined ? { host: options.host } : {}),
      formulas: definition.formulas,
      recordsById,
      recordsByName,
      nowMs,
    });

    if (definition.filters !== undefined && !matchesFilter(definition.filters, evaluator)) continue;
    if (view.filters !== undefined && !matchesFilter(view.filters, evaluator)) continue;
    matchedRecords.push({ record, evaluator });
  }

  const columns = resolveColumns(definition, view, matchedRecords);

  const matched: EvaluatedEntry[] = [];

  for (const { record, evaluator } of matchedRecords) {
    const values: Record<string, BaseValue> = Object.create(null);
    const errors: Record<string, string> = Object.create(null);

    for (const col of columns) {
      const res = evaluator.resolvePropertyRef(col);
      if (res.ok) values[col] = res.value;
      else {
        values[col] = null;
        errors[col] = res.error;
      }
    }

    const sortKeys: BaseValue[] = [];
    for (const rule of sortProps) {
      if (rule.property in values) {
        sortKeys.push(values[rule.property] ?? null);
      } else {
        const res = evaluator.resolvePropertyRef(rule.property);
        sortKeys.push(res.ok ? res.value : null);
      }
    }

    let groupKey: BaseValue = null;
    if (groupProp !== undefined) {
      if (groupProp in values) {
        groupKey = values[groupProp] ?? null;
      } else {
        const res = evaluator.resolvePropertyRef(groupProp);
        groupKey = res.ok ? res.value : null;
      }
    }

    matched.push({ row: { record, values, errors }, sortKeys, groupKey });
  }

  if (sortProps.length > 0) {
    matched.sort((a, b) => {
      for (let i = 0; i < sortProps.length; i++) {
        const rule = sortProps[i];
        if (rule === undefined) continue;
        const cmp = compareBaseValues(a.sortKeys[i] ?? null, b.sortKeys[i] ?? null, rule.direction);
        if (cmp !== 0) return cmp;
      }
      return a.row.record.id.localeCompare(b.row.record.id);
    });
  }

  const totalMatched = matched.length;
  const limited = view.limit !== undefined ? matched.slice(0, view.limit) : matched;
  const rows = limited.map((entry) => entry.row);

  if (view.groupBy === undefined) {
    return { view, columns, rows, totalMatched };
  }

  const groupBuckets = new Map<string, { key: BaseValue; rows: BaseRow[] }>();
  for (const entry of limited) {
    const label = entry.groupKey === null ? "" : valueToString(entry.groupKey);
    let bucket = groupBuckets.get(label);
    if (bucket === undefined) {
      bucket = { key: entry.groupKey, rows: [] };
      groupBuckets.set(label, bucket);
    }
    bucket.rows.push(entry.row);
  }

  const groups: BaseGroup[] = [...groupBuckets.entries()]
    .sort((a, b) => compareBaseValues(a[1].key, b[1].key, view.groupBy?.direction ?? "asc"))
    .map(([label, bucket]) => ({ key: bucket.key, label, rows: bucket.rows }));

  return { view, columns, rows, groups, totalMatched };
}

function selectView(definition: BaseDefinition, viewName: string | undefined): BaseViewDefinition {
  if (viewName !== undefined) {
    const found = definition.views.find((v) => v.name === viewName);
    if (found !== undefined) return found;
  }
  return definition.views[0] ?? { type: "table", name: "Table" };
}

function resolveColumns(
  definition: BaseDefinition,
  view: BaseViewDefinition,
  matched: readonly { readonly record: BaseRecord }[],
): readonly string[] {
  if (view.order !== undefined && view.order.length > 0) return view.order;
  const cols: string[] = ["file.name"];
  for (const key of Object.keys(definition.formulas)) {
    cols.push(`formula.${key}`);
  }
  const discovered = new Set<string>();
  for (const { record } of matched) {
    for (const key of Object.keys(record.properties)) discovered.add(key);
  }
  if (discovered.size > 0) {
    const sorted = [...discovered].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    for (const key of sorted) cols.push(key);
  } else {
    cols.push("file.folder", "file.tags");
  }
  return cols;
}

function matchesFilter(node: BaseFilterNode, evaluator: ReturnType<typeof createRecordEvaluator>): boolean {
  switch (node.kind) {
    case "expr": {
      const res = evaluator.eval(node.expr);
      return res.ok && isTruthy(res.value);
    }
    case "and":
      return node.children.every((child) => matchesFilter(child, evaluator));
    case "or":
      return node.children.some((child) => matchesFilter(child, evaluator));
    case "not":
      return !node.children.every((child) => matchesFilter(child, evaluator));
  }
}
