import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  attachmentBlockTypes,
  convertPropertyValue,
  defaultPropertyValue,
  emptyNoteState,
  findInlineTags,
  hasUnappliedDependencies,
  imageDimension,
  imageSizeOf,
  isPropertyType,
  normalizePropertyKey,
  NoteDoc,
  noteLinkTypes,
  pdfPage,
  propertyTypes,
  taskAttributes,
  taskMarkers,
  taskStatusOf,
  taskStatusOfMarker,
  type BlockJson,
} from "./note-doc";

const [trip, packing, journal] = [
  "0b9a3c1e-5f4d-4e2a-9c7b-1d2e3f4a5b6c",
  "7e6d5c4b-3a29-4180-8f7e-6d5c4b3a2918",
  "c0ffee00-1234-4abc-8def-0123456789ab",
];

function linkElement(type: string, id: unknown): Y.XmlElement {
  const element = new Y.XmlElement(type);
  Reflect.apply(element.setAttribute, element, ["note", id]);
  return element;
}

function editApart(start: string, left: string, right: string): [string, string] {
  const original = new NoteDoc(emptyNoteState);
  original.title = start;
  const a = new NoteDoc(original.state);
  const b = new NoteDoc(original.state);
  const fromA: Uint8Array[] = [];
  const fromB: Uint8Array[] = [];
  a.onEdit((update) => fromA.push(update));
  b.onEdit((update) => fromB.push(update));
  a.title = left;
  b.title = right;
  for (const update of fromB) a.apply(update);
  for (const update of fromA) b.apply(update);
  const result: [string, string] = [a.title, b.title];
  original.destroy();
  a.destroy();
  b.destroy();
  return result;
}

describe("NoteDoc", () => {
  it("starts with an empty title, body, and link set", () => {
    const note = new NoteDoc(emptyNoteState);
    expect(note.title).toBe("");
    expect(note.body.length).toBe(0);
    expect(note.blocks).toEqual([]);
    expect(note.linkedNotes).toEqual(new Set());
    note.destroy();
  });

  it("round-trips arbitrary grapheme titles including surrogate pairs through state", () => {
    fc.assert(
      fc.property(fc.string({ unit: "grapheme" }), fc.string({ unit: "grapheme" }), (first, second) => {
        const note = new NoteDoc(emptyNoteState);
        note.title = first;
        note.title = second;
        const reloaded = new NoteDoc(note.state);
        expect(reloaded.title).toBe(second);
        note.destroy();
        reloaded.destroy();
      }),
    );
  });

  it("merges concurrent non-overlapping title edits without losing either side", () => {
    expect(editApart("Groceries", "Groceries list", "Big Groceries")).toEqual([
      "Big Groceries list",
      "Big Groceries list",
    ]);
  });

  it("converges to the same title on both devices for arbitrary concurrent edits", () => {
    fc.assert(
      fc.property(
        fc.string({ unit: "grapheme" }),
        fc.string({ unit: "grapheme" }),
        fc.string({ unit: "grapheme" }),
        (start, left, right) => {
          const [a, b] = editApart(start, left, right);
          expect(a).toBe(b);
        },
      ),
    );
  });

  it("does not emit an update when setting the title to its current value", () => {
    const note = new NoteDoc(emptyNoteState);
    note.title = "Same";
    const updates: Uint8Array[] = [];
    note.onUpdate((update) => updates.push(update));
    note.title = "Same";
    expect(updates).toEqual([]);
    note.destroy();
  });

  it("collects distinct linked note IDs across nested blocks and ignores non-link or non-string attributes", () => {
    const note = new NoteDoc(emptyNoteState);
    const item = new Y.XmlElement("listItem");
    const sentence = new Y.XmlElement("paragraph");
    sentence.insert(0, [new Y.XmlText("ask "), linkElement(noteLinkTypes.mention, packing), new Y.XmlText(" later")]);
    item.insert(0, [sentence]);
    const list = new Y.XmlElement("bulletList");
    list.insert(0, [item]);
    note.body.insert(0, [
      linkElement(noteLinkTypes.block, trip),
      list,
      linkElement(noteLinkTypes.block, packing),
      linkElement("image", journal),
      linkElement(noteLinkTypes.block, Number.NaN),
      linkElement(noteLinkTypes.mention, 42),
    ]);

    const reloaded = new NoteDoc(note.state);
    expect(reloaded.linkedNotes).toEqual(new Set([trip, packing]));
    note.destroy();
    reloaded.destroy();
  });

  it("collects distinct Attachment IDs from image and file Blocks at any depth, skipping web-only images", () => {
    const image = (attachment?: string): BlockJson => ({
      type: attachmentBlockTypes.image,
      attrs: attachment === undefined ? { src: "https://example.com/a.png" } : { attachment },
    });
    const file = (attachment: string): BlockJson => ({ type: attachmentBlockTypes.file, attrs: { attachment } });
    const paragraph = (...content: BlockJson[]): BlockJson => ({ type: "paragraph", content });
    const note = new NoteDoc(emptyNoteState);
    note.blocks = [
      image(trip),
      image(),
      image(""),
      { type: "callout", content: [paragraph({ type: "text", text: "see" }), file(packing)] },
      {
        type: "table",
        content: [{ type: "tableRow", content: [{ type: "tableCell", content: [image(journal), image(trip)] }] }],
      },
      { type: "bulletList", content: [{ type: "listItem", content: [file(journal)] }] },
      { type: "blockquote", content: [file(packing)] },
      { type: noteLinkTypes.block, attrs: { attachment: "not-an-attachment-block" } },
    ];

    const reloaded = new NoteDoc(note.state);
    const empty = new NoteDoc(emptyNoteState);
    expect(reloaded.referencedAttachments).toEqual(new Set([trip, packing, journal]));
    expect(empty.referencedAttachments).toEqual(new Set());
    note.destroy();
    reloaded.destroy();
    empty.destroy();
  });

  it("extracts to-do tasks in document order and toggles them by index across Yjs sync", () => {
    const note = new NoteDoc(emptyNoteState);
    const synced = new NoteDoc(emptyNoteState);
    note.onUpdate((update) => synced.apply(update));

    note.blocks = [
      {
        type: "taskList",
        content: [
          {
            type: "taskItem",
            attrs: { checked: false },
            content: [
              { type: "paragraph", content: [{ type: "text", text: "Pack gear" }] },
              {
                type: "taskList",
                content: [
                  {
                    type: "taskItem",
                    attrs: { checked: true },
                    content: [{ type: "paragraph", content: [{ type: "text", text: "Passport" }] }],
                  },
                ],
              },
            ],
          },
          {
            type: "taskItem",
            attrs: { checked: false },
            content: [{ type: "paragraph", content: [{ type: "text", text: "Charge batteries" }] }],
          },
        ],
      },
    ];

    expect(synced.tasks()).toEqual([
      { index: 0, text: "Pack gear", checked: false },
      { index: 1, text: "Passport", checked: true },
      { index: 2, text: "Charge batteries", checked: false },
    ]);

    expect(note.setTaskChecked(0, true, { expectedText: "Pack gear" })).toBe(true);
    expect(note.setTaskChecked(0, true, { expectedText: "Pack gear" })).toBe(false);
    expect(note.setTaskChecked(99, true)).toBe(false);
    // A shifted index with expectedText finds the unique matching task instead of mutating the wrong one.
    expect(note.setTaskChecked(0, true, { expectedText: "Charge batteries" })).toBe(true);
    expect(synced.tasks()).toEqual([
      { index: 0, text: "Pack gear", checked: true },
      { index: 1, text: "Passport", checked: true },
      { index: 2, text: "Charge batteries", checked: true },
    ]);

    // Inline Page links inside tasks resolve via titleOf.
    note.blocks = [
      {
        type: "taskList",
        content: [
          {
            type: "taskItem",
            attrs: { checked: false },
            content: [
              {
                type: "paragraph",
                content: [
                  { type: "text", text: "Review " },
                  { type: noteLinkTypes.mention, attrs: { note: trip } },
                  { type: "text", text: " today" },
                ],
              },
            ],
          },
        ],
      },
    ];
    expect(note.tasks((id) => (id === trip ? "Budget" : undefined))).toEqual([
      { index: 0, text: "Review Budget today", checked: false },
    ]);

    note.destroy();
    synced.destroy();
  });

  it("counts only a done to-do as checked, and makes a ticked or unticked one done or open", () => {
    const note = new NoteDoc(emptyNoteState);
    const toDo = (attrs: Record<string, unknown>, words: string): BlockJson => ({
      type: "taskItem",
      attrs,
      content: [{ type: "paragraph", content: [{ type: "text", text: words }] }],
    });
    note.blocks = [
      {
        type: "taskList",
        content: [
          toDo(taskAttributes("cancelled"), "Dropped"),
          toDo(taskAttributes("question"), "Unsure"),
          toDo(taskAttributes("done"), "Done"),
        ],
      },
    ];
    expect(note.tasks().map((task) => task.checked)).toEqual([false, false, true]);
    expect(note.setTaskChecked(0, true, { expectedText: "Dropped" })).toBe(true);
    expect(note.setTaskChecked(2, false, { expectedText: "Done" })).toBe(true);
    const statuses = (note.blocks[0]?.content ?? []).map((item) => taskStatusOf(item.attrs));
    expect(statuses).toEqual(["done", "question", "todo"]);
    note.destroy();
  });

  it("reads a to-do's status, letting checked win, and its Markdown marker", () => {
    expect(taskStatusOf(undefined)).toBe("todo");
    expect(taskStatusOf({ checked: true, status: "cancelled" })).toBe("done");
    expect(taskStatusOf({ checked: false, status: "done" })).toBe("todo");
    expect(taskStatusOf({ checked: false, status: "question" })).toBe("question");
    expect(taskStatusOf({ checked: "true" })).toBe("done");
    expect(["todo", "done", "cancelled", "question"].map((status) => taskMarkers[taskStatusOf({ status })])).toEqual([
      " ",
      " ",
      "-",
      "?",
    ]);
    expect([" ", "x", "X", "-", "?", "/"].map(taskStatusOfMarker)).toEqual([
      "todo",
      "done",
      "done",
      "cancelled",
      "question",
      undefined,
    ]);
  });

  it("notifies onEdit only for local changes and onUpdate for both local and applied updates", () => {
    const here = new NoteDoc(emptyNoteState);
    const there = new NoteDoc(emptyNoteState);
    const edits: Uint8Array[] = [];
    const updates: Uint8Array[] = [];
    const stopEdit = here.onEdit((update) => edits.push(update));
    const stopUpdate = here.onUpdate((update) => updates.push(update));
    there.onUpdate((update) => here.apply(update));

    there.title = "Shopping";
    here.title = "Shopping list";
    expect(here.title).toBe("Shopping list");
    expect([edits.length, updates.length]).toEqual([1, 2]);

    const copy = new NoteDoc(there.state);
    for (const edit of edits) copy.apply(edit);
    expect(copy.title).toBe("Shopping list");

    stopEdit();
    stopUpdate();
    here.title = "Final";
    expect([edits.length, updates.length]).toEqual([1, 2]);

    here.destroy();
    there.destroy();
    copy.destroy();
  });

  it("rejects bytes that are not a valid Yjs update", () => {
    expect(() => new NoteDoc(new Uint8Array([255, 255, 255]))).toThrow();
    const note = new NoteDoc(emptyNoteState);
    expect(() => note.apply(new Uint8Array([1, 2, 3]))).toThrow();
    note.destroy();
  });
});

describe("image sizes and PDF pages", () => {
  it.each([
    [300, 300],
    ["300", 300],
    [300.6, 301],
    [1, 32],
    [9000, 4096],
    [0, null],
    [-20, null],
    ["", null],
    ["wide", null],
    [Number.NaN, null],
    [Number.POSITIVE_INFINITY, null],
    [null, null],
    [true, null],
  ])("keeps %j as a width or height of %j", (value, expected) => {
    expect(imageDimension(value)).toBe(expected);
  });

  it("keeps a height only beside a width", () => {
    expect(imageSizeOf({ width: 300, height: 200 })).toEqual({ width: 300, height: 200 });
    expect(imageSizeOf({ width: 300 })).toEqual({ width: 300, height: null });
    expect(imageSizeOf({ height: 200 })).toEqual({ width: null, height: null });
    expect(imageSizeOf(undefined)).toEqual({ width: null, height: null });
  });

  it.each([
    [1, 1],
    ["12", 12],
    [99_999, 99_999],
    [100_000, null],
    [0, null],
    [2.5, null],
    ["", null],
    ["p3", null],
    [null, null],
  ])("reads PDF page %j as %j", (value, expected) => {
    expect(pdfPage(value)).toBe(expected);
  });
});

describe("NoteDoc blocks", () => {
  const sampleBlocks: BlockJson[] = [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Plan" }] },
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Buy " },
        { type: "text", text: "bread", marks: [{ type: "bold" }, { type: "italic" }] },
        { type: "hardBreak" },
        { type: noteLinkTypes.mention, attrs: { note: trip } },
        { type: "text", text: " today" },
      ],
    },
    { type: "codeBlock", content: [{ type: "text", text: "x = 1" }] },
    { type: "horizontalRule" },
  ];

  it("round-trips ProseMirror blocks through Yjs state", () => {
    const note = new NoteDoc(emptyNoteState);
    note.blocks = sampleBlocks;
    const reloaded = new NoteDoc(note.state);
    expect(reloaded.blocks).toEqual(sampleBlocks);
    expect(reloaded.linkedNotes).toEqual(new Set([trip]));
    note.destroy();
    reloaded.destroy();
  });

  it("replaces previous blocks and omits null attributes", () => {
    const note = new NoteDoc(emptyNoteState);
    note.blocks = sampleBlocks;
    note.blocks = [{ type: "codeBlock", attrs: { language: null } }];
    expect(note.blocks).toEqual([{ type: "codeBlock" }]);
    note.destroy();
  });

  it("strips y-prosemirror overlapping mark hash suffixes when reading blocks", () => {
    const note = new NoteDoc(emptyNoteState);
    const paragraph = new Y.XmlElement("paragraph");
    const text = new Y.XmlText();
    text.insert(0, "link", { "link--Ab12+/Cd": { href: "https://example.com" } });
    paragraph.insert(0, [text]);
    note.body.insert(0, [paragraph]);

    expect(note.blocks).toEqual([
      {
        type: "paragraph",
        content: [{ type: "text", text: "link", marks: [{ type: "link", attrs: { href: "https://example.com" } }] }],
      },
    ]);
    note.destroy();
  });
});

describe("NoteDoc searchText", () => {
  const cell = (text: string): BlockJson => ({
    type: "tableCell",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });
  const paragraph = (...content: BlockJson[]): BlockJson => ({ type: "paragraph", content });
  const text = (value: string): BlockJson => ({ type: "text", text: value });

  function searchTextOf(blocks: BlockJson[], titles: Record<string, string> = {}): string {
    const note = new NoteDoc(emptyNoteState);
    note.blocks = blocks;
    const found = note.searchText((id) => titles[id]);
    note.destroy();
    return found;
  }

  it("puts each Block on its own line so words in adjacent Blocks never join", () => {
    const found = searchTextOf([
      { type: "heading", attrs: { level: 1 }, content: [text("Ridge")] },
      paragraph(text("north"), { type: "text", text: "ern", marks: [{ type: "bold" }] }),
      {
        type: "bulletList",
        content: [{ type: "listItem", content: [paragraph(text("first"))] }],
      },
      {
        type: "taskList",
        content: [{ type: "taskItem", attrs: { checked: true }, content: [paragraph(text("second"))] }],
      },
      { type: "blockquote", content: [paragraph(text("quoted"))] },
      { type: "callout", attrs: { tone: "note" }, content: [paragraph(text("aside"))] },
      { type: "table", content: [{ type: "tableRow", content: [cell("left"), cell("right")] }] },
      { type: "codeBlock", content: [text("let a = 1;\nlet b = 2;")] },
      { type: "horizontalRule" },
    ]);
    expect(found).toBe(
      ["Ridge", "northern", "first", "second", "quoted", "aside", "left", "right", "let a = 1;", "let b = 2;"].join(
        "\n",
      ),
    );
  });

  it("omits author hidden comments from searchText and task labels", () => {
    const note = new NoteDoc(emptyNoteState);
    note.blocks = [
      paragraph(text("Visible "), { type: "text", text: "secret note", marks: [{ type: "hiddenComment" }] }),
      { type: "hiddenCommentBlock", content: [paragraph(text("Private draft"))] },
      {
        type: "taskList",
        content: [
          {
            type: "taskItem",
            attrs: { checked: false, status: "todo" },
            content: [
              paragraph(text("Ship "), { type: "text", text: "internally", marks: [{ type: "hiddenComment" }] }),
              { type: "hiddenCommentBlock", content: [paragraph(text("Hidden detail"))] },
            ],
          },
        ],
      },
    ];
    expect(note.searchText(() => undefined)).toBe("Visible\nShip");
    expect(note.tasks()).toEqual([{ index: 0, text: "Ship", checked: false }]);
    note.destroy();
  });

  it("includes inline math LaTeX in task labels so tasks with distinct formulas stay distinct", () => {
    const note = new NoteDoc(emptyNoteState);
    note.blocks = [
      {
        type: "taskList",
        content: [
          {
            type: "taskItem",
            attrs: { checked: false, status: "todo" },
            content: [paragraph(text("Solve "), { type: "mathInline", attrs: { latex: "x" } })],
          },
          {
            type: "taskItem",
            attrs: { checked: false, status: "todo" },
            content: [paragraph(text("Solve "), { type: "mathInline", attrs: { latex: "y" } })],
          },
        ],
      },
    ];
    expect(note.tasks()).toEqual([
      { index: 0, text: "Solve x", checked: false },
      { index: 1, text: "Solve y", checked: false },
    ]);
    expect(note.setTaskChecked(0, true, { expectedText: "Solve y" })).toBe(true);
    expect(note.tasks()).toEqual([
      { index: 0, text: "Solve x", checked: false },
      { index: 1, text: "Solve y", checked: true },
    ]);
    note.destroy();
  });

  it("reads linked Pages as their titles, and images and files as their captions and names", () => {
    const found = searchTextOf(
      [
        paragraph(text("See"), { type: noteLinkTypes.mention, attrs: { note: trip } }, text("now")),
        { type: noteLinkTypes.block, attrs: { note: packing } },
        paragraph(text("Gone:"), { type: noteLinkTypes.mention, attrs: { note: journal } }),
        { type: attachmentBlockTypes.image, attrs: { attachment: "a1", alt: "Lichen on granite" } },
        { type: attachmentBlockTypes.image, attrs: { src: "https://example.com/x.png" } },
        { type: attachmentBlockTypes.file, attrs: { attachment: "a2", name: "survey-grid.pdf" } },
      ],
      { [trip]: "Alpine trip", [packing]: "Packing list" },
    );
    expect(found).toBe(
      ["See Alpine trip now", "Packing list", "Gone:", "Lichen on granite", "survey-grid.pdf"].join("\n"),
    );
  });

  it("reads math as its LaTeX, inline within its line and a math Block on a line of its own", () => {
    const found = searchTextOf([
      paragraph(text("Area"), { type: "mathInline", attrs: { latex: "\\pi r^2" } }, text("here")),
      { type: "mathBlock", attrs: { latex: "E = mc^2" } },
      { type: "mathBlock", attrs: {} },
    ]);
    expect(found).toBe(["Area \\pi r^2 here", "E = mc^2"].join("\n"));
  });

  it("normalizes text to NFC so composed and decomposed accents search alike", () => {
    const decomposed = "Café résumé";
    const found = searchTextOf([paragraph(text(decomposed))], {});
    expect(found).toBe("Café résumé");
    expect(found).toBe(decomposed.normalize("NFC"));
  });

  it("is empty for an empty body", () => {
    expect(searchTextOf([])).toBe("");
  });
});

describe("NoteDoc properties", () => {
  it("stores, normalizes, renames, and deletes all 7 property types and includes page links in linkedNotes", () => {
    const doc = new NoteDoc(emptyNoteState);
    try {
      expect(doc.properties).toEqual([]);
      expect(normalizePropertyKey("  status  ")).toBe("status");
      expect(normalizePropertyKey("bad:key")).toBeUndefined();
      expect(normalizePropertyKey("   ")).toBeUndefined();

      for (const type of propertyTypes) {
        expect(defaultPropertyValue(type).type).toBe(type);
      }

      expect(doc.setProperty("status", { type: "text", value: "In progress" })).toBe(true);
      expect(doc.setProperty("priority", { type: "number", value: 2 })).toBe(true);
      expect(doc.setProperty("done", { type: "checkbox", value: true })).toBe(true);
      expect(doc.setProperty("due", { type: "date", value: "2026-12-20" })).toBe(true);
      expect(doc.setProperty("authors", { type: "list", value: [" Ada ", "", "Grace"] })).toBe(true);
      expect(doc.setProperty("tags", { type: "tags", value: ["#Fieldwork", "fieldwork", " #Alpine "] })).toBe(true);
      expect(doc.setProperty("related", { type: "page", value: trip })).toBe(true);

      // Setting identical value is a no-op.
      expect(doc.setProperty("status", { type: "text", value: "In progress" })).toBe(false);
      expect(doc.setProperty("bad:key", { type: "text", value: "x" })).toBe(false);

      const reloaded = new NoteDoc(doc.state);
      try {
        expect(reloaded.properties).toEqual([
          { key: "authors", type: "list", value: ["Ada", "Grace"] },
          { key: "done", type: "checkbox", value: true },
          { key: "due", type: "date", value: "2026-12-20" },
          { key: "priority", type: "number", value: 2 },
          { key: "related", type: "page", value: trip },
          { key: "status", type: "text", value: "In progress" },
          { key: "tags", type: "tags", value: ["Fieldwork", "Alpine"] },
        ]);
        expect(reloaded.linkedNotes).toEqual(new Set([trip]));
      } finally {
        reloaded.destroy();
      }

      // Rename succeeds and refuses collisions.
      expect(doc.renameProperty("status", "state")).toBe(true);
      expect(doc.renameProperty("state", "done")).toBe(false);
      expect(doc.getProperty("STATE")).toEqual({ key: "state", type: "text", value: "In progress" });

      // Delete removes case-insensitively.
      expect(doc.deleteProperty("RELATED")).toBe(true);
      expect(doc.deleteProperty("missing")).toBe(false);
      expect(doc.linkedNotes).toEqual(new Set());
    } finally {
      doc.destroy();
    }
  });

  it("merges concurrent edits to different property keys across two Devices without conflict", () => {
    const base = new NoteDoc(emptyNoteState);
    base.setProperty("status", { type: "text", value: "Draft" });
    const a = new NoteDoc(base.state);
    const b = new NoteDoc(base.state);
    const fromA: Uint8Array[] = [];
    const fromB: Uint8Array[] = [];
    a.onEdit((u) => fromA.push(u));
    b.onEdit((u) => fromB.push(u));

    a.setProperty("tags", { type: "tags", value: ["fieldwork", "urgent"] });
    b.setProperty("due", { type: "date", value: "2026-12-31" });
    b.setProperty("priority", { type: "number", value: 1 });

    for (const u of fromB) a.apply(u);
    for (const u of fromA) b.apply(u);

    expect(a.properties).toEqual(b.properties);
    expect(a.properties).toEqual([
      { key: "due", type: "date", value: "2026-12-31" },
      { key: "priority", type: "number", value: 1 },
      { key: "status", type: "text", value: "Draft" },
      { key: "tags", type: "tags", value: ["fieldwork", "urgent"] },
    ]);

    base.destroy();
    a.destroy();
    b.destroy();
  });

  it("keeps the visible value when renaming a case-colliding property and ignores malformed aliases", () => {
    const a = new NoteDoc(emptyNoteState);
    const b = new NoteDoc(emptyNoteState);
    a.setProperty("Status", { type: "text", value: "upper" });
    b.setProperty("status", { type: "text", value: "lower" });
    const aState = a.state;
    a.apply(b.state);
    b.apply(aState);

    const visible = a.getProperty("status");
    expect(visible).toEqual(b.getProperty("status"));
    expect(visible?.value).toBe("lower");
    expect(a.renameProperty(visible?.key ?? "status", "stage")).toBe(true);
    expect(a.getProperty("stage")).toEqual({ key: "stage", type: "text", value: "lower" });

    const wire = new Y.Doc();
    const map = wire.getMap("properties");
    map.set("A", { type: "number", value: "corrupt" });
    map.set("a", { type: "text", value: "valid" });
    const c = new NoteDoc(Y.encodeStateAsUpdate(wire));
    expect(c.getProperty("a")).toEqual({ key: "a", type: "text", value: "valid" });
    expect(c.renameProperty("a", "b")).toBe(true);
    expect(c.getProperty("b")).toEqual({ key: "b", type: "text", value: "valid" });

    a.destroy();
    b.destroy();
    c.destroy();
    wire.destroy();
  });

  it("rejects impossible calendar dates", () => {
    const doc = new NoteDoc(emptyNoteState);
    try {
      doc.setProperty("bad", { type: "date", value: "2026-02-31" });
      doc.setProperty("worse", { type: "date", value: "2026-99-99" });
      doc.setProperty("leap", { type: "date", value: "2024-02-29" });
      expect(doc.getProperty("bad")).toEqual({ key: "bad", type: "date", value: null });
      expect(doc.getProperty("worse")).toEqual({ key: "worse", type: "date", value: null });
      expect(doc.getProperty("leap")).toEqual({ key: "leap", type: "date", value: "2024-02-29" });
    } finally {
      doc.destroy();
    }
  });

  it("converts compatible values across property types and validates type names", () => {
    expect(propertyTypes.every((t) => isPropertyType(t))).toBe(true);
    expect(isPropertyType("unknown")).toBe(false);

    expect(convertPropertyValue({ type: "text", value: " 42.5 " }, "number")).toEqual({ type: "number", value: 42.5 });
    expect(convertPropertyValue({ type: "text", value: "nope" }, "number")).toEqual({ type: "number", value: null });
    expect(convertPropertyValue({ type: "number", value: 7 }, "text")).toEqual({ type: "text", value: "7" });
    expect(convertPropertyValue({ type: "text", value: "yes" }, "checkbox")).toEqual({ type: "checkbox", value: true });
    expect(convertPropertyValue({ type: "text", value: "2026-02-31" }, "date")).toEqual({ type: "date", value: null });
    expect(convertPropertyValue({ type: "text", value: "2026-05-01" }, "date")).toEqual({
      type: "date",
      value: "2026-05-01",
    });
    expect(convertPropertyValue({ type: "text", value: "#alpha, beta, ALPHA" }, "tags")).toEqual({
      type: "tags",
      value: ["alpha", "beta"],
    });
    expect(convertPropertyValue({ type: "list", value: ["Ada", "Grace"] }, "text")).toEqual({
      type: "text",
      value: "Ada, Grace",
    });
    expect(
      convertPropertyValue({ type: "page", value: trip }, "text", (id) => (id === trip ? "Trip" : undefined)),
    ).toEqual({ type: "text", value: "Trip" });
  });

  it("extracts Obsidian-style inline #tags while ignoring code, links, and numbers", () => {
    expect(findInlineTags("Check #todo and (#2026/q1) not #123 or foo#bar or # heading")).toEqual([
      { tag: "todo", start: 6, end: 11 },
      { tag: "2026/q1", start: 17, end: 25 },
    ]);
    // Unicode combining marks, Devanagari, emoji, and raw NFD span lengths are preserved.
    expect(findInlineTags("#cafe\u0301 #नमस्ते #🍕")).toEqual([
      { tag: "café", start: 0, end: 6 },
      { tag: "नमस्ते", start: 7, end: 14 },
      { tag: "🍕", start: 15, end: 18 },
    ]);

    const doc = new NoteDoc(emptyNoteState);
    try {
      doc.setProperty("tags", { type: "tags", value: ["Fieldwork", "urgent", "οσ"] });
      doc.blocks = [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Track #todo and #fieldwork and #ΟΣ and " },
            { type: "text", text: "#inline-code", marks: [{ type: "code" }] },
            { type: "text", text: "#aftercode and " },
            { type: "text", text: "#linked", marks: [{ type: "link", attrs: { href: "https://example.com#linked" } }] },
            { type: "text", text: "#afterlink plus #2026/q1." },
            { type: "hardBreak" },
            { type: "text", text: "#afterbreak " },
            { type: noteLinkTypes.mention, attrs: { note: trip } },
            { type: "text", text: "#aftermention" },
          ],
        },
        { type: "codeBlock", content: [{ type: "text", text: "#in-code-block" }] },
      ];
      expect(doc.inlineTags).toEqual(["todo", "fieldwork", "ΟΣ", "2026/q1", "afterbreak"]);
      expect(doc.allTags).toEqual(["Fieldwork", "urgent", "οσ", "todo", "2026/q1", "afterbreak"]);
    } finally {
      doc.destroy();
    }
  });

  it("detects when an update depends on missing Yjs causal items or deletes", () => {
    const base = new NoteDoc(emptyNoteState);
    base.title = "Draft";
    const baseState = base.state;

    // A standalone edit on top of `baseState` has no missing dependencies.
    const independent = new NoteDoc(baseState);
    let independentUpdate = emptyNoteState;
    independent.onEdit((u) => {
      independentUpdate = u;
    });
    independent.title = "Draft (independent)";
    expect(hasUnappliedDependencies(baseState, independentUpdate)).toBe(false);

    // An edit that appends after an intermediate dropped edit depends on missing causal structs.
    const intermediate = new NoteDoc(baseState);
    intermediate.title = "Draft by Sam";
    const dependent = new NoteDoc(intermediate.state);
    let dependentUpdate = emptyNoteState;
    dependent.onEdit((u) => {
      dependentUpdate = u;
    });
    dependent.title = "Draft by Sam + Kim";
    expect(hasUnappliedDependencies(baseState, dependentUpdate)).toBe(true);
    expect(hasUnappliedDependencies(intermediate.state, dependentUpdate)).toBe(false);

    base.destroy();
    independent.destroy();
    intermediate.destroy();
    dependent.destroy();
  });
});
