// Parses Obsidian `.base` YAML documents into a typed BaseDefinition with compiled filter and formula ASTs.
// Returns structured errors instead of throwing so untrusted synced `.base` files never crash a Device.

import { parseExpr, type Expr } from "./expr";
import { parseYaml, type YamlObject, type YamlValue } from "./yaml";

export type BaseViewType = "table" | "board" | "cards" | "list";
export type BaseSortDirection = "asc" | "desc";

export type BaseFilterNode =
  | { readonly kind: "expr"; readonly source: string; readonly expr: Expr }
  | { readonly kind: "and"; readonly children: readonly BaseFilterNode[] }
  | { readonly kind: "or"; readonly children: readonly BaseFilterNode[] }
  | { readonly kind: "not"; readonly children: readonly BaseFilterNode[] };

export type BaseSortRule = {
  readonly property: string;
  readonly direction: BaseSortDirection;
};

export type BaseGroupBy = {
  readonly property: string;
  readonly direction: BaseSortDirection;
};

export type BasePropertyConfig = {
  readonly displayName?: string;
};

export type BaseImageFit = "cover" | "contain";
export type BaseRowHeight = "short" | "medium" | "tall" | "extra";

export type BaseViewDefinition = {
  readonly type: BaseViewType;
  readonly name: string;
  readonly filters?: BaseFilterNode;
  readonly order?: readonly string[];
  readonly sort?: readonly BaseSortRule[];
  readonly groupBy?: BaseGroupBy;
  readonly limit?: number;
  readonly summaries?: Readonly<Record<string, string>>;
  readonly image?: string;
  readonly imageFit?: BaseImageFit;
  readonly imageAspectRatio?: number;
  readonly cardSize?: number;
  readonly columnSize?: Readonly<Record<string, number>>;
  readonly rowHeight?: BaseRowHeight;
};

export type BaseDefinition = {
  readonly filters?: BaseFilterNode;
  readonly formulas: Readonly<Record<string, Expr>>;
  readonly formulaSources: Readonly<Record<string, string>>;
  readonly summaries: Readonly<Record<string, Expr>>;
  readonly summarySources: Readonly<Record<string, string>>;
  readonly properties: Readonly<Record<string, BasePropertyConfig>>;
  readonly views: readonly BaseViewDefinition[];
};

export type BaseParseResult = { ok: true; definition: BaseDefinition } | { ok: false; errors: readonly string[] };

const DEFAULT_VIEW: BaseViewDefinition = { type: "table", name: "Table" };

/** Parses a `.base` YAML string into a validated BaseDefinition with pre-parsed filter and formula ASTs. */
export function parseBase(source: string): BaseParseResult {
  const yamlResult = parseYaml(source);
  if (!yamlResult.ok) {
    return { ok: false, errors: [`Line ${yamlResult.line}: ${yamlResult.error}`] };
  }
  if (yamlResult.value === null) {
    return {
      ok: true,
      definition: {
        formulas: {},
        formulaSources: {},
        summaries: {},
        summarySources: {},
        properties: {},
        views: [DEFAULT_VIEW],
      },
    };
  }
  if (!isYamlObject(yamlResult.value)) {
    return { ok: false, errors: ["Base definition must be a YAML mapping."] };
  }

  const root = yamlResult.value;
  const errors: string[] = [];

  const filters = root.filters !== undefined ? parseFilterNode(root.filters, "filters", errors) : undefined;
  const { formulas, formulaSources } = parseFormulas(root.formulas, errors, "formulas");
  const { formulas: summaries, formulaSources: summarySources } = parseFormulas(root.summaries, errors, "summaries");
  const properties = parsePropertiesConfig(root.properties, errors);
  const views = parseViews(root.views, errors);

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    definition: {
      ...(filters !== undefined ? { filters } : {}),
      formulas,
      formulaSources,
      summaries,
      summarySources,
      properties,
      views: views.length > 0 ? views : [DEFAULT_VIEW],
    },
  };
}

function parseFilterNode(raw: YamlValue, path: string, errors: string[]): BaseFilterNode | undefined {
  if (raw === null) return undefined;
  if (typeof raw === "string") {
    const parsed = parseExpr(raw);
    if (!parsed.ok) {
      errors.push(`${path}: ${parsed.error}`);
      return undefined;
    }
    return { kind: "expr", source: raw, expr: parsed.expr };
  }
  if (isYamlObject(raw)) {
    const keys = Object.keys(raw);
    if (keys.length !== 1) {
      errors.push(`${path}: filter object must have exactly one of 'and', 'or', or 'not'.`);
      return undefined;
    }
    const op = keys[0];
    if (op !== "and" && op !== "or" && op !== "not") {
      errors.push(`${path}: unknown filter operator '${op ?? ""}'.`);
      return undefined;
    }
    const childRaw = raw[op];
    if (Array.isArray(childRaw)) {
      const children: BaseFilterNode[] = [];
      for (let i = 0; i < childRaw.length; i++) {
        const parsed = parseFilterNode(childRaw[i] ?? null, `${path}.${op}[${i}]`, errors);
        if (parsed !== undefined) children.push(parsed);
      }
      return { kind: op, children };
    }
    if (op === "not" && childRaw !== undefined) {
      const single = parseFilterNode(childRaw, `${path}.not`, errors);
      return single !== undefined ? { kind: "not", children: [single] } : undefined;
    }
    errors.push(`${path}.${op}: expected a list of filters.`);
    return undefined;
  }
  errors.push(`${path}: filter must be an expression string or an 'and'/'or'/'not' object.`);
  return undefined;
}

function parseFormulas(
  raw: YamlValue | undefined,
  errors: string[],
  section: string,
): { formulas: Record<string, Expr>; formulaSources: Record<string, string> } {
  const formulas: Record<string, Expr> = Object.create(null);
  const formulaSources: Record<string, string> = Object.create(null);
  if (raw === undefined || raw === null) return { formulas, formulaSources };
  if (!isYamlObject(raw)) {
    errors.push(`${section}: expected a mapping of names to expressions.`);
    return { formulas, formulaSources };
  }
  for (const [name, value] of Object.entries(raw)) {
    if (typeof value !== "string") {
      errors.push(`${section}.${name}: expected an expression string.`);
      continue;
    }
    const parsed = parseExpr(value);
    if (!parsed.ok) {
      errors.push(`${section}.${name}: ${parsed.error}`);
      continue;
    }
    formulas[name] = parsed.expr;
    formulaSources[name] = value;
  }
  return { formulas, formulaSources };
}

function parsePropertiesConfig(raw: YamlValue | undefined, errors: string[]): Record<string, BasePropertyConfig> {
  const out: Record<string, BasePropertyConfig> = Object.create(null);
  if (raw === undefined || raw === null) return out;
  if (!isYamlObject(raw)) {
    errors.push("properties: expected a mapping.");
    return out;
  }
  for (const [name, value] of Object.entries(raw)) {
    if (value === null) {
      out[name] = {};
      continue;
    }
    if (!isYamlObject(value)) {
      errors.push(`properties.${name}: expected a mapping.`);
      continue;
    }
    const displayName = typeof value.displayName === "string" ? value.displayName : undefined;
    out[name] = displayName !== undefined ? { displayName } : {};
  }
  return out;
}

function parseViews(raw: YamlValue | undefined, errors: string[]): BaseViewDefinition[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    errors.push("views: expected a list of views.");
    return [];
  }
  const views: BaseViewDefinition[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    const path = `views[${i}]`;
    if (!isYamlObject(item)) {
      errors.push(`${path}: expected a mapping.`);
      continue;
    }
    const rawType = item.type ?? "table";
    if (rawType !== "table" && rawType !== "board" && rawType !== "cards" && rawType !== "list") {
      errors.push(`${path}.type: expected 'table', 'board', 'cards', or 'list'.`);
      continue;
    }
    const name = typeof item.name === "string" && item.name.trim() !== "" ? item.name : capitalize(rawType);
    const filters = item.filters !== undefined ? parseFilterNode(item.filters, `${path}.filters`, errors) : undefined;
    const order = parseStringList(item.order, `${path}.order`, errors);
    const sort = parseSortRules(item.sort, `${path}.sort`, errors);
    const groupBy = parseGroupBy(item.groupBy, `${path}.groupBy`, errors);
    const limit = parseLimit(item.limit, `${path}.limit`, errors);
    const summaries = parseSummaries(item.summaries, `${path}.summaries`, errors);
    const image = typeof item.image === "string" && item.image.trim() !== "" ? item.image.trim() : undefined;
    const imageFit: BaseImageFit | undefined =
      item.imageFit === "cover" || item.imageFit === "contain" ? item.imageFit : undefined;
    const imageAspectRatio =
      typeof item.imageAspectRatio === "number" &&
      Number.isFinite(item.imageAspectRatio) &&
      item.imageAspectRatio >= 0.25 &&
      item.imageAspectRatio <= 4
        ? item.imageAspectRatio
        : undefined;
    const cardSize =
      typeof item.cardSize === "number" &&
      Number.isFinite(item.cardSize) &&
      item.cardSize >= 120 &&
      item.cardSize <= 640
        ? Math.round(item.cardSize)
        : undefined;
    const columnSize = parseColumnSize(item.columnSize, `${path}.columnSize`, errors);
    const rowHeight: BaseRowHeight | undefined =
      item.rowHeight === "short" ||
      item.rowHeight === "medium" ||
      item.rowHeight === "tall" ||
      item.rowHeight === "extra"
        ? item.rowHeight
        : undefined;

    views.push({
      type: rawType,
      name,
      ...(filters !== undefined ? { filters } : {}),
      ...(order !== undefined ? { order } : {}),
      ...(sort !== undefined ? { sort } : {}),
      ...(groupBy !== undefined ? { groupBy } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(summaries !== undefined ? { summaries } : {}),
      ...(image !== undefined ? { image } : {}),
      ...(imageFit !== undefined ? { imageFit } : {}),
      ...(imageAspectRatio !== undefined ? { imageAspectRatio } : {}),
      ...(cardSize !== undefined ? { cardSize } : {}),
      ...(columnSize !== undefined ? { columnSize } : {}),
      ...(rowHeight !== undefined ? { rowHeight } : {}),
    });
  }
  return views;
}

function parseStringList(raw: YamlValue | undefined, path: string, errors: string[]): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    errors.push(`${path}: expected a list of property names.`);
    return undefined;
  }
  const list: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      errors.push(`${path}: expected string entries.`);
      return undefined;
    }
    list.push(item);
  }
  return list;
}

function parseSortRules(raw: YamlValue | undefined, path: string, errors: string[]): BaseSortRule[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    errors.push(`${path}: expected a list of sort rules.`);
    return undefined;
  }
  const rules: BaseSortRule[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!isYamlObject(entry) || typeof entry.property !== "string") {
      errors.push(`${path}[${i}]: expected { property, direction }.`);
      continue;
    }
    const direction = parseDirection(entry.direction, `${path}[${i}].direction`, errors);
    rules.push({ property: entry.property, direction });
  }
  return rules;
}

function parseGroupBy(raw: YamlValue | undefined, path: string, errors: string[]): BaseGroupBy | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "string") return { property: raw, direction: "asc" };
  if (isYamlObject(raw) && typeof raw.property === "string") {
    return { property: raw.property, direction: parseDirection(raw.direction, `${path}.direction`, errors) };
  }
  errors.push(`${path}: expected a property name or { property, direction }.`);
  return undefined;
}

function parseDirection(raw: YamlValue | undefined, path: string, errors: string[]): BaseSortDirection {
  if (raw === undefined || raw === null) return "asc";
  if (typeof raw === "string") {
    const lower = raw.toLowerCase();
    if (lower === "asc" || lower === "ascending") return "asc";
    if (lower === "desc" || lower === "descending") return "desc";
  }
  errors.push(`${path}: expected 'ASC' or 'DESC'.`);
  return "asc";
}

function parseColumnSize(
  raw: YamlValue | undefined,
  path: string,
  errors: string[],
): Record<string, number> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isYamlObject(raw)) {
    errors.push(`${path}: expected a mapping of column names to pixel widths.`);
    return undefined;
  }
  const out: Record<string, number> = Object.create(null);
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "number" && Number.isFinite(value) && value >= 60 && value <= 800) {
      out[key] = Math.round(value);
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseSummaries(
  raw: YamlValue | undefined,
  path: string,
  errors: string[],
): Record<string, string> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isYamlObject(raw)) {
    errors.push(`${path}: expected a mapping of column names to summary types.`);
    return undefined;
  }
  const out: Record<string, string> = Object.create(null);
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string" && value.trim() !== "") out[key] = value.trim();
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseLimit(raw: YamlValue | undefined, path: string, errors: string[]): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) return raw;
  errors.push(`${path}: expected a non-negative integer.`);
  return undefined;
}

function isYamlObject(value: YamlValue): value is YamlObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function capitalize(word: string): string {
  return word.length === 0 ? word : `${word[0]?.toUpperCase() ?? ""}${word.slice(1)}`;
}
