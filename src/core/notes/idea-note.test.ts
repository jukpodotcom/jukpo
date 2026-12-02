import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { startNoteFrom } from "./idea-note";
import { openRecord } from "../record/record";

async function world() {
  const record = await openRecord(fakePort());
  const spaceId = await record.createSpace({ title: "S" });
  const space = record.space(spaceId);
  const idea = await space.outline.addIdea(await space.outline.addArea({ title: "A" }), {
    title: "Ring",
    kind: "concept",
  });
  return { space, idea };
}

describe("an idea's note starts from the explanation", () => {
  it("writes the title and the learner's words when there is no note, and says so", async () => {
    const { space, idea } = await world();
    expect(await startNoteFrom(space, idea, "Ring", "  Only nearby keys move.  ")).toBe(true);
    expect((await space.notes.read({ idea })).text).toBe("# Ring\n\nOnly nearby keys move.\n");
  });

  it("never touches a note that is there, and an empty explanation starts nothing", async () => {
    const { space, idea } = await world();
    expect(await startNoteFrom(space, idea, "Ring", "   ")).toBe(false);
    expect((await space.notes.read({ idea })).text).toBe("");
    await startNoteFrom(space, idea, "Ring", "First.");
    expect(await startNoteFrom(space, idea, "Ring", "Second.")).toBe(false);
    expect((await space.notes.read({ idea })).text).toBe("# Ring\n\nFirst.\n");
  });

  it("a note that has only its title is no note: the words go under that title, not under a second one", async () => {
    const { space, idea } = await world();
    // "Add a note" made the file with its title; the learner then changed the title.
    await space.notes.start({ idea });
    await space.notes.write({ idea }, "# My ring\n\n", await space.notes.read({ idea }));
    expect(await startNoteFrom(space, idea, "Ring", "Only neighbours move.")).toBe(true);
    expect((await space.notes.read({ idea })).text).toBe("# My ring\n\nOnly neighbours move.\n");
  });
});
