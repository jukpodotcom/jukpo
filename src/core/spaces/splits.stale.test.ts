/**
 * A proposal is only applied to what the learner was shown: if another device changed the idea, area or Space
 * meanwhile, nothing is written and the learner is told. Two devices share one record.
 */
import { describe, expect, it } from "vitest";
import { createDrafting } from "../drafting";
import { fakePort, FakeRecordFiles } from "../testing/fake-port";
import { createModels } from "../models/models";
import { TASKS } from "../tasks";
import { openRecord } from "../record/record";
import { createSplits } from "./splits";
import type { Offer } from "./splits";
import type { KeyPointId } from "../ids";

const DAY = 86_400_000;
const STALE = "This changed on another device. Ask again?";

async function two(reply: string) {
  const files = new FakeRecordFiles(() => 0);
  const a = fakePort({}, { record: files, now: 1000 * DAY, seed: 1, machine: "m1" });
  const b = fakePort({}, { record: files, now: 1000 * DAY, seed: 2, machine: "m2" });
  await a.models.setTier("standard", { provider: "claude", model: "sonnet" });
  a.models.script = () => [reply];
  const ra = await openRecord(a);
  const rb = await openRecord(b);
  const splits = createSplits({
    drafting: createDrafting(createModels(a.models, TASKS).asking),
    record: () => ra,
    device: a.device,
    now: () => a.time.now,
    utcOffset: () => 0,
    changed: async () => undefined,
  });
  const sid = await ra.createSpace({ title: "S" });
  const sa = ra.space(sid);
  const [area] = (await sa.outline.batch.addAreas([{ title: "A" }]))!;
  const idea = await sa.outline.addIdea(area!, { title: "Big", kind: "concept" });
  const kps: KeyPointId[] = [];
  for (let i = 0; i < 5; i++) kps.push(await sa.outline.addKeyPoint(idea, `P${i}`));
  const other = await sa.outline.addIdea(area!, { title: "Other", kind: "fact" });
  await sa.outline.addKeyPoint(other, "o");
  const sb = rb.space(sid);
  /** Device B acts after A has proposed. */
  const later = async (act: () => Promise<void>) => {
    a.time.now += 1000;
    b.time.now = a.time.now;
    await act();
    a.time.now += 1000;
  };
  const shape = async () =>
    JSON.stringify(
      (await sa.state()).areas.map((x) => [x.title, x.ideas.map((i) => [i.title, i.keyPoints.map((k) => k.text)])]),
    );
  return { splits, sid, sa, sb, idea, kps, other, area: area!, later, shape, ra };
}

const plan = JSON.stringify({
  ideas: [
    { title: "L", points: ["P1", "P2"] },
    { title: "R", points: ["P3", "P4", "P5"] },
  ],
});
const refused = async (x: Awaited<ReturnType<typeof two>>, before: string) => {
  await x.splits.accept();
  const p = x.splits.state().proposal;
  expect(p?.phase).toBe("failed");
  expect(p?.error?.message).toBe(STALE);
  expect(x.splits.state().notice).toBeNull();
  expect(await x.shape()).toBe(before);
};
const idea = (x: Awaited<ReturnType<typeof two>>): Offer => ({ kind: "splitIdea", idea: x.idea, why: "points" });

describe("a proposal that went stale is refused, not applied", () => {
  it("the idea was deleted on another device", async () => {
    const x = await two(plan);
    await x.splits.propose(x.sid, idea(x));
    await x.later(() => x.sb.outline.remove(x.idea));
    const before = await x.shape();
    await refused(x, before);
  });
  it("a key point was moved to another idea", async () => {
    const x = await two(plan);
    await x.splits.propose(x.sid, idea(x));
    await x.later(() => x.sb.outline.moveKeyPoint(x.kps[0]!, x.other));
    await refused(x, await x.shape());
  });
  it("a key point was deleted", async () => {
    const x = await two(plan);
    await x.splits.propose(x.sid, idea(x));
    await x.later(() => x.sb.outline.remove(x.kps[0]!));
    await refused(x, await x.shape());
  });
  it("a key point was added (the learner never saw it placed)", async () => {
    const x = await two(plan);
    await x.splits.propose(x.sid, idea(x));
    await x.later(async () => void (await x.sb.outline.addKeyPoint(x.idea, "new")));
    await refused(x, await x.shape());
  });
  it("the idea was merged away", async () => {
    const x = await two(plan);
    await x.splits.propose(x.sid, idea(x));
    await x.later(() => x.sb.outline.reshape.mergeIdeas([x.idea], x.other));
    await refused(x, await x.shape());
  });
  it("a merge whose target was deleted", async () => {
    const x = await two("{}");
    await x.splits.propose(x.sid, { kind: "mergeIdea", idea: x.other, into: x.idea });
    await x.later(() => x.sb.outline.remove(x.idea));
    await refused(x, await x.shape());
  });
  it("a merge whose idea gained a key point", async () => {
    const x = await two("{}");
    await x.splits.propose(x.sid, { kind: "mergeIdea", idea: x.other, into: x.idea });
    await x.later(async () => void (await x.sb.outline.addKeyPoint(x.other, "another")));
    await refused(x, await x.shape());
  });
  it("an area split whose idea was moved to another area", async () => {
    const x = await two(
      JSON.stringify({
        areas: [
          { title: "X", ideas: ["I1", "I2", "I3"] },
          { title: "Y", ideas: ["I4", "I5", "I6"] },
        ],
      }),
    );
    for (let i = 0; i < 4; i++) await x.sa.outline.addIdea(x.area, { title: `M${i}`, kind: "fact" });
    const [z] = (await x.sa.outline.batch.addAreas([{ title: "Z" }]))!;
    await x.splits.propose(x.sid, { kind: "splitArea", area: x.area });
    expect(x.splits.state().proposal?.phase).toBe("ready");
    await x.later(() => x.sb.outline.moveIdea(x.idea, z!));
    await refused(x, await x.shape());
  });
  it("a Space split whose area was deleted", async () => {
    const x = await two(
      JSON.stringify({
        spaces: [
          { title: "One", areas: ["A1", "A2"] },
          { title: "Two", areas: ["A3", "A4"] },
        ],
      }),
    );
    const more = (await x.sa.outline.batch.addAreas([{ title: "B" }, { title: "C" }, { title: "D" }]))!;
    await x.splits.propose(x.sid, { kind: "splitSpace", space: x.sid });
    expect(x.splits.state().proposal?.phase).toBe("ready");
    await x.later(() => x.sb.outline.remove(more[0]!));
    await x.splits.accept();
    expect(x.splits.state().proposal?.error?.message).toBe(STALE);
    expect((await x.ra.read()).spaces.filter((e) => e.status === "live")).toHaveLength(1);
  });
  it(
    "an idea split whose learner-named idea was renamed, or its line changed: the first part " +
      "would put the old words back",
    async () => {
      for (const change of [{ title: "Big, renamed" }, { afterThis: "Say it better." }]) {
        const x = await two(plan);
        await x.splits.propose(x.sid, idea(x));
        await x.later(() => x.sb.outline.set(x.idea, change));
        await refused(x, await x.shape());
      }
    },
  );
  it("an area split whose learner-named area was renamed, its ideas untouched", async () => {
    const x = await two(
      JSON.stringify({
        areas: [
          { title: "X", ideas: ["I1", "I2", "I3"] },
          { title: "Y", ideas: ["I4", "I5", "I6"] },
        ],
      }),
    );
    for (let i = 0; i < 4; i++) await x.sa.outline.addIdea(x.area, { title: `M${i}`, kind: "fact" });
    await x.splits.propose(x.sid, { kind: "splitArea", area: x.area });
    expect(x.splits.state().proposal?.phase).toBe("ready");
    await x.later(() => x.sb.outline.set(x.area, { title: "A, renamed" }));
    await refused(x, await x.shape());
  });
  it("an unchanged proposal still applies", async () => {
    const x = await two(plan);
    await x.splits.propose(x.sid, idea(x));
    // another idea: not this one's business
    await x.later(async () => void (await x.sb.outline.addKeyPoint(x.other, "elsewhere")));
    await x.splits.accept();
    expect(x.splits.state().proposal).toBeNull();
  });
});
