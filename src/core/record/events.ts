/**
 * The event catalogue: every change to a Space and every act of the learner
 * is one of these lines in a device's own log; a Space's state is the replay
 * of all its devices' events (replay.ts). One declaration per kind gives both
 * the TypeScript type and the check that guards the disk.
 *
 * Hides: how a line is read. `parseLine` answers one of three ways and never
 * throws:
 * - an `event` of a kind and version this app knows, whose shape checks;
 * - `unknown`: a valid envelope of a kind (or a newer version of one) this
 *   app does not know. It is kept in the log and not applied. If it carries
 *   `map: true` it may have changed the structure, and `structural` says the
 *   Space must then open read-only; without `map` it is ignored, because it
 *   cannot change the structure;
 * - `skip`: not JSON, not an envelope, or a known kind whose shape fails.
 *   Nothing that fails to parse is ever overwritten, so a bad line costs that
 *   line only.
 *
 * One departure from a plain reading of the catalogue: `space.create` and
 * `idea.create` name their kind `spaceKind` and `ideaKind`, because a field
 * called `kind` would be the envelope's own (the line's `kind` is the event's
 * kind, and a JSON object cannot hold two).
 *
 * Evidence added after the first release is additive: the `checked` kind has
 * no `map`, so an older reader ignores it, and a tap option's optional `side`
 * is an unknown key to one that predates it. The question kinds that came later
 * are additive for a new optional field (`frame`, `diagram`, `reason`, `language`)
 * but not for a new value: a reader that predates the shapes `sort` and `label`,
 * the form `fill` or the answer `{ gaps }` finds the line fails its check and skips
 * it (as it does any line of a shape it does not know), so on that device those
 * questions do not exist and their attempts are evidence of a question it lacks. A
 * run of "I already know this"
 * answers is grouped by the `sitting` id its attempts share (`via: "knowIt"`).
 * The words beside a highlight are changed by a `margin` event (no `map`): a reader
 * that predates it keeps showing the words the highlight was made with. A highlight's
 * optional `place` (which appearance of its words) is an unknown key to a reader that
 * predates it, which marks the words' first appearance instead.
 *
 * A lesson written with everything beside it (its criteria, checklist and
 * questions) is one `teaching.set` line, so a write cut short leaves the line
 * unreadable and none of it shows: never a new lesson without its bank. It
 * replays as the lines that said the same before it existed (`unpack`: a
 * `lesson.set`, then each `mustHave.create`, `wrong.create`, `checklist.delete`,
 * `checklist.create` and `question.add`), and those lines, already in logs,
 * replay as they always did. It is structural, so a Jukpo that predates it
 * opens the Space read-only rather than show a lesson without its bank.
 *
 * Any other change of several events is one `batch` line for the same reason
 * (`pack`): all of it shows or none of it, so drafted areas never arrive one
 * by one, and a retry finds the Space as it was before the change. Its parts
 * are the events as separate lines would have said them (each its own id,
 * clock and kind), less the device, time and offset the batch says for all,
 * and they replay exactly as those lines would (`unpack`). A part this app
 * cannot read makes the whole line unknown or skipped, never half applied.
 * It carries `map: true` if any part does, so a Jukpo that predates it opens
 * the Space read-only rather than miss a structural change; one of acts only
 * it ignores, as it does any act it does not know. Lines Jukpo wrote before
 * batches, one event each, replay as they always did.
 *
 * What a caller may rely on: an `Event` is whole (its fields are what its
 * kind declares) and never edited; a change to what it said is a later event.
 * An optional field added to a kind does not change its `v`; a change a
 * reader must understand raises it, or is a kind of its own. This app knows
 * version 1 of every kind.
 */
import type { SpaceId } from "../ids";
import {
  arr,
  both,
  bool,
  count,
  either,
  hash,
  id,
  lit,
  num,
  obj,
  oneOf,
  pair,
  partial,
  pos,
  rec,
  str,
  yes,
  type Infer,
  type Schema,
} from "./schema";
import {
  ATTEMPT_COUNTS,
  ATTEMPT_VIA,
  ATTEMPT_WHY,
  IDEA_KINDS,
  MARKS,
  OPENERS,
  QUESTION_TYPES,
  RECORD_PROVIDER,
  TAP_SHAPES,
} from "../types";

export const CURRENT_VERSION = 1;

/** Hybrid logical clock: physical ms and a counter. */
export type Hlc = [p: number, c: number];

const hlc = pair(count, count);
const envelope = obj({ id: id("e"), kind: str, v: count, h: hlc, dev: id("d"), at: num, tz: num }, { map: yes });
/** What every line carries. `map: true` says the event may change a Space's structure (or the bridges'). */
export type Envelope = Infer<typeof envelope>;

export const modelRef = obj({ provider: oneOf(...Object.values(RECORD_PROVIDER)), model: str });
export type ModelRef = Infer<typeof modelRef>;
const by = oneOf("learner", "model");
export type By = Infer<typeof by>;
export const spaceKind = oneOf("knowledge", "skill");
export const ideaKind = oneOf(...IDEA_KINDS);
export type IdeaKind = Infer<typeof ideaKind>;
const keyPlaces = arr(obj({ keyPoint: id("k"), pos }));
const opener = oneOf(...OPENERS);

// ---- questions ------------------------------------------------------------------

const questionBase = obj(
  {
    id: id("q"),
    keyPoints: arr(id("k")),
    type: oneOf(...QUESTION_TYPES),
    taughtBy: obj({ sentence: str }, { card: id("c") }),
  },
  { context: str, card: id("c"), frame: oneOf("predict", "teach", "cue") },
);
const tapQuestion = obj(
  {
    form: lit("tap"),
    shape: oneOf(...TAP_SHAPES),
    prompt: str,
    options: arr(
      obj({ id: id("o"), text: str }, { misconception: id("w"), feedback: str, side: oneOf("left", "right") }),
    ),
    key: arr(id("o")),
  },
  { diagram: str, reason: str },
);
const typedQuestion = obj({ form: lit("typed"), prompt: str, reference: str }, { language: str });
const fillGap = either(
  obj({ kind: lit("text"), accepted: arr(str) }),
  obj({ kind: lit("number"), value: num, tolerance: num }, { unit: str }),
);
const fillQuestion = obj({ form: lit("fill"), prompt: str, gaps: arr(fillGap) });
const question = both(questionBase, either(tapQuestion, typedQuestion, fillQuestion));
export type Question = Infer<typeof question>;

// ---- evidence -------------------------------------------------------------------

const mark = oneOf(...MARKS);
const grader = either(
  obj({ kind: lit("code") }),
  obj({ kind: lit("learner") }),
  both(obj({ kind: lit("model") }), modelRef),
);
const gradeSet = obj(
  {
    by: grader,
    points: rec(
      id("k"),
      obj(
        { mark: either(mark, lit("untested")) },
        { ticked: arr(id("m")), quote: str, error: str, missing: str, tip: str },
      ),
    ),
  },
  { independent: bool, summary: str },
);
export type GradeSet = Infer<typeof gradeSet>;
export type Mark = Infer<typeof mark>;

// ---- the catalogue ----------------------------------------------------------------

/** A lesson's own fields: what `lesson.set` says, and `teaching.set` with all that is written beside it. */
const lessonFields = {
  idea: id("i"),
  file: hash,
  opener,
  cards: arr(obj({ card: id("c"), keyPoints: arr(id("k")) })),
  by: modelRef,
};

/** Structural kinds: they may change a Space's (or the bridges') structure, and carry `map: true`. */
const STRUCTURAL = {
  // The Space, in its own log.
  "space.create": obj({ space: id("s"), title: str }, { spaceKind }),
  "space.set": obj({
    space: id("s"),
    set: partial({ title: str, kind: spaceKind, icon: str, colour: str, contexts: arr(str) }),
  }),
  "space.delete": obj({ space: id("s") }),
  // The Archive: a Space put away, and taken out again. One register (the later wins); structural, so an older Jukpo,
  // which would show an archived Space as live, opens it read-only instead.
  "space.archive": obj({ space: id("s") }),
  "space.unarchive": obj({ space: id("s") }),
  // One event makes every successor (its id and first fields) as it retires the source, so a crash cannot leave a
  // retired source with no successor.
  "space.split": obj({
    from: id("s"),
    into: arr(obj({ space: id("s"), title: str, areas: arr(id("a")) }, { spaceKind })),
  }),
  "space.merge": obj({ from: arr(id("s")), into: id("s") }),
  "overview.set": obj({ space: id("s"), file: hash, by: modelRef }),
  // Areas.
  "area.create": obj({ area: id("a"), space: id("s"), pos, title: str, afterThis: str, by }),
  "area.set": obj({ area: id("a"), set: partial({ title: str, afterThis: str }) }),
  "area.place": obj({ area: id("a"), space: id("s"), pos }),
  "area.delete": obj({ area: id("a") }),
  "area.split": obj({
    from: id("a"),
    into: arr(obj({ area: id("a"), pos, title: str, afterThis: str, ideas: arr(obj({ idea: id("i"), pos })) })),
  }),
  "area.merge": obj({ from: arr(id("a")), into: id("a"), ideas: arr(obj({ idea: id("i"), pos })) }),
  // Ideas.
  // `space` (optional, added without a new version) says which Space the idea is made in, for an idea whose area has
  // not arrived.
  "idea.create": obj(
    { idea: id("i"), area: id("a"), pos, title: str, ideaKind, afterThis: str, by },
    { sampleQuestion: str, space: id("s") },
  ),
  "idea.set": obj({ idea: id("i"), set: partial({ title: str, kind: ideaKind, afterThis: str, sampleQuestion: str }) }),
  "idea.place": obj({ idea: id("i"), area: id("a"), pos }, { space: id("s") }),
  "idea.delete": obj({ idea: id("i") }),
  "idea.split": obj({
    from: id("i"),
    into: arr(obj({ idea: id("i"), pos, title: str, kind: ideaKind, afterThis: str, keyPoints: keyPlaces })),
  }),
  "idea.merge": obj({ from: arr(id("i")), into: id("i"), keyPoints: keyPlaces }),
  "buildsOn.set": obj({ idea: id("i"), on: id("i"), value: bool }),
  // Key points and their criteria.
  "keyPoint.create": obj({ keyPoint: id("k"), idea: id("i"), pos, text: str, by }),
  "keyPoint.set": obj({ keyPoint: id("k"), text: str }),
  "keyPoint.place": obj({ keyPoint: id("k"), idea: id("i"), pos }),
  "keyPoint.delete": obj({ keyPoint: id("k") }),
  "mustHave.create": obj({ mustHave: id("m"), keyPoint: id("k"), pos, text: str }, { lesson: hash }),
  "mustHave.set": obj({ mustHave: id("m"), text: str }),
  "mustHave.delete": obj({ mustHave: id("m") }),
  "wrong.create": obj({ wrong: id("w"), keyPoint: id("k"), pos, text: str, why: str }, { lesson: hash }),
  "wrong.set": obj({ wrong: id("w"), set: partial({ text: str, why: str }) }),
  "wrong.delete": obj({ wrong: id("w") }),
  "checklist.create": obj({ item: id("x"), idea: id("i"), pos, text: str }),
  "checklist.delete": obj({ item: id("x") }),
  // Lessons and questions.
  "lesson.set": obj(lessonFields, { told: arr(id("e")) }),
  "question.add": obj({ question, by: modelRef }, { lesson: hash }),
  "question.retire": obj({ question: id("q"), why: oneOf("spent", "disputed", "reported", "flagged") }),
  // A lesson with everything written beside it, as one line (see the opening comment); the criteria, items and
  // questions carry the lesson's `file`.
  "teaching.set": obj(
    {
      ...lessonFields,
      mustHaves: arr(obj({ mustHave: id("m"), keyPoint: id("k"), pos, text: str })),
      wrongs: arr(obj({ wrong: id("w"), keyPoint: id("k"), pos, text: str, why: str })),
      checklist: obj({ removed: arr(id("x")), added: arr(obj({ item: id("x"), pos, text: str })) }),
      questions: arr(obj({ question, by: modelRef })),
    },
    { told: arr(id("e")) },
  ),
  // The record log: bridges between ideas in different Spaces.
  "bridge.add": obj({ bridge: id("b"), ends: pair(id("i"), id("i")), sentence: str, by }),
  "bridge.set": obj({
    bridge: id("b"),
    set: partial({ sentence: str, state: oneOf("suggested", "kept", "dismissed") }),
  }),
  "bridge.delete": obj({ bridge: id("b") }),
} as const;

/** Evidence and the learner's acts: not structural, so an unknown one is only ignored. */
const ACTS = {
  attempt: obj(
    {
      idea: id("i"),
      keyPoints: arr(id("k")),
      question: id("q"),
      prompt: str,
      form: oneOf("tap", "typed"),
      answer: either(
        obj({ options: arr(id("o")) }, { reason: str }),
        obj({ text: str }, { dictated: bool }),
        obj({ gaps: arr(str) }),
      ),
      counts: oneOf(...ATTEMPT_COUNTS),
      via: oneOf(...ATTEMPT_VIA),
      grades: arr(gradeSet),
    },
    {
      guessing: bool,
      why: oneOf(...ATTEMPT_WHY),
      sitting: id("t"),
    },
  ),
  grade: obj({ attempt: id("e"), grade: gradeSet }),
  dispute: obj({ attempt: id("e") }, { keyPoint: id("k") }),
  report: obj(
    { what: oneOf("notTaught", "error"), idea: id("i") },
    { question: id("q"), card: id("c"), attempt: id("e"), note: str },
  ),
  open: obj({ idea: id("i") }),
  read: obj({ idea: id("i"), lesson: hash, card: id("c") }),
  /**
   * The independent check's verdict on a lesson, written once per lesson. `ok: false` freezes the idea (see replay).
   */
  checked: obj(
    { idea: id("i"), lesson: hash, by: modelRef, ok: bool, independent: bool },
    { keyPoints: arr(id("k")), why: str },
  ),
  mastered: obj({ idea: id("i"), on: bool }),
  take: obj({ idea: id("i"), text: str }),
  tick: obj({ item: id("x"), on: bool }),
  /**
   * `place`: which appearance of the words in the card's text (see `HighlightPlace`). A reader that predates it ignores
   * it and draws the words' first appearance.
   */
  highlight: obj(
    { idea: id("i"), lesson: hash, card: id("c"), quote: str },
    { note: str, place: obj({ n: count, before: str, after: str }) },
  ),
  unhighlight: obj({ highlight: id("e") }),
  /**
   * What is written beside a highlight from now on, replacing what it was made with (`""`: nothing). Later than the
   * highlight: an older reader ignores it and shows the words it was made with.
   */
  margin: obj({ highlight: id("e"), note: str }),
  size: obj({ idea: id("i"), says: oneOf("tooBig", "tooSmall") }),
} as const;

const BODIES = { ...STRUCTURAL, ...ACTS };
type Bodies = typeof BODIES;
export type Kind = keyof Bodies;
export type StructuralKind = keyof typeof STRUCTURAL;

/** One event of kind `K`: the envelope and the kind's own fields. */
export type EventOf<K extends Kind> = Envelope & { kind: K; v: typeof CURRENT_VERSION } & Infer<Bodies[K]>;
export type Event = { [K in Kind]: EventOf<K> }[Kind];
/** An event before it has an envelope: what a writer says. The core adds the id, clock and device. */
export type Draft = { [K in Kind]: { kind: K } & Infer<Bodies[K]> }[Kind];

/** Whether `x` has the fields its kind declares. */
export const isDraft = (x: { kind: string }): x is Draft => bodyOf(x.kind)?.check(x) ?? false;

export const isStructuralKind = (kind: Kind): kind is StructuralKind => Object.hasOwn(STRUCTURAL, kind);

/** What a batch says once for all of its parts (`unpack` gives each part these again). */
const SHARED = ["dev", "at", "tz"] as const satisfies readonly (keyof Envelope)[];
/** A part of a batch: an event less what its batch says for all of its parts. */
export type Part = { [K in Kind]: Omit<EventOf<K>, (typeof SHARED)[number]> }[Kind];
/** Several events of one change, as one line (`pack`); never inside another. */
export type Batch = Envelope & { kind: "batch"; v: typeof CURRENT_VERSION; events: Part[] };
/** What one line of a log says: an event, or a batch of them. */
export type Line = Event | Batch;

export type Parsed =
  | {
      kind: "event";
      event: Line;
      /** The Space whose log this line was read from, if it was read from one. */ log?: SpaceId;
    }
  | { kind: "unknown"; structural: boolean }
  | { kind: "skip" };

const SKIP: Parsed = { kind: "skip" };
const part = obj({ id: id("e"), kind: str, v: count, h: hlc }, { map: yes });
const batch = obj({ events: arr(part) });

/**
 * The fields kind `kind` declares, if this app knows it. An own property only: a kind named like one every object
 * inherits (`constructor`) is a kind this app does not know.
 */
const BODY_SCHEMAS: ReadonlyMap<string, Schema<unknown>> = new Map(Object.entries(BODIES));
const bodyOf = (kind: string): Schema<unknown> | undefined => BODY_SCHEMAS.get(kind);

/** Whether `raw` is an event of a kind and version this app knows, with its kind's fields. */
const isEvent = (raw: Envelope): raw is Event => raw.v === CURRENT_VERSION && (bodyOf(raw.kind)?.check(raw) ?? false);

/** A batch line whose version is current and whose parts have each passed their kind's check (`parseLine`). */
const isCheckedBatch = (raw: Envelope & { events: unknown[] }): raw is Batch =>
  raw.kind === "batch" && raw.v === CURRENT_VERSION;

export function parseLine(line: string): Parsed {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return SKIP;
  }
  if (!envelope.check(raw)) return SKIP;
  const unknown: Parsed = { kind: "unknown", structural: raw.map === true };
  if (raw.kind === "batch") {
    if (raw.v > CURRENT_VERSION) return unknown;
    if (raw.v !== CURRENT_VERSION || !batch.check(raw)) return SKIP;
    // Whole or not at all: one part this app cannot read is the whole line's fate.
    let known = true;
    for (const p of raw.events) {
      const body = bodyOf(p.kind);
      if (!body || p.v > CURRENT_VERSION) known = false;
      else if (p.v !== CURRENT_VERSION || !body.check(p)) return SKIP;
    }
    return known && isCheckedBatch(raw) ? { kind: "event", event: raw } : unknown;
  }
  if (!bodyOf(raw.kind) || raw.v > CURRENT_VERSION) return unknown;
  return isEvent(raw) ? { kind: "event", event: raw } : SKIP;
}

/**
 * The line one change's `events` are written as (one device's, at one time, their clocks in order): an event alone is
 * itself; several are a batch, stamped as its last part (its id and clock: where the change ends in the order, and what
 * makes a copy of the line one line), structural if any part is.
 */
export function pack(events: readonly Event[]): Line {
  const [first, ...others] = events;
  const last = others.at(-1) ?? first;
  if (first === undefined || last === undefined) throw new Error("pack needs at least one event");
  if (others.length === 0) return first;
  const parts = events.map((e): Part => {
    const part: Part = { ...e };
    for (const field of SHARED) Reflect.deleteProperty(part, field);
    return part;
  });
  return {
    id: last.id,
    kind: "batch",
    v: CURRENT_VERSION,
    h: last.h,
    dev: first.dev,
    at: first.at,
    tz: first.tz,
    ...(events.some((e) => e.map) ? { map: true } : {}),
    events: parts,
  };
}

/**
 * The order of every event, on every device: by `h[0]`, then `h[1]`, then `dev`, then `id`. Nothing else orders events.
 */
export function compareEvents(a: Stamp, b: Stamp): number {
  return (
    a.h[0] - b.h[0] ||
    a.h[1] - b.h[1] ||
    (a.dev < b.dev ? -1 : a.dev > b.dev ? 1 : 0) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/** What the order needs of an event. */
export type Stamp = Pick<Envelope, "h" | "dev" | "id">;

export const compareHlc = (a: Hlc, b: Hlc): number => a[0] - b[0] || a[1] - b[1];

/** An event that is one change of one kind: every kind but `teaching.set`, which is several (`unpack`). */
export type SingleEvent = Exclude<Event, EventOf<"teaching.set">>;

/**
 * The single changes a line makes, in order, each as the event of its own kind that says it. A batch is its parts, each
 * with the batch's device, time and offset: the events as they were made. A `teaching.set` has this event's envelope
 * (one id, one place in the order): its `lesson.set`, then its criteria, the checklist items it removes and adds, and
 * its questions, as the lines of one change said them before it was one line. Any other event is itself.
 */
export function unpack(e: Line): SingleEvent[] {
  if (e.kind === "batch") return e.events.flatMap((p) => unpack({ ...p, dev: e.dev, at: e.at, tz: e.tz }));
  if (e.kind !== "teaching.set") return [e];
  const env = { id: e.id, v: e.v, h: e.h, dev: e.dev, at: e.at, tz: e.tz, map: true as const };
  const lesson = e.file;
  return [
    {
      ...env,
      kind: "lesson.set",
      idea: e.idea,
      file: e.file,
      opener: e.opener,
      cards: e.cards,
      by: e.by,
      ...(e.told ? { told: e.told } : {}),
    },
    ...e.mustHaves.map((m) => ({ ...env, kind: "mustHave.create" as const, ...m, lesson })),
    ...e.wrongs.map((w) => ({ ...env, kind: "wrong.create" as const, ...w, lesson })),
    ...e.checklist.removed.map((item) => ({ ...env, kind: "checklist.delete" as const, item })),
    ...e.checklist.added.map((x) => ({ ...env, kind: "checklist.create" as const, ...x, idea: e.idea })),
    ...e.questions.map((q) => ({ ...env, kind: "question.add" as const, question: q.question, by: q.by, lesson })),
  ];
}
