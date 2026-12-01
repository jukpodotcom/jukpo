import { describe, expect, it } from "vitest";
import { noteSaver } from "../../src/ui/screens/idea/noteSaver";

describe("a note box's saving", () => {
  it("says saved only once the words in the box were written", async () => {
    const writes: string[] = [];
    const save = async (t: string) => (writes.push(t), true);
    const s = noteSaver("", () => undefined);
    s.type("why");
    expect(s.state()).toBe("pending");
    await s.flush(save);
    expect(s.state()).toBe("saved");
    await s.flush(save);
    expect(writes).toEqual(["why"]);
  });

  it("a failed save never says saved, and the next flush tries again", async () => {
    let up = false;
    const writes: string[] = [];
    const save = async (t: string) => (writes.push(t), up);
    const s = noteSaver("old", () => undefined);
    s.type("new");
    await s.flush(save);
    expect(s.state()).toBe("failed");
    // A throw is a failure too.
    const t = noteSaver("", () => undefined);
    t.type("x");
    await t.flush(() => Promise.reject(new Error("disk")));
    expect(t.state()).toBe("failed");
    up = true;
    await s.flush(save);
    expect(s.state()).toBe("saved");
    expect(writes).toEqual(["new", "new"]);
  });

  it("saves one at a time, in order, so the newest words are the last written", async () => {
    const writes: string[] = [];
    let release: () => void = () => undefined;
    const slow = new Promise<void>((r) => (release = r));
    const save = async (t: string) => (t === "a" ? await slow : undefined, writes.push(t), true);
    const s = noteSaver("", () => undefined);
    s.type("a");
    const first = s.flush(save);
    // The save of "a" is under way (and slow) when more is typed.
    await new Promise((r) => setTimeout(r, 0));
    s.type("ab");
    const second = s.flush(save);
    release();
    await Promise.all([first, second]);
    expect(writes).toEqual(["a", "ab"]);
    expect(s.state()).toBe("saved");
  });
});

describe("a note box typed back to its saved words while a save is under way", () => {
  it("is not saved until that save is done, and then writes the words back", async () => {
    const writes: string[] = [];
    let release: () => void = () => undefined;
    const slow = new Promise<void>((r) => (release = r));
    const save = async (t: string) => (t === "b" ? await slow : undefined, writes.push(t), true);
    const s = noteSaver("a", () => undefined);
    s.type("b");
    const first = s.flush(save);
    await new Promise((r) => setTimeout(r, 0));
    s.type("a");
    // "b" may still land: the box's "a" is not what the note will hold.
    expect(s.state()).toBe("pending");
    release();
    await first;
    expect(s.state()).toBe("pending");
    await s.flush(save);
    expect(writes).toEqual(["b", "a"]);
    expect(s.state()).toBe("saved");
  });
});
