import { describe, expect, it } from "vitest";
import type { ProviderId } from "../port";
import type { WorkSettings } from "./model-work-settings";
import { CALLS_PER_PROVIDER, NEAR, createScheduler, type Work } from "./scheduler";

interface Started {
  readonly provider: ProviderId;
  readonly name: string;
  resolve(text: string): void;
  stopped: boolean;
  ended: boolean;
}

/** A scheduler over calls that run until resolved by hand; `ask` names a call, its provider and its work. */
function harness(initial: WorkSettings = { callsAtOnce: 4, prepareAhead: true }) {
  let settings = initial;
  const scheduler = createScheduler(() => settings);
  const started: Started[] = [];
  const ask = (name: string, provider: ProviderId = "claude", work?: Work) =>
    scheduler.schedule({ provider, ...(work ? { work } : {}) }, () => {
      let resolve!: (text: string) => void;
      let reject!: (error: Error) => void;
      const result = new Promise<string>((yes, no) => {
        resolve = yes;
        reject = no;
      });
      const call: Started = {
        provider,
        name,
        resolve: (text) => {
          call.ended = true;
          resolve(text);
        },
        stopped: false,
        ended: false,
      };
      started.push(call);
      return {
        result,
        stop: () => {
          call.stopped = true;
          reject(new Error("STOPPED: Stopped."));
        },
      };
    });
  const set = (next: WorkSettings) => {
    settings = next;
    scheduler.refresh();
  };
  const running = () => started.filter((c) => !c.stopped && !c.ended).map((c) => c.name);
  const end = (name: string) => started.find((c) => c.name === name && !c.ended)!.resolve(name);
  const stoppedAny = () => started.some((c) => c.stopped);
  return { scheduler, started, ask, set, running, end, stoppedAny };
}

const tick = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const ahead = (distance: number = NEAR.space): Work => ({ demand: () => "ahead", distance: () => distance });
const asked = (distance: number = NEAR.idea): Work => ({ demand: () => "asked", distance: () => distance });

describe("the scheduler", () => {
  it(
    "keeps one slot for what the learner asks for, caps each provider, and applies a change of " +
      "settings at the next turn",
    async () => {
      const h = harness();
      h.ask("a", "claude", ahead());
      h.ask("b", "claude", ahead());
      h.ask("c", "codex", ahead());
      h.ask("d", "codex", ahead());
      await tick();
      // Four at once: work prepared ahead takes three, and leaves the last free.
      expect(h.running()).toEqual(["a", "b", "c"]);
      h.ask("learner", "antigravity");
      await tick();
      expect(h.running()).toEqual(["a", "b", "c", "learner"]);
      h.set({ callsAtOnce: 6, prepareAhead: true });
      await tick();
      expect(h.running()).toEqual(["a", "b", "c", "learner", "d"]);
      expect(CALLS_PER_PROVIDER).toBe(3);
    },
  );

  it(
    "leaves one place on a provider for what the learner asks for: work prepared ahead takes at most " +
      "CALLS_PER_PROVIDER - 1 of it",
    async () => {
      const h = harness({ callsAtOnce: 6, prepareAhead: true });
      for (const name of ["a1", "a2", "a3"]) h.ask(name, "claude", ahead());
      await tick();
      expect(h.running()).toEqual(["a1", "a2"]);
      h.ask("learner", "claude");
      await tick();
      expect(h.running()).toEqual(["a1", "a2", "learner"]);
      expect(h.stoppedAny()).toBe(false);
    },
  );

  it("never stops a running call to make room: what the learner asks for waits for one to end", async () => {
    const h = harness({ callsAtOnce: 2, prepareAhead: true });
    const ahead1 = h.ask("ahead", "claude", ahead());
    const first = h.ask("first");
    await tick();
    expect(h.running()).toEqual(["ahead", "first"]);
    const second = h.ask("second");
    await tick();
    // Both slots are taken: the learner's second call waits, and nothing running is stopped for it.
    expect(h.running()).toEqual(["ahead", "first"]);
    expect(h.stoppedAny()).toBe(false);
    h.end("ahead");
    expect(await ahead1.result).toBe("ahead");
    await tick();
    expect(h.running()).toEqual(["first", "second"]);
    h.end("first");
    h.end("second");
    expect(await Promise.all([first.result, second.result])).toEqual(["first", "second"]);
  });

  it(
    "lowering calls at once stops nothing: work prepared ahead over the new limit runs on, and the " +
      "learner's call starts when a slot is free",
    async () => {
      const h = harness({ callsAtOnce: 4, prepareAhead: true });
      h.ask("a", "claude", ahead());
      h.ask("b", "claude", ahead());
      await tick();
      h.set({ callsAtOnce: 2, prepareAhead: true });
      const learner = h.ask("learner", "codex");
      await tick();
      expect(h.running()).toEqual(["a", "b"]);
      expect(h.stoppedAny()).toBe(false);
      h.end("a");
      await tick();
      expect(h.running()).toEqual(["b", "learner"]);
      h.end("learner");
      expect(await learner.result).toBe("learner");
    },
  );

  it(
    "Prepare ahead off: work prepared ahead does not start and is not listed, what runs finishes, and " +
      "what is asked for runs",
    async () => {
      const h = harness();
      const running = h.ask("running", "claude", ahead());
      await tick();
      h.set({ callsAtOnce: 4, prepareAhead: false });
      const waiting = h.ask("waiting", "claude", ahead());
      const learner = h.ask("learner", "codex", asked(NEAR.elsewhere));
      await tick();
      expect(h.running()).toEqual(["running", "learner"]);
      expect(h.stoppedAny()).toBe(false);
      expect(h.scheduler.waiting()).toEqual([]);
      // The call already running finishes with its reply.
      h.end("running");
      expect(await running.result).toBe("running");
      h.end("learner");
      expect(await learner.result).toBe("learner");
      await tick();
      expect(h.running()).toEqual([]);
      // Turned on again, what waited starts.
      h.set({ callsAtOnce: 4, prepareAhead: true });
      await tick();
      expect(h.running()).toEqual(["waiting"]);
      h.end("waiting");
      expect(await waiting.result).toBe("waiting");
    },
  );

  it(
    "orders the waiting line: asked for first, then the nearest to where the learner is (read at each " +
      "turn), then the oldest",
    async () => {
      const h = harness({ callsAtOnce: 2, prepareAhead: true });
      h.ask("busy1", "claude", asked());
      h.ask("busy2", "codex", asked());
      await tick();
      let where: number = NEAR.elsewhere;
      const moving: Work = { demand: () => "ahead", distance: () => where };
      h.ask("old-elsewhere", "claude", ahead(NEAR.elsewhere));
      h.ask("space", "claude", ahead(NEAR.space));
      h.ask("moving", "claude", moving);
      h.ask("asked-elsewhere", "claude", asked(NEAR.elsewhere));
      h.ask("learner", "claude");
      const names = () => h.scheduler.waiting().map((w) => w.demand);
      expect(names()).toEqual(["asked", "asked", "ahead", "ahead", "ahead"]);
      expect(h.scheduler.waiting().map((w) => w.request.work)).toEqual([
        undefined,
        expect.anything(),
        expect.anything(),
        expect.anything(),
        moving,
      ]);
      // The learner moves to the idea the moving work is for: it comes first among what is prepared ahead, and nothing
      // else changes.
      where = NEAR.idea;
      h.scheduler.refresh();
      expect(h.scheduler.waiting()[2]!.request.work).toBe(moving);
      h.end("busy1");
      h.end("busy2");
      await tick();
      expect(h.running()).toEqual(["learner", "asked-elsewhere"]);
      h.end("learner");
      h.end("asked-elsewhere");
      await tick();
      expect(h.running()).toEqual(["moving"]);
    },
  );

  it(
    "work prepared ahead never takes the last slot, nor the last place on a provider: at two at once " +
      "it runs only alone",
    async () => {
      const h = harness({ callsAtOnce: 2, prepareAhead: true });
      const learner = h.ask("learner");
      h.ask("ahead", "codex", ahead());
      await tick();
      expect(h.running()).toEqual(["learner"]);
      h.end("learner");
      await learner.result;
      await tick();
      // Idle, it runs: one slot is still free for the learner.
      expect(h.running()).toEqual(["ahead"]);
      h.ask("next");
      await tick();
      expect(h.running()).toEqual(["ahead", "next"]);
    },
  );

  it("at four at once, a second call the learner asks for never waits behind work prepared ahead", async () => {
    const h = harness({ callsAtOnce: 4, prepareAhead: true });
    h.ask("first", "claude");
    for (const name of ["a1", "a2", "a3"]) h.ask(name, "codex", ahead());
    await tick();
    expect(h.running()).toEqual(["first", "a1", "a2"]);
    h.ask("second", "claude");
    await tick();
    expect(h.running()).toEqual(["first", "a1", "a2", "second"]);
    expect(h.stoppedAny()).toBe(false);
    // On one provider: prepared-ahead work leaves its last place to the learner's.
    const p = harness({ callsAtOnce: 6, prepareAhead: true });
    p.ask("mine", "claude");
    p.ask("b1", "claude", ahead());
    p.ask("b2", "claude", ahead());
    await tick();
    expect(p.running()).toEqual(["mine", "b1"]);
    p.ask("again", "claude");
    await tick();
    expect(p.running()).toEqual(["mine", "b1", "again"]);
  });

  it(
    "work prepared ahead that the learner asks for becomes theirs: it goes first, takes the learner's " +
      "slot, and a running call goes on as it is",
    async () => {
      const h = harness({ callsAtOnce: 2, prepareAhead: true });
      let mine = false;
      const job: Work = { demand: () => (mine ? "asked" : "ahead"), distance: () => NEAR.space };
      const other = h.ask("other", "claude", ahead());
      const waiting = h.ask("job", "claude", job);
      await tick();
      // One slot for work prepared ahead, and it is taken.
      expect(h.running()).toEqual(["other"]);
      mine = true;
      h.scheduler.refresh();
      await tick();
      expect(h.running()).toEqual(["other", "job"]);
      expect(h.stoppedAny()).toBe(false);
      h.end("job");
      h.end("other");
      expect(await Promise.all([waiting.result, other.result])).toEqual(["job", "other"]);
    },
  );

  it("keeps a reserved job's place between its calls: a later call of the same kind waits for it", async () => {
    const h = harness({ callsAtOnce: 2, prepareAhead: true });
    const job = ahead();
    const release = h.scheduler.reserve(job);
    const later = h.ask("later", "claude", ahead());
    await tick();
    // The slot for work prepared ahead is owed to the reserved job, asked for first.
    expect(h.running()).toEqual([]);
    const jobCall = h.ask("job", "claude", job);
    await tick();
    expect(h.running()).toEqual(["job"]);
    h.end("job");
    await jobCall.result;
    await tick();
    // Between the job's calls its place holds; released, the later call starts.
    expect(h.running()).toEqual([]);
    release();
    await tick();
    expect(h.running()).toEqual(["later"]);
    h.end("later");
    expect(await later.result).toBe("later");
  });

  it("a reserved job prepared ahead never holds back what the learner asks for", async () => {
    const h = harness({ callsAtOnce: 2, prepareAhead: true });
    h.scheduler.reserve(ahead());
    h.ask("ahead", "claude", ahead());
    const learner = h.ask("learner");
    await tick();
    expect(h.running()).toEqual(["learner"]);
    h.end("learner");
    expect(await learner.result).toBe("learner");
  });

  it(
    "a call stopped while it waits ends STOPPED and never starts; one stopped while it runs ends " + "STOPPED too",
    async () => {
      const h = harness({ callsAtOnce: 2, prepareAhead: true });
      const first = h.ask("first", "claude", ahead());
      const waiting = h.ask("waiting", "claude", ahead());
      await tick();
      waiting.stop();
      waiting.stop();
      await expect(waiting.result).rejects.toMatchObject({ code: "STOPPED" });
      first.stop();
      await expect(first.result).rejects.toMatchObject({ code: "STOPPED" });
      await tick();
      expect(h.started.map((c) => c.name)).toEqual(["first"]);
      expect(h.scheduler.waiting().length).toBe(0);
    },
  );
});
