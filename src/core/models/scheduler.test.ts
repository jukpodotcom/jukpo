import { describe, expect, it } from "vitest";
import type { ProviderId } from "../port";
import type { WorkSettings } from "./model-work-settings";
import { CALLS_PER_PROVIDER, createScheduler, type Work } from "./scheduler";

interface Started {
  readonly provider: ProviderId;
  readonly name: string;
  resolve(text: string): void;
  stopped: boolean;
  ended: boolean;
}

/** A scheduler over calls that run until resolved by hand; `ask` names a call, its provider and its work. */
function harness(initial: WorkSettings = { callsAtOnce: 4, background: true }) {
  let settings = initial;
  const scheduler = createScheduler(() => settings);
  const started: Started[] = [];
  const paused: string[] = [];
  const restarted: string[] = [];
  const ask = (name: string, provider: ProviderId = "claude", work?: Work) =>
    scheduler.schedule(
      { provider, ...(work ? { work } : {}), onRestart: () => void restarted.push(name) },
      () => {
        let resolve!: (text: string) => void;
        let reject!: (error: Error) => void;
        const result = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
        const call: Started = { provider, name, resolve: (text) => { call.ended = true; resolve(text); }, stopped: false, ended: false };
        started.push(call);
        return { result, stop: () => { call.stopped = true; reject(new Error("STOPPED: Stopped.")); } };
      },
      () => void paused.push(name),
    );
  const set = (next: WorkSettings) => {
    settings = next;
    scheduler.refresh();
  };
  const running = () => started.filter((c) => !c.stopped && !c.ended).map((c) => c.name);
  return { scheduler, started, paused, restarted, ask, set, running };
}

const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const rank = (n: number): Work => ({ rank: () => n });

describe("the scheduler", () => {
  it("reserves a foreground slot, caps providers, and applies changes live", async () => {
    const h = harness();
    const background = rank(2);
    const a = h.ask("a", "claude", background);
    const b = h.ask("b", "claude", background);
    const c = h.ask("c", "claude", background);
    const d = h.ask("d", "codex", background);
    await tick();
    expect(h.started).toHaveLength(3);
    const foreground = h.ask("foreground", "codex");
    await tick();
    expect(h.started).toHaveLength(4);
    h.set({ callsAtOnce: 6, background: true });
    await tick();
    expect(h.started).toHaveLength(5);
    expect(CALLS_PER_PROVIDER).toBe(3);
    const extra = h.ask("extra", "claude", background);
    await tick();
    expect(h.started).toHaveLength(5);
    h.started[0]!.resolve("ok");
    await tick();
    expect(h.started).toHaveLength(6);
    for (const call of h.started) call.resolve("ok");
    await Promise.all([a.result, b.result, c.result, d.result, foreground.result, extra.result]);
  });

  it("preempts a background call when the foreground needs the same saturated provider", async () => {
    const h = harness();
    const work = rank(2);
    const background = [h.ask("b1", "claude", work), h.ask("b2", "claude", work), h.ask("b3", "claude", work)];
    await tick();
    const foreground = h.ask("foreground", "claude");
    await tick();
    expect(h.started.filter((call) => call.stopped)).toHaveLength(1);
    expect(h.started).toHaveLength(4);
    h.started[3]!.resolve("foreground");
    expect(await foreground.result).toBe("foreground");
    await tick();
    expect(h.started).toHaveLength(5);
    for (const call of h.started) call.resolve("ok");
    await Promise.all(background.map((call) => call.result));
    expect(h.paused).toHaveLength(1);
    expect(h.restarted).toEqual(h.paused);
  });

  it("pauses automatic calls without failing and promotes a prepared call without stopping it", async () => {
    const h = harness();
    let level = 2;
    const promoted = h.ask("promoted", "claude", { rank: () => level });
    const automatic = h.ask("automatic", "claude", rank(2));
    await tick();
    level = 0;
    h.scheduler.refresh();
    h.set({ callsAtOnce: 4, background: false });
    await tick();
    expect(h.started[0]!.stopped).toBe(false);
    expect(h.started[1]!.stopped).toBe(true);
    expect(h.paused).toEqual(["automatic"]);
    // Paused automatic work waits, but is not counted while background work is off.
    expect(h.scheduler.waiting().length).toBe(0);
    h.started[0]!.resolve("foreground");
    expect(await promoted.result).toBe("foreground");
    h.set({ callsAtOnce: 4, background: true });
    await tick();
    expect(h.started).toHaveLength(3);
    expect(h.restarted).toEqual(["automatic"]);
    h.started[2]!.resolve("background");
    expect(await automatic.result).toBe("background");
  });

  it("another Space's work gives its slot to the Space on screen's, and waits while the Space on screen has work", async () => {
    const h = harness({ callsAtOnce: 2, background: true });
    const other = h.ask("other", "claude", rank(4));
    await tick();
    expect(h.running()).toEqual(["other"]);
    const onScreen = h.ask("onScreen", "codex", rank(2));
    await tick();
    // The one background slot was another Space's: it is paused for the Space on screen's work.
    expect(h.paused).toEqual(["other"]);
    expect(h.running()).toEqual(["onScreen"]);
    expect(h.scheduler.waiting().length).toBe(1);
    // A slot is free once the learner's is counted, yet it waits while the Space on screen has work.
    h.set({ callsAtOnce: 4, background: true });
    await tick();
    expect(h.running()).toEqual(["onScreen"]);
    // It is listed as waiting, and why: the Space on screen goes first.
    expect(h.scheduler.waiting()).toEqual([{ request: expect.objectContaining({ provider: "claude" }), behindSpaceOnScreen: true }]);
    h.started[1]!.resolve("done");
    await onScreen.result;
    await tick();
    expect(h.running()).toEqual(["other"]);
    h.started[2]!.resolve("done");
    expect(await other.result).toBe("done");
  });

  it("keeps a reserved job's place between its calls: a later call of the same rank waits for it", async () => {
    const h = harness({ callsAtOnce: 2, background: true });
    const job = rank(2);
    const release = h.scheduler.reserve(job);
    const later = h.ask("later", "claude", rank(2));
    await tick();
    // The background slot is owed to the reserved job, asked for first.
    expect(h.running()).toEqual([]);
    expect(h.scheduler.waiting().length).toBe(1);
    const jobCall = h.ask("job", "claude", job);
    await tick();
    expect(h.running()).toEqual(["job"]);
    h.started[0]!.resolve("one");
    await jobCall.result;
    await tick();
    // Between the job's calls its place holds; released, the later call starts.
    expect(h.running()).toEqual([]);
    release();
    await tick();
    expect(h.running()).toEqual(["later"]);
    h.started[1]!.resolve("two");
    expect(await later.result).toBe("two");
  });

  it("lists the calls waiting in the order they will get a turn, each by the request it was asked with", async () => {
    const h = harness({ callsAtOnce: 2, background: true });
    const lessonWork = rank(3);
    const busy = h.ask("busy", "claude", rank(1));
    const later = h.ask("later", "claude", lessonWork);
    const sooner = h.ask("sooner", "claude", rank(2));
    await tick();
    expect(h.running()).toEqual(["busy"]);
    const listed = h.scheduler.waiting();
    expect(listed.map((w) => w.request.work?.rank())).toEqual([2, 3]);
    expect(listed[1]!.request.work).toBe(lessonWork);
    expect(listed.every((w) => !w.behindSpaceOnScreen)).toBe(true);
    for (const c of [busy, later, sooner]) c.stop();
    await Promise.all([busy, later, sooner].map((c) => c.result.catch(() => undefined)));
  });

  it("a call stopped while it waits ends STOPPED and never starts; one stopped while it runs ends STOPPED too", async () => {
    const h = harness({ callsAtOnce: 2, background: true });
    const first = h.ask("first", "claude", rank(2));
    const waiting = h.ask("waiting", "claude", rank(2));
    await tick();
    waiting.stop();
    waiting.stop();
    await expect(waiting.result).rejects.toMatchObject({ code: "STOPPED" });
    first.stop();
    await expect(first.result).rejects.toMatchObject({ code: "STOPPED" });
    await tick();
    expect(h.started.map((c) => c.name)).toEqual(["first"]);
    expect(h.scheduler.waiting().length).toBe(0);
  });
  it("lowering calls at once never takes the learner's slot: the learner's call pauses background work of any rank", async () => {
    const h = harness({ callsAtOnce: 4, background: true });
    const first = h.ask("first", "claude", rank(2));
    const second = h.ask("second", "claude", rank(2));
    await tick();
    h.set({ callsAtOnce: 2, background: true });
    const learner = h.ask("learner", "codex");
    await tick();
    expect(h.running()).toContain("learner");
    // Of two of the same rank, the one started last is paused: the least work is lost.
    expect(h.paused).toEqual(["second"]);
    for (const call of h.started) call.resolve("ok");
    await learner.result;
    await tick();
    for (const call of h.started) call.resolve("ok");
    await Promise.all([first.result, second.result]);
  });

  it("pauses the call that frees the provider the learner needs, not one on another provider", async () => {
    const h = harness({ callsAtOnce: 4, background: true });
    const unrelated = h.ask("unrelated", "codex", rank(4));
    const learners = [h.ask("learner1", "claude"), h.ask("learner2", "claude")];
    const candidate = h.ask("candidate", "claude", rank(4));
    await tick();
    const third = h.ask("learner3", "claude");
    await tick();
    expect(h.paused).toEqual(["candidate"]);
    expect(h.running()).toContain("learner3");
    expect(h.running()).toContain("unrelated");
    for (let i = 0; i < 3; i++) {
      for (const call of h.started) call.resolve("ok");
      await tick();
    }
    await Promise.all([unrelated.result, candidate.result, third.result, ...learners.map((l) => l.result)]);
  });
});
