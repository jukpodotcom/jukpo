import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { openRecord } from "../record/record";
import { ideasFrom, nextNewIdeas } from "./index";
import { DEFAULT_RULES } from "./rules";

/** A Space with one area ("Light"); `idea` adds an idea of three key points to it, building on `on` if given. */
async function world() {
  const port = fakePort({}, { now: 1_000_000_000_000 });
  const record = await openRecord(port);
  const sid = await record.createSpace({ title: "Photosynthesis", kind: "knowledge", areas: [{ title: "Light" }] });
  const space = record.space(sid);
  const area = (await space.state()).areas[0]!.id as never;
  const idea = async (title: string, on?: string, into: never = area) => {
    const id = await space.outline.addIdea(into, { title, kind: "concept", afterThis: `Do ${title}.` });
    for (const n of [1, 2, 3]) await space.outline.addKeyPoint(id, `${title} key point ${n}`);
    if (on) await space.outline.setBuildsOn(id, (await space.state()).areas[0]!.ideas.find((i) => i.title === on)!.id);
    return id;
  };
  return { port, space, area, idea };
}

describe("the order ideas are met in", () => {
  it(
    "from an area: its ideas and on; from an idea: the ones after it, on into the next area; " +
      "from the Space: its next New idea; never one already opened",
    async () => {
      const w = await world();
      const second = await w.space.outline.addArea({ title: "Dark" });
      const a = [await w.idea("A1"), await w.idea("A2"), await w.idea("A3")];
      const b = [
        await w.idea("B1", undefined, second as never),
        await w.idea("B2", undefined, second as never),
        await w.idea("B3", undefined, second as never),
      ];
      const titled = async (ids: string[]) => {
        const ideas = (await w.space.state()).areas.flatMap((x) => x.ideas);
        return ids.map((id) => ideas.find((i) => i.id === id)!.title);
      };
      const from = async (place: Parameters<typeof ideasFrom>[1]) =>
        titled(ideasFrom(await w.space.state(), place, DEFAULT_RULES, w.port.clock.now()));
      expect(await from({ area: second as never })).toEqual(["B1", "B2", "B3"]);
      expect(await from({ idea: a[1] as never })).toEqual(["A3", "B1", "B2", "B3"]);
      expect(await from(null)).toEqual(["A1", "A2", "A3", "B1", "B2", "B3"]);
      await w.space.outline.set(a[2] as never, { opened: true });
      expect(await from({ idea: a[1] as never })).toEqual(["B1", "B2", "B3"]);
      expect(await from({ idea: b[2] as never })).toEqual([]);
    },
  );

  it("picks the first New idea whose builds-on ideas are opened, then the next New ones", async () => {
    const w = await world();
    const a = await w.idea("A");
    const b = await w.idea("B", "A");
    const c = await w.idea("C");
    const state = await w.space.state();
    expect(nextNewIdeas(state, 2, DEFAULT_RULES, w.port.time.now)).toEqual([a, b]);
    await w.space.outline.set(a, { opened: true });
    expect(nextNewIdeas(await w.space.state(), 2, DEFAULT_RULES, w.port.time.now)).toEqual([b, c]);
  });
});
