import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { encodeUtf8 } from "./bytes";
import { collectFootnoteItems, emptyNoteState, NoteDoc, resolveFootnoteLabels, type BlockJson } from "./note-doc";
import {
  blockText,
  decodeVersionPayload,
  diffText,
  diffVersionSnapshot,
  encodeVersionPayload,
  maxVersionRecordBytes,
  newestFirst,
  thinnedVersions,
  type VersionSnapshot,
} from "./versions";

const hour = 60 * 60 * 1000;
const day = 24 * hour;
const week = 7 * day;
// A Monday 00:00 UTC that also starts a 7-day epoch bucket, so day and week boundaries are easy to read.
const now = 2900 * week + 3 * day + 12 * hour;

type Saved = { id: string; saved: number };

const versionsArb = fc
  .uniqueArray(
    fc.record({
      id: fc.uuid(),
      saved: fc.oneof(
        fc.integer({ min: now - 2 * day, max: now + hour }),
        fc.integer({ min: now - 40 * day, max: now }),
        fc.integer({ min: now - 200 * day, max: now }),
      ),
    }),
    { selector: (version) => version.id, maxLength: 60 },
  )
  .map((versions): Saved[] => versions);

const idsOf = (versions: readonly Saved[]) => versions.map((version) => version.id);

describe("thinnedVersions", () => {
  it("is idempotent", () => {
    fc.assert(
      fc.property(versionsArb, (versions) => {
        const once = thinnedVersions(versions, now);
        expect(thinnedVersions(once, now)).toEqual(once);
      }),
    );
  });

  it("ignores the order of its input and answers newest first", () => {
    fc.assert(
      fc.property(versionsArb, fc.integer(), (versions, seed) => {
        const shuffled = [...versions].sort((a, b) => ((a.saved ^ seed) % 7) - ((b.saved ^ seed) % 7));
        const thinned = thinnedVersions(versions, now);
        expect(idsOf(thinnedVersions(shuffled, now))).toEqual(idsOf(thinned));
        expect([...thinned].sort(newestFirst)).toEqual(thinned);
      }),
    );
  });

  it("always keeps the newest Version and every Version of the last 24 hours", () => {
    fc.assert(
      fc.property(versionsArb, (versions) => {
        const kept = new Set(idsOf(thinnedVersions(versions, now)));
        const newest = [...versions].sort(newestFirst)[0];
        if (newest !== undefined) expect(kept.has(newest.id)).toBe(true);
        for (const version of versions) {
          if (now - version.saved <= day) expect(kept.has(version.id)).toBe(true);
        }
      }),
    );
  });

  it("keeps at most one Version per UTC day for 30 days, then one per 7-day bucket", () => {
    fc.assert(
      fc.property(versionsArb, (versions) => {
        const days = new Set<number>();
        const weeks = new Set<number>();
        for (const version of thinnedVersions(versions, now)) {
          const age = now - version.saved;
          if (age <= day) continue;
          const [buckets, bucket] =
            age <= 30 * day ? [days, Math.floor(version.saved / day)] : [weeks, Math.floor(version.saved / week)];
          expect(buckets.has(bucket)).toBe(false);
          buckets.add(bucket);
        }
      }),
    );
  });

  it("never brings back a Version it dropped, so thinning at different times converges", () => {
    fc.assert(
      fc.property(versionsArb, fc.integer({ min: 0, max: 120 * day }), (versions, later) => {
        const earlier = thinnedVersions(versions, now);
        expect(thinnedVersions(earlier, now + later)).toEqual(thinnedVersions(versions, now + later));
      }),
    );
  });

  it("keeps everything up to exactly 24 hours old, and Versions saved after now", () => {
    const versions = [
      { id: "a", saved: now - day },
      { id: "b", saved: now - day + 1 },
      { id: "c", saved: now + hour },
    ];
    expect(idsOf(thinnedVersions(versions, now))).toEqual(["c", "b", "a"]);
  });

  it("keeps only the newest of a UTC day once past 24 hours, judging the day across every Version", () => {
    const dayStart = Math.floor((now - day) / day) * day;
    const versions = [
      { id: "1", saved: dayStart - 1 },
      { id: "2", saved: dayStart },
      { id: "3", saved: dayStart + hour },
      // Still within 24 hours but in the same UTC day, so it is that day's newest.
      { id: "4", saved: now - day + 1 },
    ];
    expect(now - day).toBeGreaterThan(dayStart);
    expect(idsOf(thinnedVersions(versions, now))).toEqual(["4", "1"]);
  });

  it("switches from daily to 7-day buckets just past 30 days", () => {
    const edge = now - 30 * day;
    const weekStart = Math.floor(edge / week) * week;
    const versions = [
      { id: "daily", saved: edge },
      { id: "weekly", saved: edge - 1 },
      { id: "older", saved: weekStart },
    ];
    // `daily` is the newest of its 7-day bucket too, so once `edge - 1` is past 30 days it drops.
    expect(idsOf(thinnedVersions(versions, now))).toEqual(["daily"]);
    expect(idsOf(thinnedVersions(versions.slice(1), now))).toEqual(["weekly"]);
    // Two days earlier both were still daily, each the newest of its own UTC day.
    expect(idsOf(thinnedVersions(versions.slice(1), now - 2 - 2 * day))).toEqual(["weekly", "older"]);
  });

  it("breaks ties between equal save times by ID", () => {
    const saved = now - 3 * day;
    const versions = [
      { id: "a", saved },
      { id: "b", saved },
    ];
    expect(idsOf(thinnedVersions(versions, now))).toEqual(["b"]);
    expect(idsOf(thinnedVersions([...versions].reverse(), now))).toEqual(["b"]);
  });
});

const paragraph = (text: string): BlockJson => ({ type: "paragraph", content: [{ type: "text", text }] });

const sample: VersionSnapshot = {
  title: "Trip plan",
  blocks: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Day one" }] },
    { type: "paragraph", content: [{ type: "text", text: "Pack", marks: [{ type: "bold" }] }] },
  ],
  properties: [
    { key: "Status", type: "text", value: "draft" },
    { key: "tags", type: "tags", value: ["travel"] },
  ],
};

describe("version payload codec", () => {
  it("round-trips a snapshot and encodes equal snapshots to equal bytes", () => {
    const encoded = encodeVersionPayload(sample);
    if (encoded === undefined) throw new Error("Expected a payload");
    expect(decodeVersionPayload(encoded)).toEqual(sample);
    const reordered: VersionSnapshot = {
      properties: [
        { value: "draft", type: "text", key: "Status" },
        { value: ["travel"], type: "tags", key: "tags" },
      ],
      blocks: [
        { content: [{ text: "Day one", type: "text" }], attrs: { level: 2 }, type: "heading" },
        { content: [{ marks: [{ type: "bold" }], text: "Pack", type: "text" }], type: "paragraph" },
      ],
      title: "Trip plan",
    };
    expect(encodeVersionPayload(reordered)).toEqual(encoded);
    const keysFirst = encodeUtf8(
      JSON.stringify({ blocks: sample.blocks, title: sample.title, properties: sample.properties, v: 1 }),
    );
    expect(decodeVersionPayload(keysFirst)).toEqual(sample);
  });

  it("refuses snapshots too large for a version record", () => {
    const huge = { ...sample, blocks: [paragraph("x".repeat(maxVersionRecordBytes))] };
    expect(encodeVersionPayload(huge)).toBeUndefined();
  });

  it.each([
    ["invalid UTF-8", Uint8Array.of(0xff, 0xfe)],
    ["not JSON", encodeUtf8("{")],
    ["a later payload version", encodeUtf8(JSON.stringify({ v: 2, title: "", blocks: [], properties: [] }))],
    ["an unknown key", encodeUtf8(JSON.stringify({ v: 1, title: "", blocks: [], properties: [], extra: 1 }))],
    ["a missing key", encodeUtf8(JSON.stringify({ v: 1, title: "", blocks: [] }))],
    ["a non-string title", encodeUtf8(JSON.stringify({ v: 1, title: 3, blocks: [], properties: [] }))],
    ["a Block without a type", encodeUtf8(JSON.stringify({ v: 1, title: "", blocks: [{}], properties: [] }))],
    [
      "a Block with an unknown key",
      encodeUtf8(JSON.stringify({ v: 1, title: "", blocks: [{ type: "p", style: 1 }], properties: [] })),
    ],
    [
      "a mark with an unknown key",
      encodeUtf8(
        JSON.stringify({
          v: 1,
          title: "",
          blocks: [{ type: "text", text: "a", marks: [{ type: "bold", x: 1 }] }],
          properties: [],
        }),
      ),
    ],
    [
      "an invalid property value",
      encodeUtf8(
        JSON.stringify({ v: 1, title: "", blocks: [], properties: [{ key: "n", type: "number", value: "1" }] }),
      ),
    ],
    [
      "an unnormalized property key",
      encodeUtf8(JSON.stringify({ v: 1, title: "", blocks: [], properties: [{ key: " n", type: "text", value: "" }] })),
    ],
    [
      "a property with an extra key",
      encodeUtf8(
        JSON.stringify({ v: 1, title: "", blocks: [], properties: [{ key: "n", type: "text", value: "", x: 1 }] }),
      ),
    ],
  ])("refuses %s", (_name, bytes) => {
    expect(decodeVersionPayload(bytes)).toBeUndefined();
  });

  it("refuses Blocks nested deeper than any editor writes", () => {
    let block: BlockJson = paragraph("deep");
    for (let depth = 0; depth < 300; depth++) block = { type: "blockquote", content: [block] };
    const bytes = encodeUtf8(JSON.stringify({ v: 1, title: "", blocks: [block], properties: [] }));
    expect(decodeVersionPayload(bytes)).toBeUndefined();
  });
});

describe("NoteDoc snapshots", () => {
  function noteWith(snapshot: VersionSnapshot): NoteDoc {
    const note = new NoteDoc(emptyNoteState);
    note.replaceSnapshot(snapshot);
    return note;
  }

  it("reads back the snapshot it was given", () => {
    const note = noteWith(sample);
    expect(note.snapshot).toEqual(sample);
    note.destroy();
  });

  it("replaces title, Blocks, and properties in one transaction", () => {
    const note = noteWith(sample);
    note.setProperty("STATUS", { type: "text", value: "done" });
    note.setProperty("extra", { type: "checkbox", value: true });
    note.blocks = [paragraph("Something else")];
    note.title = "Renamed";
    const updates: Uint8Array[] = [];
    note.onEdit((update) => updates.push(update));
    note.replaceSnapshot(sample);
    expect(updates).toHaveLength(1);
    expect(note.snapshot).toEqual(sample);
    note.destroy();
  });

  it("makes no edit when the Page already matches", () => {
    const note = noteWith(sample);
    const updates: Uint8Array[] = [];
    note.onEdit((update) => updates.push(update));
    note.replaceSnapshot(sample);
    expect(updates).toHaveLength(0);
    note.destroy();
  });

  it("keeps unchanged Blocks in place so positions anchored in them still resolve", () => {
    const note = noteWith({ ...sample, blocks: [paragraph("Keep me"), paragraph("Old"), paragraph("Also kept")] });
    const kept = note.body.get(2);
    if (!(kept instanceof Y.XmlElement)) throw new Error("Expected a paragraph");
    const anchor = Y.createRelativePositionFromTypeIndex(kept, 0);
    note.replaceSnapshot({ ...sample, blocks: [paragraph("Keep me"), paragraph("New"), paragraph("Also kept")] });
    expect(note.blocks.map((block) => block.content?.[0]?.text)).toEqual(["Keep me", "New", "Also kept"]);
    expect(note.body.get(2)).toBe(kept);
    const resolved = Y.createAbsolutePositionFromRelativePosition(anchor, kept.doc ?? new Y.Doc());
    expect(resolved?.type).toBe(kept);
    note.destroy();
  });

  it("keeps unchanged middle Blocks intact on large Pages past the DP cap", () => {
    const base = Array.from({ length: 2100 }, (_, i) => paragraph(`Line ${i}`));
    const note = noteWith({ ...sample, blocks: base });
    const middle = note.body.get(1000);
    const updated = [...base];
    updated[0] = paragraph("Edited start");
    updated[2099] = paragraph("Edited end");
    note.replaceSnapshot({ ...sample, blocks: updated });
    expect(note.body.get(1000)).toBe(middle);
    expect(note.blocks[0]?.content?.[0]?.text).toBe("Edited start");
    expect(note.blocks[2099]?.content?.[0]?.text).toBe("Edited end");
    note.destroy();

    // Also when the long middle has no unique anchors at all (2,100 identical paragraphs).
    const repeated = [paragraph("Start"), ...Array.from({ length: 2100 }, () => paragraph("Same")), paragraph("End")];
    const dupNote = noteWith({ ...sample, blocks: repeated });
    const dupMiddle = dupNote.body.get(1000);
    const dupUpdated = [paragraph("Start 2"), ...repeated.slice(1, -1), paragraph("End 2")];
    dupNote.replaceSnapshot({ ...sample, blocks: dupUpdated });
    expect(dupNote.body.get(1000)).toBe(dupMiddle);
    dupNote.destroy();

    // Also when a unique anchor is surrounded by changed separators and 2,100 identical paragraphs.
    const mixed = [
      paragraph("Start"),
      paragraph("Unique Anchor"),
      paragraph("Sep A"),
      ...Array.from({ length: 2100 }, () => paragraph("Same")),
      paragraph("End"),
    ];
    const mixedNote = noteWith({ ...sample, blocks: mixed });
    const mixedMiddle = mixedNote.body.get(1003);
    const mixedUpdated = [
      paragraph("Start 2"),
      paragraph("Unique Anchor"),
      paragraph("Sep B"),
      ...mixed.slice(3, -1),
      paragraph("End 2"),
    ];
    mixedNote.replaceSnapshot({ ...sample, blocks: mixedUpdated });
    expect(mixedNote.body.get(1003)).toBe(mixedMiddle);
    mixedNote.destroy();

    // Also when the unique anchor sits at different indices on each side (`minA !== minB`).
    const offsetA = [
      paragraph("P"),
      paragraph("U"),
      paragraph("S"),
      paragraph("Q"),
      ...Array.from({ length: 2100 }, () => paragraph("S")),
      paragraph("E1"),
    ];
    const offsetB = [
      paragraph("Y"),
      paragraph("W"),
      paragraph("U"),
      paragraph("S"),
      paragraph("R"),
      ...Array.from({ length: 2100 }, () => paragraph("S")),
      paragraph("E2"),
    ];
    const offsetNote = noteWith({ ...sample, blocks: offsetA });
    const offsetMiddle = offsetNote.body.get(1004);
    offsetNote.replaceSnapshot({ ...sample, blocks: offsetB });
    expect(offsetNote.blocks).toEqual(offsetB);
    expect(offsetNote.body.get(1005)).toBe(offsetMiddle);
    offsetNote.destroy();
  });

  it("keeps recently filed Versions even when a slow Device clock saved them days earlier", () => {
    const now = Date.UTC(2026, 6, 10, 12, 0, 0);
    const threeDaysAgo = now - 3 * 24 * 60 * 60 * 1000;
    const versions = [
      { id: "v1", saved: threeDaysAgo, filed: now - 5 * 60 * 1000 },
      { id: "v2", saved: threeDaysAgo + 5 * 60 * 1000, filed: now },
    ];
    expect(thinnedVersions(versions, now).map((v) => v.id)).toEqual(["v2", "v1"]);
  });

  it("shows every to-do status, Callout and toggle titles, and footnotes in blockText", () => {
    const toDo = (attrs: Record<string, unknown>, words: string): BlockJson => ({
      type: "taskItem",
      attrs,
      content: [paragraph(words)],
    });
    const statuses = [{ checked: false }, { checked: true }, { status: "cancelled" }, { status: "question" }];
    expect(blockText({ type: "taskList", content: statuses.map((attrs) => toDo(attrs, "Go")) })).toBe(
      "☐ Go\n☑ Go\n⊟ Go\n⍰ Go",
    );
    expect(
      blockText({ type: "callout", attrs: { calloutType: "tip", title: "Hint" }, content: [paragraph("Body")] }),
    ).toBe("Hint\nBody");
    expect(blockText({ type: "callout", attrs: { icon: "💡" }, content: [paragraph("Body")] })).toBe("Body");
    expect(blockText({ type: "details", attrs: { summary: "More" }, content: [paragraph("Folded")] })).toBe(
      "More\nFolded",
    );
    const noted = {
      type: "paragraph",
      content: [
        { type: "text", text: "See" },
        { type: "footnoteRef", attrs: { label: "1" } },
        { type: "footnoteRef", attrs: { inline: true, content: "aside" } },
      ],
    };
    expect(blockText(noted)).toBe("See[^1]^[aside]");
  });

  it("shows math as its LaTeX in blockText", () => {
    const inline = { type: "mathInline", attrs: { latex: "x^2" } };
    expect(blockText({ type: "paragraph", content: [{ type: "text", text: "Area " }, inline] })).toBe("Area $x^2$");
    expect(blockText({ type: "mathBlock", attrs: { latex: "E = mc^2" } })).toBe("E = mc^2");
    expect(blockText({ type: "mathBlock" })).toBe("");
  });

  it("distinguishes which checklist item changed in blockText", () => {
    const taskList = (first: boolean, second: boolean) => ({
      type: "taskList",
      content: [
        { type: "taskItem", attrs: { checked: first }, content: [paragraph("First task")] },
        { type: "taskItem", attrs: { checked: second }, content: [paragraph("Second task")] },
      ],
    });
    expect(blockText(taskList(true, false))).not.toBe(blockText(taskList(false, true)));
    expect(blockText(taskList(true, false))).toBe("☑ First task\n☐ Second task");
  });

  it("is undone as one step and merges with a concurrent edit on another Device", () => {
    const note = noteWith(sample);
    const undo = new Y.UndoManager([note.titleText, note.body]);
    note.replaceSnapshot({ ...sample, title: "Restored", blocks: [paragraph("Restored body")] });
    expect(note.title).toBe("Restored");
    undo.undo();
    expect(note.title).toBe(sample.title);
    expect(note.blocks).toEqual(sample.blocks);
    undo.destroy();

    const other = new NoteDoc(note.state);
    const fromNote: Uint8Array[] = [];
    note.onEdit((update) => fromNote.push(update));
    note.replaceSnapshot({ ...sample, title: "Restored" });
    other.setProperty("Owner", { type: "text", value: "kim" });
    for (const update of fromNote) other.apply(update);
    note.apply(other.state);
    expect(other.title).toBe("Restored");
    expect(note.getProperty("Owner")?.value).toBe("kim");
    expect(other.snapshot).toEqual(note.snapshot);
    note.destroy();
    other.destroy();
  });
});

describe("diffVersionSnapshot", () => {
  it("reports title, property, and Block changes against the current Page", () => {
    const current: VersionSnapshot = {
      title: "Trip plan for June",
      blocks: [
        sample.blocks[0] ?? paragraph(""),
        { type: "paragraph", content: [{ type: "text", text: "Pack light" }] },
        paragraph("Book a train"),
      ],
      properties: [
        { key: "status", type: "text", value: "booked" },
        { key: "Budget", type: "number", value: 900 },
      ],
    };
    const diff = diffVersionSnapshot(sample, current);
    expect(diff.title).toEqual({
      changed: true,
      text: [
        { kind: "equal", text: "Trip plan" },
        { kind: "added", text: " for June" },
      ],
    });
    expect(diff.properties).toEqual([
      { kind: "added", key: "Budget", after: { key: "Budget", type: "number", value: 900 } },
      {
        kind: "changed",
        key: "status",
        before: { key: "Status", type: "text", value: "draft" },
        after: { key: "status", type: "text", value: "booked" },
      },
      { kind: "removed", key: "tags", before: { key: "tags", type: "tags", value: ["travel"] } },
    ]);
    expect(diff.blocks.map((change) => change.kind)).toEqual(["equal", "changed", "added"]);
    const changed = diff.blocks[1];
    expect(changed?.kind === "changed" ? changed.text : undefined).toEqual([
      { kind: "equal", text: "Pack" },
      { kind: "added", text: " light" },
    ]);
  });

  it("reports nothing changed for equal snapshots", () => {
    const diff = diffVersionSnapshot(sample, sample);
    expect(diff.title.changed).toBe(false);
    expect(diff.properties.every((change) => change.kind === "unchanged")).toBe(true);
    expect(diff.blocks.every((change) => change.kind === "equal")).toBe(true);
  });

  it("lists a Block whose type changed as removed and added", () => {
    const diff = diffVersionSnapshot(
      { ...sample, blocks: [paragraph("Title")] },
      { ...sample, blocks: [{ type: "heading", content: [{ type: "text", text: "Title" }] }] },
    );
    expect(diff.blocks.map((change) => change.kind)).toEqual(["removed", "added"]);
  });

  it("diffs text word by word, keeping whitespace", () => {
    expect(diffText("the quick brown fox", "the slow brown fox jumps")).toEqual([
      { kind: "equal", text: "the " },
      { kind: "removed", text: "quick" },
      { kind: "added", text: "slow" },
      { kind: "equal", text: " brown fox" },
      { kind: "added", text: " jumps" },
    ]);
    expect(diffText("", "")).toEqual([]);
  });

  it("renders disambiguated footnote labels in blockText when given a document resolver", () => {
    const blocks: BlockJson[] = [
      {
        type: "paragraph",
        content: [
          { type: "footnoteRef", attrs: { label: "1", id: "fn-a" } },
          { type: "footnoteRef", attrs: { label: "1", id: "fn-b" } },
        ],
      },
      { type: "footnoteDef", attrs: { label: "1", id: "fn-a" }, content: [paragraph("First")] },
      { type: "footnoteDef", attrs: { label: "1", id: "fn-b" }, content: [paragraph("Second")] },
    ];
    const resolver = resolveFootnoteLabels(collectFootnoteItems(blocks));
    expect(blocks.map((block) => blockText(block, resolver))).toEqual(["[^1][^2]", "[^1]: First", "[^2]: Second"]);
  });
});
