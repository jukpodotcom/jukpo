// Pure helpers for Base view drafts: live row filtering, YAML view updates, new-view appending, and line diffs.
import type { BaseViewType } from "@jukpo/core/bases";
import type { BaseCellValue, BaseResultRow } from "../../bridge";

export type BaseFilterOp = "is" | "is_not" | "contains";

export type BaseFilterRule = {
  property: string;
  op: BaseFilterOp;
  value: string;
};

export type BaseSortOverride = {
  readonly colId: string;
  readonly direction: "asc" | "desc";
};

export type BaseViewDraft = {
  type?: BaseViewType;
  filters: BaseFilterRule[];
  /** `undefined` inherits saved sort; `null` explicitly clears sort; object overrides sort. */
  sort?: BaseSortOverride | null;
  /** `undefined` inherits saved groupBy; `null` clears groupBy ("none"); string overrides groupBy. */
  groupBy?: string | null;
  /** `undefined` inherits saved order; string[] overrides visible columns (file.name is always first). */
  order?: string[];
};

export function createEmptyDraft(): BaseViewDraft {
  return { filters: [] };
}

export function isDraftDirty(draft: BaseViewDraft, savedType: BaseViewType, savedGroupBy: string | null): boolean {
  const typeDirty = draft.type !== undefined && draft.type !== savedType;
  const filtersDirty = draft.filters.some((f) => f.value.trim() !== "");
  const sortDirty = draft.sort !== undefined;
  const groupDirty =
    draft.groupBy !== undefined && (draft.groupBy === null ? savedGroupBy !== null : draft.groupBy !== savedGroupBy);
  const orderDirty = draft.order !== undefined;
  return typeDirty || filtersDirty || sortDirty || groupDirty || orderDirty;
}

/** Converts a UI filter rule into an Obsidian `.base` expression string understood by `@jukpo/core/bases`. */
export function filterRuleToExpr(rule: BaseFilterRule): string {
  const escaped = rule.value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  if (rule.op === "is") return `${rule.property} == "${escaped}"`;
  if (rule.op === "is_not") return `${rule.property} != "${escaped}"`;
  return `${rule.property}.contains("${escaped}")`;
}

/** Applies unsaved draft filter rules to the current result rows in the client. */
export function applyDraftFilters(
  rows: readonly BaseResultRow[],
  rules: readonly BaseFilterRule[],
): readonly BaseResultRow[] {
  const active = rules.filter((r) => r.value.trim() !== "");
  if (active.length === 0) return rows;
  return rows.filter((row) =>
    active.every((rule) => {
      const needle = rule.value.trim().toLowerCase();
      const values = rowFieldValues(row, rule.property);
      if (rule.op === "is") return values.some((v) => v.toLowerCase() === needle);
      if (rule.op === "is_not") return !values.some((v) => v.toLowerCase() === needle);
      return values.some((v) => v.toLowerCase().includes(needle));
    }),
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
    if (draft.sort !== null) {
      block.push(
        `${fieldIndent}sort:`,
        `${fieldIndent}  - property: ${draft.sort.colId}`,
        `${fieldIndent}    direction: ${draft.sort.direction.toUpperCase()}`,
      );
    }
  }

  const activeFilters = draft.filters.filter((f) => f.value.trim() !== "");
  if (activeFilters.length > 0) {
    block = removeYamlField(block, "filters");
    if (activeFilters.length === 1 && activeFilters[0] !== undefined) {
      block.push(`${fieldIndent}filters: '${escapeSingleQuoted(filterRuleToExpr(activeFilters[0]))}'`);
    } else {
      block.push(`${fieldIndent}filters:`, `${fieldIndent}  and:`);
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
    newLines.push(`    filters:`, `      and:`);
    for (const rule of activeFilters) {
      newLines.push(`        - '${escapeSingleQuoted(filterRuleToExpr(rule))}'`);
    }
  }
  if (draft.sort !== undefined && draft.sort !== null) {
    newLines.push(
      `    sort:`,
      `      - property: ${draft.sort.colId}`,
      `        direction: ${draft.sort.direction.toUpperCase()}`,
    );
  }
  if (draft.order !== undefined) {
    const list = draft.order.includes("file.name") ? draft.order : ["file.name", ...draft.order];
    newLines.push(`    order: [${list.join(", ")}]`);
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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatYamlScalar(value: string): string {
  return /[:#[\]{},&*?|>!'"%@`]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

function escapeSingleQuoted(value: string): string {
  return value.replace(/'/g, "''");
}
