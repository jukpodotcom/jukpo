// Pure helpers for Base view drafts: live row filtering, YAML view updates, new-view appending, and line diffs.
import type { BaseViewType } from "@jukpo/core/bases";
import type { BaseCellValue, BaseColumnSpec, BaseResultRow } from "../../bridge";

export type BaseFilterOp = "is" | "is_not" | "contains";
export type BaseFilterCombinator = "and" | "or";

export type BaseFilterRule = {
  property: string;
  op: BaseFilterOp;
  value: string;
};

export type BaseSortOverride = {
  colId: string;
  direction: "asc" | "desc";
};

export type BaseViewDraft = {
  type?: BaseViewType;
  filters: BaseFilterRule[];
  filterCombinator: BaseFilterCombinator;
  /** `undefined` inherits saved sort; `null` clears sort; array overrides with 1+ multi-column sort rules. */
  sort?: BaseSortOverride[] | null;
  /** `undefined` inherits saved groupBy; `null` clears groupBy ("none"); string overrides groupBy. */
  groupBy?: string | null;
  /** `undefined` inherits saved order; string[] overrides visible columns (file.name is always first). */
  order?: string[];
  /** Per-column summary overrides (`null` clears a saved summary for that column). */
  summaries?: Record<string, string | null>;
  /** Per-column pixel width overrides from dragging Table column borders. */
  columnSize?: Record<string, number>;
};

export function createEmptyDraft(): BaseViewDraft {
  return { filters: [], filterCombinator: "and" };
}

export function isDraftDirty(draft: BaseViewDraft, savedType: BaseViewType, savedGroupBy: string | null): boolean {
  const typeDirty = draft.type !== undefined && draft.type !== savedType;
  const filtersDirty = draft.filters.some((f) => f.value.trim() !== "");
  const sortDirty = draft.sort !== undefined;
  const groupDirty =
    draft.groupBy !== undefined && (draft.groupBy === null ? savedGroupBy !== null : draft.groupBy !== savedGroupBy);
  const orderDirty = draft.order !== undefined;
  const summariesDirty = draft.summaries !== undefined && Object.keys(draft.summaries).length > 0;
  const colSizeDirty = draft.columnSize !== undefined && Object.keys(draft.columnSize).length > 0;
  return typeDirty || filtersDirty || sortDirty || groupDirty || orderDirty || summariesDirty || colSizeDirty;
}

/** Converts a UI filter rule into an Obsidian `.base` expression string understood by `@jukpo/core/bases`. */
export function filterRuleToExpr(rule: BaseFilterRule): string {
  const escaped = rule.value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  if (rule.op === "is") return `${rule.property} == "${escaped}"`;
  if (rule.op === "is_not") return `${rule.property} != "${escaped}"`;
  return `${rule.property}.contains("${escaped}")`;
}

/** Applies unsaved draft filter rules (AND or OR) to the current result rows in the client. */
export function applyDraftFilters(
  rows: readonly BaseResultRow[],
  rules: readonly BaseFilterRule[],
  combinator: BaseFilterCombinator = "and",
): readonly BaseResultRow[] {
  const active = rules.filter((r) => r.value.trim() !== "");
  if (active.length === 0) return rows;
  const matchesRule = (row: BaseResultRow, rule: BaseFilterRule): boolean => {
    const needle = rule.value.trim().toLowerCase();
    const values = rowFieldValues(row, rule.property);
    if (rule.op === "is") return values.some((v) => v.toLowerCase() === needle);
    if (rule.op === "is_not") return !values.some((v) => v.toLowerCase() === needle);
    return values.some((v) => v.toLowerCase().includes(needle));
  };
  return rows.filter((row) =>
    combinator === "or"
      ? active.some((rule) => matchesRule(row, rule))
      : active.every((rule) => matchesRule(row, rule)),
  );
}

function rowFieldValues(row: BaseResultRow, prop: string): string[] {
  if (prop === "file.name") return [row.name];
  if (prop === "file.folder") return [row.folder];
  const cell = row.cells[prop];
  if (cell !== undefined) {
    if (cell.kind === "list") return [...cell.items];
    const text = cellToText(cell);
    return text === "" ? [] : [text];
  }
  return [];
}

/** Pure text representation of a cell value for filtering, sorting, and grouping. */
export function cellToText(cell: BaseCellValue): string {
  switch (cell.kind) {
    case "empty":
      return "";
    case "boolean":
      return cell.value ? "true" : "false";
    case "number":
      return String(cell.value);
    case "string":
      return cell.value;
    case "date":
      return cell.display;
    case "link":
      return cell.label;
    case "list":
      return cell.items.join(", ");
    case "error":
      return cell.message;
  }
}

/** Applies a view draft's overrides into the matching view block of a `.base` YAML string. */
export function applyViewDraftToYaml(yaml: string, viewName: string, draft: BaseViewDraft): string {
  const lines = yaml.replace(/\r\n?/g, "\n").split("\n");
  let viewStart = -1;
  let viewEnd = lines.length;
  let firstViewStart = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*-\s+(?:type|name):/.test(line)) {
      if (firstViewStart === -1) firstViewStart = i;
      if (viewStart !== -1) {
        viewEnd = i;
        break;
      }
    }
    const nameMatch = /^\s*(?:-\s+)?name:\s*["']?(.+?)["']?\s*$/.exec(line);
    if (nameMatch !== null && nameMatch[1]?.trim() === viewName) {
      let back = i;
      while (back > 0 && !/^\s*-\s+/.test(lines[back] ?? "")) back--;
      viewStart = back;
    }
  }
  if (viewStart === -1) viewStart = firstViewStart;
  if (viewStart === -1) {
    return appendViewToYaml(yaml, viewName, draft, draft.type ?? "table");
  }

  let block = lines.slice(viewStart, viewEnd);
  const itemIndentMatch = /^(\s*)-\s+/.exec(block[0] ?? "");
  const baseIndent = itemIndentMatch?.[1] ?? "  ";
  const fieldIndent = `${baseIndent}  `;

  if (draft.type !== undefined) {
    let replaced = false;
    for (let i = 0; i < block.length; i++) {
      const cur = block[i] ?? "";
      if (/^\s*(?:-\s+)?type:\s*/.test(cur)) {
        block[i] = cur.replace(/(type:\s*)\S+/, `$1${draft.type}`);
        replaced = true;
        break;
      }
    }
    if (!replaced) block.splice(1, 0, `${fieldIndent}type: ${draft.type}`);
  }

  if (draft.groupBy !== undefined) {
    block = removeYamlField(block, "groupBy");
    if (draft.groupBy !== null && draft.groupBy !== "") {
      block.push(`${fieldIndent}groupBy: ${draft.groupBy}`);
    }
  }

  if (draft.sort !== undefined) {
    block = removeYamlField(block, "sort");
    if (draft.sort !== null && draft.sort.length > 0) {
      block.push(`${fieldIndent}sort:`);
      for (const rule of draft.sort) {
        block.push(
          `${fieldIndent}  - property: ${rule.colId}`,
          `${fieldIndent}    direction: ${rule.direction.toUpperCase()}`,
        );
      }
    }
  }

  const activeFilters = draft.filters.filter((f) => f.value.trim() !== "");
  if (activeFilters.length > 0) {
    block = removeYamlField(block, "filters");
    if (activeFilters.length === 1 && activeFilters[0] !== undefined) {
      block.push(`${fieldIndent}filters: '${escapeSingleQuoted(filterRuleToExpr(activeFilters[0]))}'`);
    } else {
      block.push(`${fieldIndent}filters:`, `${fieldIndent}  ${draft.filterCombinator}:`);
      for (const rule of activeFilters) {
        block.push(`${fieldIndent}    - '${escapeSingleQuoted(filterRuleToExpr(rule))}'`);
      }
    }
  }

  if (draft.order !== undefined) {
    block = removeYamlField(block, "order");
    const list = draft.order.includes("file.name") ? draft.order : ["file.name", ...draft.order];
    block.push(`${fieldIndent}order: [${list.join(", ")}]`);
  }

  if (draft.summaries !== undefined) {
    const merged = mergeSavedSummaries(block, draft.summaries);
    block = removeYamlField(block, "summaries");
    if (Object.keys(merged).length > 0) {
      block.push(`${fieldIndent}summaries:`);
      for (const [col, kind] of Object.entries(merged)) {
        block.push(`${fieldIndent}  ${col}: ${formatYamlScalar(kind)}`);
      }
    }
  }

  if (draft.columnSize !== undefined && Object.keys(draft.columnSize).length > 0) {
    const merged = mergeSavedColumnSizes(block, draft.columnSize);
    block = removeYamlField(block, "columnSize");
    if (Object.keys(merged).length > 0) {
      block.push(`${fieldIndent}columnSize:`);
      for (const [col, width] of Object.entries(merged)) {
        block.push(`${fieldIndent}  ${col}: ${Math.round(width)}`);
      }
    }
  }

  return [...lines.slice(0, viewStart), ...block, ...lines.slice(viewEnd)].join("\n");
}

/** Appends a new view block to `views:` in the `.base` YAML string. */
export function appendViewToYaml(
  yaml: string,
  newName: string,
  draft: BaseViewDraft,
  fallbackType: BaseViewType,
): string {
  const trimmed = yaml.replace(/\r\n?/g, "\n").trimEnd();
  const viewType = draft.type ?? fallbackType;
  const safeName = /[:#[\]{},&*?|>!'"%@`]/.test(newName) ? `"${newName.replace(/"/g, '\\"')}"` : newName;
  const newLines: string[] = [`  - type: ${viewType}`, `    name: ${safeName}`];

  if (draft.groupBy !== undefined && draft.groupBy !== null && draft.groupBy !== "") {
    newLines.push(`    groupBy: ${draft.groupBy}`);
  }
  const activeFilters = draft.filters.filter((f) => f.value.trim() !== "");
  if (activeFilters.length === 1 && activeFilters[0] !== undefined) {
    newLines.push(`    filters: '${escapeSingleQuoted(filterRuleToExpr(activeFilters[0]))}'`);
  } else if (activeFilters.length > 1) {
    newLines.push(`    filters:`, `      ${draft.filterCombinator}:`);
    for (const rule of activeFilters) {
      newLines.push(`        - '${escapeSingleQuoted(filterRuleToExpr(rule))}'`);
    }
  }
  if (draft.sort !== undefined && draft.sort !== null && draft.sort.length > 0) {
    newLines.push(`    sort:`);
    for (const rule of draft.sort) {
      newLines.push(`      - property: ${rule.colId}`, `        direction: ${rule.direction.toUpperCase()}`);
    }
  }
  if (draft.order !== undefined) {
    const list = draft.order.includes("file.name") ? draft.order : ["file.name", ...draft.order];
    newLines.push(`    order: [${list.join(", ")}]`);
  }
  if (draft.summaries !== undefined) {
    const entries = Object.entries(draft.summaries).filter((entry): entry is [string, string] => entry[1] !== null);
    if (entries.length > 0) {
      newLines.push(`    summaries:`);
      for (const [col, kind] of entries) {
        newLines.push(`      ${col}: ${formatYamlScalar(kind)}`);
      }
    }
  }
  if (draft.columnSize !== undefined && Object.keys(draft.columnSize).length > 0) {
    newLines.push(`    columnSize:`);
    for (const [col, width] of Object.entries(draft.columnSize)) {
      newLines.push(`      ${col}: ${Math.round(width)}`);
    }
  }

  if (/^views:\s*$/m.test(trimmed)) {
    return `${trimmed}\n${newLines.join("\n")}\n`;
  }
  if (trimmed === "") {
    return `views:\n${newLines.join("\n")}\n`;
  }
  return `${trimmed}\n\nviews:\n${newLines.join("\n")}\n`;
}

function removeYamlField(block: readonly string[], fieldName: string): string[] {
  const cleaned: string[] = [];
  const pattern = new RegExp(`^(\\s*)${fieldName}:\\s*`);
  let skipping = false;
  let fieldIndentLen = 0;

  for (const cur of block) {
    const match = pattern.exec(cur);
    if (match !== null) {
      skipping = true;
      fieldIndentLen = (match[1] ?? "").length;
      continue;
    }
    if (skipping) {
      const curIndent = /^(\s*)/.exec(cur)?.[1]?.length ?? 0;
      if (cur.trim() === "" || curIndent > fieldIndentLen) continue;
      skipping = false;
    }
    cleaned.push(cur);
  }
  return cleaned;
}

/** Renames a view's `name:` field inside the `.base` YAML string. */
export function renameViewInYaml(yaml: string, oldName: string, newName: string): string {
  const trimmedNew = newName.trim();
  if (trimmedNew === "" || trimmedNew === oldName) return yaml;
  const lines = yaml.replace(/\r\n?/g, "\n").split("\n");
  const safeName = formatYamlScalar(trimmedNew);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const match = /^(\s*(?:-\s+)?name:\s*)["']?(.+?)["']?\s*$/.exec(line);
    if (match !== null && match[2]?.trim() === oldName) {
      lines[i] = `${match[1] ?? "    name: "}${safeName}`;
      return lines.join("\n");
    }
  }
  return yaml;
}

/** Removes a named view block from `views:` in the `.base` YAML string (keeps at least one view). */
export function deleteViewFromYaml(yaml: string, viewName: string): string {
  const lines = yaml.replace(/\r\n?/g, "\n").split("\n");
  const starts: number[] = [];
  let targetIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*-\s+(?:type|name):/.test(line)) starts.push(i);
    const match = /^\s*(?:-\s+)?name:\s*["']?(.+?)["']?\s*$/.exec(line);
    if (match !== null && match[1]?.trim() === viewName && starts.length > 0) {
      targetIdx = starts.length - 1;
    }
  }
  if (targetIdx === -1 || starts.length <= 1) return yaml;
  const start = starts[targetIdx] ?? 0;
  const end = starts[targetIdx + 1] ?? lines.length;
  return [...lines.slice(0, start), ...lines.slice(end)].join("\n");
}

/** Adds or updates a formula entry under top-level `formulas:` in the `.base` YAML string. */
export function setFormulaInYaml(yaml: string, name: string, expr: string): string {
  const cleanName = name.trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  const cleanExpr = expr.trim();
  if (cleanName === "" || cleanExpr === "") return yaml;
  const entryLine = `  ${cleanName}: '${escapeSingleQuoted(cleanExpr)}'`;
  const lines = yaml.replace(/\r\n?/g, "\n").split("\n");
  const startIdx = lines.findIndex((line) => /^formulas:\s*$/.test(line));
  if (startIdx === -1) {
    const trimmed = yaml.replace(/\r\n?/g, "\n").trimEnd();
    return trimmed === "" ? `formulas:\n${entryLine}\n` : `formulas:\n${entryLine}\n\n${trimmed}\n`;
  }
  let endIdx = lines.length;
  const keyPattern = new RegExp(`^\\s+${escapeRegExp(cleanName)}:\\s*`);
  for (let i = startIdx + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line.trim() !== "" && !/^\s+/.test(line)) {
      endIdx = i;
      break;
    }
    if (keyPattern.test(line)) {
      lines[i] = entryLine;
      return lines.join("\n");
    }
  }
  lines.splice(endIdx, 0, entryLine);
  return lines.join("\n");
}

/** Removes a named formula from top-level `formulas:` in the `.base` YAML string. */
export function deleteFormulaFromYaml(yaml: string, name: string): string {
  const lines = yaml.replace(/\r\n?/g, "\n").split("\n");
  const startIdx = lines.findIndex((line) => /^formulas:\s*$/.test(line));
  if (startIdx === -1) return yaml;
  const keyPattern = new RegExp(`^\\s+${escapeRegExp(name)}:\\s*`);
  let removedIdx = -1;
  let remaining = 0;
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line.trim() !== "" && !/^\s+/.test(line)) {
      endIdx = i;
      break;
    }
    if (keyPattern.test(line)) removedIdx = i;
    else if (line.trim() !== "") remaining += 1;
  }
  if (removedIdx === -1) return yaml;
  if (remaining === 0) {
    lines.splice(startIdx, endIdx - startIdx);
  } else {
    lines.splice(removedIdx, 1);
  }
  return lines.join("\n").replace(/^\n+/, "");
}

/** Computes a built-in Obsidian column summary value over a column's rendered cells. */
export function computeSummaryLabel(cells: readonly BaseCellValue[], summaryKind: string): string {
  const kind = summaryKind.trim().toLowerCase();
  if (kind === "empty") {
    const count = cells.filter((c) => c.kind === "empty" || (c.kind === "list" && c.items.length === 0)).length;
    return `Empty ${count}`;
  }
  if (kind === "filled") {
    const count = cells.filter((c) => c.kind !== "empty" && !(c.kind === "list" && c.items.length === 0)).length;
    return `Filled ${count}`;
  }
  if (kind === "unique") {
    const seen = new Set<string>();
    for (const c of cells) {
      const text = cellToText(c);
      if (text !== "") seen.add(text);
    }
    return `Unique ${seen.size}`;
  }
  if (kind === "checked") {
    const count = cells.filter((c) => c.kind === "boolean" && c.value).length;
    return `Checked ${count}`;
  }
  if (kind === "unchecked") {
    const count = cells.filter((c) => c.kind === "boolean" && !c.value).length;
    return `Unchecked ${count}`;
  }
  if (kind === "sum" || kind === "average" || kind === "min" || kind === "max" || kind === "range") {
    const nums = cells
      .filter((c): c is Extract<BaseCellValue, { kind: "number" }> => c.kind === "number")
      .map((c) => c.value);
    if (nums.length === 0) return `${summaryKind} —`;
    if (kind === "sum") return `Sum ${formatNum(nums.reduce((a, b) => a + b, 0))}`;
    if (kind === "average") return `Avg ${formatNum(nums.reduce((a, b) => a + b, 0) / nums.length)}`;
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    if (kind === "min") return `Min ${formatNum(min)}`;
    if (kind === "max") return `Max ${formatNum(max)}`;
    return `Range ${formatNum(max - min)}`;
  }
  if (kind === "earliest" || kind === "latest") {
    const dates = cells.filter((c): c is Extract<BaseCellValue, { kind: "date" }> => c.kind === "date");
    if (dates.length === 0) return `${summaryKind} —`;
    dates.sort((a, b) => a.iso.localeCompare(b.iso));
    const chosen = kind === "earliest" ? dates[0] : dates[dates.length - 1];
    return `${kind === "earliest" ? "Earliest" : "Latest"} ${chosen?.display ?? "—"}`;
  }
  return "";
}

/** Serializes visible columns and rows into RFC-4180 CSV text for clipboard copy / export. */
export function rowsToCsv(columns: readonly BaseColumnSpec[], rows: readonly BaseResultRow[]): string {
  const escCsv = (raw: string): string => (/[",\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw);
  const header = columns.map((col) => escCsv(col.label)).join(",");
  const lines = rows.map((row) =>
    columns
      .map((col) => {
        if (col.id === "file.name") return escCsv(row.name);
        return escCsv(cellToText(row.cells[col.id] ?? { kind: "empty" }));
      })
      .join(","),
  );
  return [header, ...lines].join("\n");
}

function formatNum(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "");
}

function mergeSavedColumnSizes(
  block: readonly string[],
  overrides: Readonly<Record<string, number>>,
): Record<string, number> {
  const out: Record<string, number> = {};
  let inColSize = false;
  let baseIndentLen = 0;
  for (const cur of block) {
    const startMatch = /^(\s*)columnSize:\s*$/.exec(cur);
    if (startMatch !== null) {
      inColSize = true;
      baseIndentLen = (startMatch[1] ?? "").length;
      continue;
    }
    if (inColSize) {
      const curIndent = /^(\s*)/.exec(cur)?.[1]?.length ?? 0;
      if (cur.trim() !== "" && curIndent <= baseIndentLen) {
        inColSize = false;
        continue;
      }
      const entryMatch = /^\s+([^:\s]+):\s*(\d+)\s*$/.exec(cur);
      if (entryMatch !== null && entryMatch[1] !== undefined && entryMatch[2] !== undefined) {
        out[entryMatch[1]] = Number(entryMatch[2]);
      }
    }
  }
  for (const [col, width] of Object.entries(overrides)) {
    out[col] = Math.round(width);
  }
  return out;
}

function mergeSavedSummaries(
  block: readonly string[],
  overrides: Readonly<Record<string, string | null>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  let inSummaries = false;
  let baseIndentLen = 0;
  for (const cur of block) {
    const startMatch = /^(\s*)summaries:\s*$/.exec(cur);
    if (startMatch !== null) {
      inSummaries = true;
      baseIndentLen = (startMatch[1] ?? "").length;
      continue;
    }
    if (inSummaries) {
      const curIndent = /^(\s*)/.exec(cur)?.[1]?.length ?? 0;
      if (cur.trim() !== "" && curIndent <= baseIndentLen) {
        inSummaries = false;
        continue;
      }
      const entryMatch = /^\s+([^:\s]+):\s*["']?(.+?)["']?\s*$/.exec(cur);
      if (entryMatch !== null && entryMatch[1] !== undefined && entryMatch[2] !== undefined) {
        out[entryMatch[1]] = entryMatch[2].trim();
      }
    }
  }
  for (const [col, val] of Object.entries(overrides)) {
    if (val === null) delete out[col];
    else out[col] = val;
  }
  return out;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatYamlScalar(value: string): string {
  return /[:#[\]{},&*?|>!'"%@`]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

function escapeSingleQuoted(value: string): string {
  return value.replace(/'/g, "''");
}
