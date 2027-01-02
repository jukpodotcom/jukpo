import fc from "fast-check";
import { describe, expect, test } from "vitest";
import { evalExpr, evalSummaryExpr, evaluateBase, parseBase, parseExpr, parseYaml, type BaseRecord } from "./index";

function makeRecord(overrides: Partial<BaseRecord> & { id: string; name: string }): BaseRecord {
  const folder = overrides.folder ?? "";
  return {
    id: overrides.id,
    name: overrides.name,
    folder,
    path: overrides.path ?? (folder === "" ? `${overrides.name}.md` : `${folder}/${overrides.name}.md`),
    createdAt: overrides.createdAt ?? Date.UTC(2026, 0, 10),
    updatedAt: overrides.updatedAt ?? Date.UTC(2026, 5, 1),
    tags: overrides.tags ?? [],
    links: overrides.links ?? [],
    backlinks: overrides.backlinks ?? [],
    properties: overrides.properties ?? {},
    ...(overrides.size !== undefined ? { size: overrides.size } : {}),
  };
}

describe("parseYaml", () => {
  test("parses Obsidian .base YAML with nested mappings, sequences, flow collections, and quotes", () => {
    const src = `
# Project tracker base
filters:
  and:
    - 'file.hasTag("project")'
    - or:
        - status == "active"
        - priority >= 2
    - not:
        - archived == true
formulas:
  days_left: '(due - today()).days'
  label: |
    status + ": " + file.name
properties:
  note.status:
    displayName: "Status"
views:
  - type: table
    name: Active Projects
    order: [file.name, status, formula.days_left]
    sort:
      - property: priority
        direction: DESC
    limit: 25
`;
    const res = parseYaml(src);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value).toEqual({
      filters: {
        and: ['file.hasTag("project")', { or: ['status == "active"', "priority >= 2"] }, { not: ["archived == true"] }],
      },
      formulas: {
        days_left: "(due - today()).days",
        label: 'status + ": " + file.name\n',
      },
      properties: {
        "note.status": { displayName: "Status" },
      },
      views: [
        {
          type: "table",
          name: "Active Projects",
          order: ["file.name", "status", "formula.days_left"],
          sort: [{ property: "priority", direction: "DESC" }],
          limit: 25,
        },
      ],
    });
  });

  test("rejects tabs and unterminated strings with line numbers", () => {
    const tabRes = parseYaml("filters:\n\t- a");
    expect(tabRes).toEqual({ ok: false, error: "Tabs are not allowed for YAML indentation.", line: 2 });

    const quoteRes = parseYaml('name: "unterminated');
    expect(quoteRes.ok).toBe(false);
    if (!quoteRes.ok) expect(quoteRes.line).toBe(1);
  });
});

describe("parseExpr and evalExpr", () => {
  const host = makeRecord({
    id: "p-host",
    name: "Q4 Plan",
    folder: "Projects",
    properties: {
      team: { key: "team", type: "text", value: "Core" },
    },
  });

  const target = makeRecord({
    id: "p-target",
    name: "Roadmap",
    folder: "Projects/2026",
    properties: {
      lead: { key: "lead", type: "text", value: "Ada" },
    },
  });

  const record = makeRecord({
    id: "p-1",
    name: "Launch Checklist",
    folder: "Projects/2026",
    tags: ["work/launch", "priority"],
    links: ["p-target"],
    backlinks: ["p-host"],
    properties: {
      status: { key: "status", type: "text", value: "Active" },
      score: { key: "score", type: "number", value: 4.56 },
      done: { key: "done", type: "checkbox", value: false },
      due: { key: "due", type: "date", value: "2026-06-15" },
      owners: { key: "owners", type: "list", value: ["Ada", "Grace"] },
      parent: { key: "parent", type: "page", value: "p-target" },
      team: { key: "team", type: "text", value: "Core" },
    },
  });

  const recordsById = new Map([
    [host.id, host],
    [target.id, target],
    [record.id, record],
  ]);
  const recordsByName = new Map([
    [host.name.toLowerCase(), host],
    [target.name.toLowerCase(), target],
    [record.name.toLowerCase(), record],
  ]);

  const nowMs = Date.UTC(2026, 5, 10, 12, 0, 0);

  function run(source: string, formulas: Record<string, string> = {}) {
    const parsed = parseExpr(source);
    expect(parsed.ok, `failed to parse: ${source}`).toBe(true);
    if (!parsed.ok) throw new Error(parsed.error);
    const compiledFormulas: Record<string, typeof parsed.expr> = {};
    for (const [k, v] of Object.entries(formulas)) {
      const f = parseExpr(v);
      if (!f.ok) throw new Error(f.error);
      compiledFormulas[k] = f.expr;
    }
    return evalExpr(parsed.expr, {
      record,
      host,
      formulas: compiledFormulas,
      recordsById,
      recordsByName,
      nowMs,
    });
  }

  test("evaluates note.*, file.*, this.*, and formula.* deterministically", () => {
    expect(run('note.status == "Active" && !done')).toEqual({ ok: true, value: true });
    expect(run('file.hasTag("work")')).toEqual({ ok: true, value: true });
    expect(run('file.hasTag("work/launch")')).toEqual({ ok: true, value: true });
    expect(run('file.hasTag("personal")')).toEqual({ ok: true, value: false });
    expect(run('file.inFolder("Projects")')).toEqual({ ok: true, value: true });
    expect(run('file.inFolder("Archive")')).toEqual({ ok: true, value: false });
    expect(run('file.hasLink("p-target")')).toEqual({ ok: true, value: true });
    expect(run("team == this.team")).toEqual({ ok: true, value: true });
    expect(run("this.file.name")).toEqual({ ok: true, value: "Q4 Plan" });
    expect(run("parent.asFile().lead")).toEqual({ ok: true, value: "Ada" });
    expect(run("formula.doubled", { doubled: "score * 2" })).toEqual({ ok: true, value: 9.12 });
    expect(run("formula.chained", { base: "score + 1", chained: "(formula.base * 10).round(1)" })).toEqual({
      ok: true,
      value: 55.6,
    });
  });

  test("evaluates date arithmetic, durations, string/number/list methods, and if()", () => {
    expect(run("(due - today()).days")).toEqual({ ok: true, value: 5 });
    expect(run('(due + duration("2d")).format("YYYY-MM-DD")')).toEqual({ ok: true, value: "2026-06-17" });
    expect(run('if(score >= 4, "high", "low")')).toEqual({ ok: true, value: "high" });
    expect(run("score.round(1)")).toEqual({ ok: true, value: 4.6 });
    expect(run('owners.contains("Ada") && owners.length == 2')).toEqual({ ok: true, value: true });
    expect(run('owners.join(" / ")')).toEqual({ ok: true, value: "Ada / Grace" });
    expect(run('file.name.lower().startsWith("launch")')).toEqual({ ok: true, value: true });
    expect(run("min(10, 3, 7) + max(1, 5)")).toEqual({ ok: true, value: 8 });
  });

  test("detects circular formula references instead of recursing forever", () => {
    const res = run("formula.a", { a: "formula.b + 1", b: "formula.a + 1" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("Circular formula");
  });
});

describe("parseBase and evaluateBase", () => {
  const baseYaml = `
filters:
  and:
    - 'file.hasTag("task")'
    - 'not_archived != true'
formulas:
  weighted: 'priority * 10'
  same_project: 'project == this.project'
views:
  - type: table
    name: Open Tasks
    filters:
      or:
        - 'status == "open"'
        - 'status == "review"'
    order:
      - file.name
      - status
      - priority
      - formula.weighted
      - formula.same_project
    sort:
      - property: priority
        direction: DESC
      - property: file.name
        direction: ASC
    groupBy:
      property: status
      direction: ASC
    limit: 2
`;

  test("filters, computes formulas, sorts with null-last, groups, and applies limit", () => {
    const parsed = parseBase(baseYaml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const host = makeRecord({
      id: "host",
      name: "Alpha Hub",
      properties: { project: { key: "project", type: "text", value: "Alpha" } },
    });

    const records: BaseRecord[] = [
      makeRecord({
        id: "n1",
        name: "Low Task",
        tags: ["task"],
        properties: {
          status: { key: "status", type: "text", value: "open" },
          priority: { key: "priority", type: "number", value: 1 },
          project: { key: "project", type: "text", value: "Alpha" },
        },
      }),
      makeRecord({
        id: "n2",
        name: "High Task",
        tags: ["task/sub"],
        properties: {
          status: { key: "status", type: "text", value: "review" },
          priority: { key: "priority", type: "number", value: 5 },
          project: { key: "project", type: "text", value: "Alpha" },
        },
      }),
      makeRecord({
        id: "n3",
        name: "Mid Task",
        tags: ["task"],
        properties: {
          status: { key: "status", type: "text", value: "open" },
          priority: { key: "priority", type: "number", value: 3 },
          project: { key: "project", type: "text", value: "Beta" },
        },
      }),
      makeRecord({
        id: "n4",
        name: "Done Task",
        tags: ["task"],
        properties: {
          status: { key: "status", type: "text", value: "done" },
          priority: { key: "priority", type: "number", value: 9 },
        },
      }),
    ];

    const result = evaluateBase(parsed.definition, records, { host });
    expect(result.totalMatched).toBe(3);
    expect(result.rows.map((r) => r.record.name)).toEqual(["High Task", "Mid Task"]);
    expect(result.rows[0]?.values["formula.weighted"]).toBe(50);
    expect(result.rows[0]?.values["formula.same_project"]).toBe(true);
    expect(result.rows[1]?.values["formula.same_project"]).toBe(false);
    expect(result.groups?.map((g) => g.label)).toEqual(["open", "review"]);
  });

  test("evaluates higher-order list methods (filter, map, reduce) and file.size", () => {
    const record = makeRecord({
      id: "n1",
      name: "Scores",
      tags: ["eng", "api", "ops"],
      size: 4096,
      properties: {
        nums: { key: "nums", type: "list", value: ["1", "2", "3", "4"] },
      },
    });
    const run = (source: string) => {
      const parsed = parseExpr(source);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return null;
      const res = evalExpr(parsed.expr, { record });
      expect(res.ok).toBe(true);
      return res.ok ? res.value : null;
    };

    expect(run('file.tags.filter(value != "ops")')).toEqual(["eng", "api"]);
    expect(run("nums.map(number(value) * 10)")).toEqual([10, 20, 30, 40]);
    expect(run("nums.reduce(acc + number(value), 0)")).toBe(10);
    expect(run("file.size")).toBe(4096);
    expect(run('if(file.size > 1000, "large", "small")')).toBe("large");
  });

  test("parses view summaries and cards image/size options from YAML", () => {
    const yaml = [
      "views:",
      "  - type: cards",
      "    name: Gallery",
      "    image: cover",
      "    imageFit: contain",
      "    imageAspectRatio: 1.5",
      "    cardSize: 280",
      "    rowHeight: tall",
      "    columnSize:",
      "      file.name: 240",
      "    summaries:",
      "      priority: Sum",
    ].join("\n");
    const parsed = parseBase(yaml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.definition.views[0]?.summaries).toEqual({ priority: "Sum" });
    expect(parsed.definition.views[0]?.image).toBe("cover");
    expect(parsed.definition.views[0]?.imageFit).toBe("contain");
    expect(parsed.definition.views[0]?.imageAspectRatio).toBe(1.5);
    expect(parsed.definition.views[0]?.cardSize).toBe(280);
    expect(parsed.definition.views[0]?.rowHeight).toBe("tall");
    expect(parsed.definition.views[0]?.columnSize).toEqual({ "file.name": 240 });
  });

  test("parses top-level custom summaries, evaluates values.mean/median/sum, and exposes file.embeds", () => {
    const yaml = [
      "summaries:",
      "  avg_score: 'values.mean().round(1)'",
      "  med_score: 'values.median()'",
      "views:",
      "  - type: table",
      "    name: All",
      "    summaries:",
      "      score: avg_score",
    ].join("\n");
    const parsed = parseBase(yaml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const avgExpr = parsed.definition.summaries.avg_score;
    const medExpr = parsed.definition.summaries.med_score;
    expect(avgExpr).toBeDefined();
    expect(medExpr).toBeDefined();
    if (avgExpr !== undefined) {
      const res = evalSummaryExpr(avgExpr, [2, 4, 5, null]);
      expect(res.ok).toBe(true);
      if (res.ok) expect(res.value).toBe(3.7);
    }
    if (medExpr !== undefined) {
      const res = evalSummaryExpr(medExpr, [10, 2, 4]);
      expect(res.ok).toBe(true);
      if (res.ok) expect(res.value).toBe(4);
    }

    const embedsParsed = parseExpr("file.embeds.length");
    expect(embedsParsed.ok).toBe(true);
    if (!embedsParsed.ok) return;
    const record: BaseRecord = { ...makeRecord({ id: "n1", name: "Hub" }), embeds: ["n2", "n3"] };
    const embedsRes = evalExpr(embedsParsed.expr, { record });
    expect(embedsRes.ok).toBe(true);
    if (embedsRes.ok) expect(embedsRes.value).toBe(2);
  });

  test("fuzz: parseYaml, parseExpr, and parseBase never throw on arbitrary strings", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (input) => {
        const y = parseYaml(input);
        const e = parseExpr(input);
        const b = parseBase(input);
        expect(typeof y.ok).toBe("boolean");
        expect(typeof e.ok).toBe("boolean");
        expect(typeof b.ok).toBe("boolean");
      }),
      { numRuns: 100 },
    );
  });
});
