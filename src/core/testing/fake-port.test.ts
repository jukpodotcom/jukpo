import { describe, expect, it } from "vitest";
import { fakePort } from "./fake-port";

describe("the fake record's files, as a disk's are", () => {
  it("sizes a file in UTF-8 bytes, not characters", async () => {
    const port = fakePort({ "a.md": "é€😀" });
    expect((await port.record.stat("a.md"))?.size).toBe(9);
    expect((await port.record.list(""))[0]?.size).toBe(9);
  });

  it("keeps a file's modified time until the file is written, and takes the clock's time when it is", async () => {
    const port = fakePort({ "a.md": "one" }, { now: 1000 });
    port.time.now = 5000;
    port.record.put("b.md", "other");
    expect((await port.record.stat("a.md"))?.modified).toBe(1000);
    expect((await port.record.stat("b.md"))?.modified).toBe(5000);
    expect((await port.record.list("")).map((e) => e.modified)).toEqual([1000, 5000]);
  });

  it("gives two writes in the same millisecond the same time, as a coarse disk does", async () => {
    const port = fakePort({}, { now: 7 });
    await port.record.appendText("a.log", "x\n");
    const first = (await port.record.stat("a.log"))?.modified;
    await port.record.appendText("a.log", "y\n");
    expect((await port.record.stat("a.log"))?.modified).toBe(first);
  });
});
