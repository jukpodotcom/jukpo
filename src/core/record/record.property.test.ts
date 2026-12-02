/**
 * Property tests: random edits on two or three devices, with random partial,
 * late and duplicate delivery between them, then full delivery. What must hold
 * whatever the run (design: state is a pure function of the set of events).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { RecordError } from "./context";
import { Fold } from "./fold";
import { parseLine, type Parsed } from "./events";
import type { AreaId, IdeaId, KeyPointId, SpaceId } from "../ids";
import { openRecord, type LearningRecord } from "./record";
import { replay, type SpaceState } from "./replay";
import { Simulation, type SimDevice } from "../testing/simulator";
import { tid } from "../testing/testkit";
import { fakePort } from "../testing/fake-port";
import { eraseCheck, markerPath, markerText } from "./erase";

/** More runs for a long soak: JUKPO_PROP_RUNS=2000 npx vitest run src/core/record/record.property.test.ts */
const RUNS = Number(process.env["JUKPO_PROP_RUNS"] ?? 600);
/**
 * JUKPO_PROP_SEED=1414392918 JUKPO_PROP_PATH=459 replays one failure fast-check printed: name its property with `-t`,
 * as every property honours it.
 */
const replayOf = () =>
  process.env["JUKPO_PROP_SEED"]
    ? { seed: Number(process.env["JUKPO_PROP_SEED"]), path: process.env["JUKPO_PROP_PATH"] }
    : {};
/**
 * Failures the property found, kept by seed and path: a duplicate of a late
 * event counted twice in "kept aside"; a Space's state compared with a replay
 * of events outside its replay set (the test's error, not the core's); a
 * successor merged into another Space losing the logs of its own lineage.
 */
const REGRESSIONS = [
  { seed: 1414392918, path: "459" },
  { seed: 1104698695, path: "2256" },
  { seed: 954023605, path: "1246" },
  { seed: -604541792, path: "244" },
];
/**
 * The same for erasing: one part of a split erased while the other part showed an idea written to its log (a move made
 * before the split was seen put the idea's area there).
 */
const ERASE_REGRESSIONS = [{ seed: -548114879, path: "47" }];
/**
 * And a move made before a split was seen, then a write to the other part, with both parts archived: the part that
 * stays must come back whole (found with the erase check reading an archived Space by its view, not its content); and
 * the same with the parts archived by a clock that had been two days ahead, where the test's copy failed to unarchive
 * them and compared empty with empty (the test's error: the refusal was right).
 */
const PRESPLIT_REGRESSIONS = [
  { seed: 1355414699, path: "0" },
  { seed: 1509851814, path: "179" },
];
const model = { provider: "openai", model: "m" } as const;
const DAY = 86_400_000;

interface Op {
  dev: number;
  kind: number;
  a: number;
  b: number;
  c: number;
}
// Key points, splits and merges are the interesting cases and need something to act on, so they are asked for more
// often.
const kindArb = fc.oneof(
  { weight: 5, arbitrary: fc.nat(40) },
  { weight: 3, arbitrary: fc.constantFrom(11, 12, 12, 15, 18, 19, 20, 21, 7, 8, 22, 23, 25, 27, 28, 31) },
);
const opArb: fc.Arbitrary<Op> = fc.record({
  dev: fc.nat(2),
  kind: kindArb,
  a: fc.nat(1000),
  b: fc.nat(1000),
  c: fc.nat(1000),
});
// Erasing is interesting where Spaces share history: splits and merges (whose `b` lets them happen), the areas they
// need, and answers in their parts.
const lineageArb: fc.Arbitrary<Op> = fc.record({
  dev: fc.nat(2),
  kind: fc.constantFrom(0, 1, 7, 7, 8, 10, 10, 11, 12, 28, 28),
  a: fc.nat(1000),
  b: fc.nat(250).map((x) => x * 4),
  c: fc.nat(1000),
});
const eraseOpArb = fc.oneof({ weight: 2, arbitrary: opArb }, { weight: 1, arbitrary: lineageArb });

const pick = <T>(list: readonly T[], n: number): T | undefined =>
  list.length === 0 ? undefined : list[n % list.length];

/** Every file's text, for the check that no record file is rewritten. */
const snapshot = (d: SimDevice) => new Map(d.record.paths().map((p) => [p, d.record.text(p)!]));

function checkNoRewrite(before: Map<string, string>, d: SimDevice) {
  for (const [path, text] of before) {
    if (path.includes("/notes/")) continue; // the one mutable kind
    const now = d.record.text(path);
    if (now === null || !now.startsWith(text)) throw new Error(`a record file was rewritten or removed: ${path}`);
  }
}

function checkCalls(d: SimDevice) {
  for (const call of d.record.calls) {
    if (call.op === "append") expect(call.path).toMatch(/\/log\/|^log\//);
    else if (call.op === "erase") throw new Error(`nothing here erases, yet ${call.space} was`);
    else if (call.expect === "absent")
      expect(call.path).toMatch(/lessons\/|overview\/|notes\/|jukpo-record\.json|^\.stignore$/);
    else expect(call.path).toMatch(/\/notes\//);
  }
}

function invariants(state: SpaceState) {
  if (state.status !== "live") return;
  const keyPoints = new Set<string>();
  const ideas = new Set<string>();
  const areas = new Set<string>();
  state.areas.forEach((area, index) => {
    expect(areas.has(area.id)).toBe(false);
    areas.add(area.id);
    if (area.id === "unsorted") {
      expect(index).toBe(state.areas.length - 1);
      expect(area.ideas.length).toBeGreaterThan(0);
    }
    for (const idea of area.ideas) {
      expect(ideas.has(idea.id)).toBe(false); // an idea is in one area
      ideas.add(idea.id);
      for (const kp of idea.keyPoints) {
        expect(keyPoints.has(kp.id)).toBe(false); // a key point is in one idea
        keyPoints.add(kp.id);
        for (const e of kp.evidence) expect(["cold", "practice"]).toContain(e.counts);
      }
      // no builds-on points at an idea that is not shown (a hidden or gone one)
      for (const on of idea.buildsOn) expect(state.areas.some((a) => a.ideas.some((i) => i.id === on))).toBe(true);
    }
  });
}

async function liveSpaces(record: LearningRecord) {
  return (await record.read()).spaces.filter((s) => s.status === "live" && !s.readOnly).map((s) => s.id);
}

/**
 * One operation on one device, aimed at what that device can see now. A read-only refusal is allowed (replay made it
 * so).
 */
async function run(sim: Simulation, op: Op, step: number) {
  const d = sim.devices[op.dev % sim.devices.length]!;
  const record = await d.open();
  const kind = op.kind;
  const others = sim.devices.filter((x) => x !== d);
  const text = `t${step}`;
  try {
    // ---- the network and the clocks
    if (kind === 0) return sim.deliver(pick(others, op.a) ?? d, d, undefined, [0, 0.3, 0.7, 1][op.b % 4]);
    if (kind === 1) return sim.deliver(pick(others, op.a) ?? d, d);
    if (kind === 2) return sim.advance(((op.a + 1) * DAY) / 50);
    if (kind === 3) {
      d.skew = op.a % 40 === 0 ? 365 * DAY : ((op.b % 5) - 2) * DAY;
      return;
    }
    if (kind === 4) {
      // the same file again, under another name: repeated events
      const from = pick(others, op.a) ?? d;
      const path = pick(
        from.record.paths().filter((p) => p.includes("/log/")),
        op.b,
      );
      if (path) {
        const copy = path.replace(/\/([^/]+)\.jsonl$/, `/$1-copy${from.index}.jsonl`);
        const text = from.record.text(path)!;
        if (text.length > (d.record.text(copy)?.length ?? -1)) d.record.put(copy, text);
      }
      return;
    }
    if (kind === 5) {
      await d.restart();
      return;
    }

    const spaces = await liveSpaces(record);
    // ---- Spaces
    if (kind === 6 || spaces.length === 0) {
      if (spaces.length < 3) await record.createSpace({ title: text });
      return;
    }
    const sid = pick(spaces, op.a)!;
    const space = record.space(sid);
    if (kind === 7 && op.b % 4 === 0) {
      const state = await space.state();
      const areas = state.areas.filter((a) => a.id !== "unsorted").map((a) => a.id as AreaId);
      if (areas.length >= 2)
        await record.splitSpace(sid, [
          { title: `${text}a`, areas: areas.slice(0, 1) },
          { title: `${text}b`, areas: areas.slice(1) },
        ]);
      return;
    }
    if (kind === 8 && op.b % 4 === 0) {
      const other = pick(
        spaces.filter((s) => s !== sid),
        op.c,
      );
      if (other) await record.mergeSpaces([sid], other);
      return;
    }
    if (kind === 9 && op.b % 6 === 0) return void (await record.archiveSpace(sid));
    if (kind === 9 && op.b % 6 === 1) return void (await record.unarchiveSpace(sid));

    const state = await space.state();
    const areas = state.areas.filter((a) => a.id !== "unsorted").map((a) => a.id as AreaId);
    const ideas = state.areas.flatMap((a) => a.ideas);
    const keyPoints = ideas.flatMap((i) => i.keyPoints);
    const area = pick(areas, op.b);
    const idea = pick(ideas, op.b);
    const keyPoint = pick(keyPoints, op.c);
    const placement = (list: { id: string }[]) =>
      op.c % 3 === 0 ? "first" : op.c % 3 === 1 ? "last" : { after: pick(list, op.c)?.id ?? "x" };

    switch (kind) {
      case 10:
        await space.outline.addArea({ title: text, at: placement(state.areas) as never });
        break;
      case 11:
        if (area)
          await space.outline.addIdea(area, {
            title: text,
            kind: "concept",
            at: placement(state.areas.find((a) => a.id === area)?.ideas ?? []) as never,
          });
        break;
      case 12:
        if (idea) await space.outline.addKeyPoint(idea.id, text, { at: placement(idea.keyPoints) as never });
        break;
      case 13:
        if (idea) await space.outline.set(idea.id, { title: text });
        break;
      case 14:
        if (idea && area)
          await space.outline.moveIdea(
            idea.id,
            area,
            placement(state.areas.find((a) => a.id === area)?.ideas ?? []) as never,
          );
        break;
      case 15:
        if (keyPoint && idea)
          await space.outline.moveKeyPoint(keyPoint.id, idea.id, placement(idea.keyPoints) as never);
        break;
      case 16:
        if (idea) await space.outline.remove(idea.id);
        break;
      case 17:
        if (area && op.a % 3 === 0) await space.outline.remove(area);
        break;
      case 18:
        if (idea && idea.keyPoints.length > 0)
          await space.outline.reshape.splitIdea(idea.id, [
            { title: `${text}a`, keyPoints: idea.keyPoints.slice(0, 1).map((k) => k.id) },
            { title: `${text}b`, keyPoints: idea.keyPoints.slice(1).map((k) => k.id) },
          ]);
        break;
      case 19:
        if (ideas.length >= 2) {
          const into = pick(ideas, op.c)!;
          const from = ideas.find((i) => i.id !== into.id)!;
          await space.outline.reshape.mergeIdeas([from.id], into.id);
        }
        break;
      case 20: {
        const a1 = area && state.areas.find((a) => a.id === area);
        if (a1 && a1.ideas.length > 0)
          await space.outline.reshape.splitArea(a1.id as AreaId, [
            { title: `${text}a`, ideas: a1.ideas.slice(0, 1).map((i) => i.id) },
            { title: `${text}b`, ideas: a1.ideas.slice(1).map((i) => i.id) },
          ]);
        break;
      }
      case 21:
        if (areas.length >= 2)
          await space.outline.reshape.mergeAreas([areas[op.b % areas.length]!], areas[op.c % areas.length]!);
        break;
      case 22:
        if (keyPoint) await space.outline.addMustHave(keyPoint.id, text);
        break;
      case 23:
        if (keyPoint) await space.outline.addWrong(keyPoint.id, { text, why: "because" });
        break;
      case 24:
        if (idea) {
          const item = await space.outline.addChecklistItem(idea.id, text);
          if (op.a % 2) await space.outline.set(item, { ticked: true });
        }
        break;
      case 25:
        if (idea && ideas.length > 1) {
          const on = pick(ideas, op.c)!.id;
          if (op.a % 4 !== 0) await space.outline.buildOn(idea.id, on);
          else await space.outline.stopBuildingOn(idea.id, on);
        }
        break;
      case 26:
        await space.outline.set(space.id, { title: text });
        break;
      case 27:
        if (keyPoint) await space.outline.remove(keyPoint.id);
        break;
      case 28:
        if (keyPoint && idea)
          await space.evidence.recordAttempt({
            idea: idea.id,
            keyPoints: [keyPoint.id],
            question: tid("q", op.a),
            prompt: text,
            form: "typed",
            answer: { text },
            counts: op.b % 2 ? "cold" : "practice",
            via: "sitting",
            grades: [],
          });
        break;
      case 29:
        if (idea)
          await space.teaching.setLesson(idea.id, {
            opener: { kind: "hook", text },
            cards: keyPoint ? [{ text, keyPoints: [keyPoint.id] }] : [],
            by: model,
          });
        break;
      case 30:
        if (keyPoint)
          await space.teaching.addQuestion(
            {
              form: "typed",
              type: "recall",
              prompt: text,
              reference: "r",
              keyPoints: [keyPoint.id],
              taughtBy: { sentence: "s" },
            },
            model,
          );
        break;
      case 31:
        if (keyPoint) {
          const attempt = pick(keyPoint.evidence, op.a);
          if (attempt) await space.evidence.report({ what: "error", idea: attempt.idea, attempt: attempt.id });
        }
        break;
      case 32:
        if (idea) await space.outline.set(idea.id, { opened: true, mastered: op.a % 2 === 0, take: text });
        break;
      case 33:
        if (area) await space.outline.set(area, { title: text });
        break;
      case 34:
        if (keyPoint) await space.outline.set(keyPoint.id, { text: text });
        break;
      case 35:
        if (idea) {
          const note = await space.notes.read({ idea: idea.id });
          await space.notes.write({ idea: idea.id }, `${note.text}${text}\n`, note);
        }
        break;
      case 36:
        if (keyPoint) {
          const must = keyPoint.mustHaves[0];
          if (must) await space.outline.set(must.id, { text: text });
          const wrong = keyPoint.wrongs[0];
          if (wrong) await space.outline.remove(wrong.id);
        }
        break;
      case 37:
        if (idea) await space.outline.set(idea.id, { size: op.a % 2 ? "tooBig" : "tooSmall" });
        break;
      default:
        if (area) await space.outline.moveArea(area, placement(state.areas) as never);
    }
  } catch (e) {
    if (!(e instanceof RecordError && e.code === "read-only")) throw e;
  }
}

const same = (a: unknown, b: unknown): boolean => {
  try {
    expect(a).toEqual(b);
    return true;
  } catch {
    return false;
  }
};

/**
 * What each Space holds that the learner could see again: read from a copy of `files`, with every archived Space
 * unarchived there. An archived Space from a newer Jukpo cannot be unarchived: it is left out of `states` and named in
 * `unread`, never compared empty against empty. Any other unarchive must succeed and take: `now` must be past every
 * clock in the files (`pastEveryClock`).
 */
async function held(
  files: ReadonlyMap<string, string>,
  now: number,
): Promise<{ states: Map<SpaceId, SpaceState>; unread: SpaceId[] }> {
  const record = await openRecord(fakePort(Object.fromEntries(files), { now }));
  const unread: SpaceId[] = [];
  for (const e of (await record.read()).spaces) {
    if (e.status !== "archived") continue;
    if (e.readOnly) unread.push(e.id);
    else await record.unarchiveSpace(e.id);
  }
  for (const e of (await record.read()).spaces)
    if (!unread.includes(e.id)) expect(e.status, `${e.id} unarchived`).not.toBe("archived");
  const states = new Map<SpaceId, SpaceState>();
  for (const e of (await record.read()).spaces)
    if (!unread.includes(e.id)) states.set(e.id, await record.space(e.id).state());
  return { states, unread };
}

/**
 * A time after every event's clock in `files`. A copy opened at a device's own time can lose its unarchive: an archive
 * stamped by a clock more than a day ahead is not caught up with (by design), so it stays the last word and the Space
 * stays archived.
 */
function pastEveryClock(files: ReadonlyMap<string, string>, now: number): number {
  let t = now;
  for (const [path, text] of files) {
    if (!path.includes("/log/")) continue;
    for (const line of text.split("\n")) {
      const parsed = parseLine(line);
      if (parsed.kind === "event") t = Math.max(t, parsed.event.h[0] + 1);
    }
  }
  return t;
}

/**
 * A copy of `files` with `target` erased without asking whether a Space that stays reads it, and with it every retired
 * Space whose own logs say every Space it went into is gone: what erasing would take, so a refusal can be judged by its
 * effect.
 */
function erasedRegardless(
  files: ReadonlyMap<string, string>,
  target: SpaceId,
  list: readonly { id: SpaceId; status: string }[],
): Map<string, string> {
  const out = new Map(files);
  const erase = (id: SpaceId) => {
    for (const p of [...out.keys()]) if (p.startsWith(`spaces/${id}/`)) out.delete(p);
    out.set(markerPath(id), markerText(id));
  };
  erase(target);
  const retired = list.filter((e) => e.status === "retired").map((e) => e.id);
  for (let more = true; more;) {
    more = false;
    for (const id of retired) {
      if (out.has(markerPath(id))) continue;
      const check = eraseCheck(
        id,
        [...out].filter(([p]) => p.startsWith(`spaces/${id}/log/`)).map(([, text]) => text),
      );
      if (check.gone && !check.newer && check.successors.every((s) => out.get(markerPath(s)) === markerText(s))) {
        erase(id);
        more = true;
      }
    }
  }
  return out;
}

/**
 * The Spaces' states and list, as one value to compare between devices (what each device says about its own clock, and
 * "first time", is its own).
 */
async function world(d: SimDevice) {
  const record = await d.open();
  const list = (await record.read()).spaces.map((e) => ({
    ...e,
    clockAhead: undefined,
    keptAside: e.keptAside ? { ...e.keptAside, firstTime: undefined } : null,
  }));
  const states = new Map<SpaceId, SpaceState>();
  for (const e of list) states.set(e.id, await record.space(e.id).state());
  return { list, states };
}

/**
 * The events of a Space's replay set: its own logs and those of every Space it came from, as the design says (and no
 * other Space's).
 */
function replaySetOf(sim: Simulation, space: SpaceId): Parsed[] {
  const bySpace = sim.eventsBySpace();
  const included = new Set<SpaceId>([space]);
  for (;;) {
    const fold = new Fold();
    for (const s of included) for (const p of bySpace.get(s) ?? []) fold.add(p);
    const before = included.size;
    for (const src of fold.lineageOf(space)) included.add(src);
    // A successor has no log of its own until its first write: it is known from its source's split event.
    for (const [owner, events] of bySpace) {
      for (const p of events)
        if (p.kind === "event" && p.event.kind === "space.split" && p.event.into.some((i) => included.has(i.space)))
          included.add(owner);
    }
    if (included.size === before) break;
  }
  // Every copy, each with the log it came from: the fold drops repeats itself.
  return [...included].flatMap((s) => bySpace.get(s) ?? []);
}

const shuffled = <T>(list: T[], seed: number): T[] => {
  const out = [...list];
  let x = seed + 1;
  for (let i = out.length - 1; i > 0; i--) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    const j = x % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};

describe("properties of the record under random edits and delivery", () => {
  const identical = () =>
    fc.asyncProperty(
      fc.array(opArb, { minLength: 8, maxLength: 60 }),
      fc.integer({ min: 2, max: 3 }),
      fc.nat(1000),
      async (ops, devices, seed) => {
        const sim = new Simulation(devices, seed);
        const first = await sim.devices[0]!.open();
        const sid = await first.createSpace({ title: "S" });
        const area = await first.space(sid).outline.addArea({ title: "A" });
        await first.space(sid).outline.addIdea(area, { title: "I", kind: "fact" });
        sim.syncAll();

        for (const [step, op] of ops.entries()) {
          sim.advance(1000);
          const d = sim.devices[op.dev % sim.devices.length]!;
          const before = sim.devices.map(snapshot);
          await run(sim, op, step);
          sim.devices.forEach((x, i) => checkNoRewrite(before[i]!, x));
          if (op.kind <= 1) for (const state of (await world(d)).states.values()) invariants(state);
        }
        sim.syncAll();
        sim.devices.forEach(checkCalls);

        // 1. every device shows the identical world
        const worlds = await Promise.all(sim.devices.map(world));
        for (const w of worlds) expect(w.list).toEqual(worlds[0]!.list);
        for (const w of worlds)
          for (const [id, state] of w.states) {
            expect(state).toEqual(worlds[0]!.states.get(id));
            invariants(state);
          }

        // 2. the pure replay of the events, in any order and with repeats, is the same, and is what the devices show
        for (const [id, state] of worlds[0]!.states) {
          const events = replaySetOf(sim, id);
          const a = replay(events, id);
          expect(replay(shuffled(events, seed), id)).toEqual(a);
          expect(replay(shuffled([...events, ...events.filter((_, i) => i % 3 === 0)], seed + 1), id)).toEqual(a);
          expect(a).toEqual(state);
        }

        // 3. each device's own events increase in h
        for (const d of sim.devices) {
          const byDevice = new Map<string, [number, number]>();
          for (const path of d.record.paths().filter((p) => p.includes("/log/") && !/-copy\d\.jsonl$/.test(p))) {
            const dev = /log\/(d_[0-9a-z]{12})\//.exec(path)![1]!;
            const file = d.record.text(path)!;
            for (const line of file.split("\n")) {
              const p = parseLine(line);
              if (p.kind !== "event") continue;
              const last = byDevice.get(`${path}`);
              if (last)
                expect(p.event.h[0] > last[0] || (p.event.h[0] === last[0] && p.event.h[1] > last[1])).toBe(true);
              byDevice.set(`${path}`, p.event.h);
              expect(p.event.dev).toBe(dev);
            }
          }
        }

        // 4. nothing shown is uneditable: an edit of any entity shown takes effect
        // (once real time has passed any far-future clock, which wins until then, by design)
        sim.advance(3 * 365 * DAY);
        const record = await sim.devices[0]!.open();
        for (const [id, state] of worlds[0]!.states) {
          if (state.status !== "live" || state.readOnly) continue;
          const space = record.space(id);
          for (const area of state.areas) {
            if (area.id !== "unsorted") await space.outline.set(area.id, { title: "edited" });
            for (const idea of area.ideas) {
              await space.outline.set(idea.id, { title: "edited" });
              for (const kp of idea.keyPoints) await space.outline.set(kp.id, { text: "edited" });
            }
          }
          const after = await space.state();
          const shown = state.areas.flatMap((a) => a.ideas.map((i) => i.id)) as IdeaId[];
          expect(
            after.areas
              .flatMap((a) => a.ideas)
              .filter((i) => shown.includes(i.id))
              .every((i) => i.title === "edited"),
          ).toBe(true);
          expect(
            after.areas
              .flatMap((a) => a.ideas)
              .flatMap((i) => i.keyPoints)
              .map((k: { id: KeyPointId; text: string }) => k.text)
              .every((t) => t === "edited"),
          ).toBe(true);
        }
      },
    );

  it(
    "every device shows the identical state after full delivery; replay is order- and " +
      "duplicate-independent; no record file is rewritten",
    async () => {
      await fc.assert(identical(), { numRuns: RUNS, endOnFailure: true, ...replayOf() });
    },
    120_000,
  );

  it.each(REGRESSIONS)("the failures it found stay fixed: %o", async (replay) => {
    await fc.assert(identical(), { endOnFailure: true, ...replay });
  });

  it("a partial delivery at any point shows a valid Space: nothing in two places, nothing missing a home", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { minLength: 8, maxLength: 40 }), fc.nat(1000), async (ops, seed) => {
        const sim = new Simulation(2, seed);
        const first = await sim.devices[0]!.open();
        const sid = await first.createSpace({ title: "S" });
        await first.space(sid).outline.addArea({ title: "A" });
        sim.syncAll();
        for (const [step, op] of ops.entries()) {
          sim.advance(1000);
          await run(sim, op, step);
          // deliver a random prefix of everything to a random device, then look
          const d = sim.devices[op.a % 2]!;
          for (const p of sim.devices[(op.a + 1) % 2]!.record.paths())
            d.receive(sim.devices[(op.a + 1) % 2]!, p, [0.2, 0.5, 0.9][op.c % 3]);
          for (const state of (await world(d)).states.values()) invariants(state);
        }
      }),
      { numRuns: Math.ceil(RUNS * 0.75), endOnFailure: true, ...replayOf() },
    );
  }, 120_000);

  type Candidate = { id: SpaceId; status: string; sharesHistory: boolean };
  /** Any Space that can be archived or is. */
  const anyOne = (candidates: Candidate[], which: number) => candidates[which % Math.max(1, candidates.length)];
  /** Half the time, one that shares history with another, if there is one. */
  const relatedFirst = (candidates: Candidate[], which: number) => {
    const related = candidates.filter((e) => e.sharesHistory);
    return anyOne(which % 2 === 0 && related.length > 0 ? related : candidates, Math.floor(which / 2));
  };
  /**
   * A move made on a device that has not seen a split, then a write to the other part. Device 0 splits a Space whose
   * two areas hold an idea each; device 1, which has not seen that, moves an area or an idea in the old Space (replay
   * puts the result in one part); device 0 then writes into one of the parts. A part's log may now hold what the other
   * part shows: erasing one part must not take it, whatever is archived. Random ops alone almost never build this, so
   * it is made on purpose and varied.
   */
  const presplitArb = fc.record({
    edit: fc.nat(2),
    into: fc.nat(1),
    write: fc.nat(2),
    moveFirst: fc.boolean(),
    erase: fc.nat(1),
  });
  async function presplit(
    sim: Simulation,
    sid: SpaceId,
    plan: { edit: number; into: number; write: number; moveFirst: boolean; erase: number },
  ) {
    const [a, b] = sim.devices as [SimDevice, SimDevice];
    const ra = await a.open();
    const old = ra.space(sid);
    const one = await old.outline.addArea({ title: "One" });
    const two = await old.outline.addArea({ title: "Two" });
    const ideaOne = await old.outline.addIdea(one, { title: "in one", kind: "fact" });
    const ideaTwo = await old.outline.addIdea(two, { title: "in two", kind: "fact" });
    sim.syncAll();
    const rb = await b.open();
    await rb.space(sid).state();
    sim.advance(1000);
    const [p, q] = (await ra.splitSpace(sid, [
      { title: "P", areas: [one] },
      { title: "Q", areas: [two] },
    ])) as [SpaceId, SpaceId];
    // b has not seen the split: it edits the old Space.
    sim.advance(1000);
    const old1 = rb.space(sid);
    const at = plan.moveFirst ? "first" : "last";
    if (plan.edit === 0) await old1.outline.moveArea(two, at);
    else if (plan.edit === 1) await old1.outline.moveIdea(ideaTwo, one, at);
    else await old1.outline.moveIdea(ideaOne, two, at);
    // a writes to a part, into the area or idea it was given there.
    sim.advance(1000);
    const part = plan.into === 0 ? p : q;
    const area = plan.into === 0 ? one : two;
    const idea = plan.into === 0 ? ideaOne : ideaTwo;
    if (plan.write === 0) await ra.space(part).outline.addIdea(area, { title: "written after", kind: "fact" });
    else if (plan.write === 1) await ra.space(part).outline.addKeyPoint(idea, "written after");
    else await ra.space(part).outline.moveIdea(idea, area, "first");
    sim.advance(1000);
    return [p, q] as const;
  }

  // The regressions replay the generator and choice they were found with; new runs lean toward shared history and the
  // move before a split.
  const erasing = (opsArb = eraseOpArb, choose = relatedFirst, withPresplit = true) =>
    fc.asyncProperty(
      fc.array(opsArb, { minLength: 8, maxLength: 50 }),
      fc.nat(1000),
      fc.nat(1000),
      withPresplit ? fc.option(presplitArb) : fc.constant(null),
      async (ops, seed, which, plan) => {
        const sim = new Simulation(2, seed);
        const first = await sim.devices[0]!.open();
        const sid = await first.createSpace({ title: "S" });
        await first.space(sid).outline.addArea({ title: "A" });
        sim.syncAll();
        const parts = plan ? await presplit(sim, sid, plan) : null;
        for (const [step, op] of ops.entries()) {
          sim.advance(1000);
          await run(sim, op, step);
        }
        sim.syncAll();
        const d = sim.devices[which % 2]!;
        const record = await d.restart();
        const candidates = (await record.read()).spaces.filter((e) => e.status === "live" || e.status === "archived");
        // With the split made on purpose, both parts are archived and one is erased: the other must come back whole.
        if (parts) for (const id of parts) await record.archiveSpace(id).catch(() => undefined);
        const target = parts ? candidates.find((e) => e.id === parts[plan!.erase]) : choose(candidates, which);
        if (!target) return;
        if (target.status === "live") await record.archiveSpace(target.id).catch(() => undefined);
        const before = await world(d);
        const files = snapshot(d);
        // One time for every copy below, so time-bound state (what is due) cannot differ between them.
        const now = pastEveryClock(files, d.port.time.now);
        let erased: SpaceId[] = [];
        let refusal: RecordError | null = null;
        try {
          erased = await record.eraseSpace(target.id);
        } catch (e) {
          if (!(e instanceof RecordError)) throw e;
          refusal = e;
        }
        const after = await world(d);
        // Nothing outside the erased folders and their markers changed.
        const inside = (p: string) => erased.some((id) => p.startsWith(`spaces/${id}/`) || p === `erased/${id}.json`);
        for (const [path, text] of files) if (!inside(path)) expect(d.record.text(path), path).toBe(text);
        for (const path of d.record.paths()) if (!files.has(path)) expect(inside(path), path).toBe(true);
        // Every Space not erased reads the same as before, and holds the same: an archived one, unarchived, is as it
        // was.
        for (const [id, state] of before.states)
          if (!erased.includes(id)) expect(after.states.get(id), id).toEqual(state);
        for (const id of erased) expect(after.states.has(id)).toBe(false);
        // What follows reads Spaces through replay, as the erase check does: it checks erase against replay's meaning
        // of a Space, not that meaning itself (a lineage-wide last activity would pass here). That meaning, for a
        // split's parts, is pinned by the unit tests in erase.test.ts. Every device is fully synced here, so no Space
        // of a lineage is waiting for its create.
        const was = await held(files, now);
        if (refusal === null) {
          const is = await held(snapshot(d), now);
          expect(is.unread).toEqual(was.unread.filter((id) => !erased.includes(id)));
          for (const [id, state] of is.states) expect(state, id).toEqual(was.states.get(id));
          return;
        }
        // A refusal is right only for a Space that cannot be erased now, or when erasing would change a Space that
        // stays.
        expect(refusal.code).toBe("read-only");
        const entry = before.list.find((e) => e.id === target.id)!;
        if ((entry.status !== "archived" && entry.status !== "deleted") || entry.readOnly || entry.stillRead) return;
        const would = await held(erasedRegardless(files, target.id, before.list), now);
        const changed = [...would.states].some(([id, state]) => !same(state, was.states.get(id)));
        // A Space that could not be read whole cannot clear a refusal: only one with nothing unread must have changed.
        if (would.unread.length === 0)
          expect(
            changed,
            `${target.id} was refused (${refusal.message}), yet erasing it changes no Space that stays`,
          ).toBe(true);
      },
    );

  it(
    "erasing after random edits on several devices changes nothing but the erased " +
      "Spaces' folders and markers, and no other Space's state",
    async () => {
      await fc.assert(erasing(), { numRuns: Math.ceil(RUNS / 3), endOnFailure: true, ...replayOf() });
    },
    120_000,
  );

  it.each(PRESPLIT_REGRESSIONS)(
    "the erasing failure after a move before a split was seen stays fixed: %o",
    async (replay) => {
      await fc.assert(erasing(), { endOnFailure: true, ...replay });
    },
  );

  it.each(ERASE_REGRESSIONS)("the erasing failures it found stay fixed: %o", async (replay) => {
    await fc.assert(erasing(opArb, anyOne, false), { endOnFailure: true, ...replay });
  });
});
