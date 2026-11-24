import { describe, expect, it } from "vitest";
import { createCore } from "../index";
import { fakePort } from "../testing/fake-port";

describe("homeSummary", () => {
  it("says so when the record folder is empty", async () => {
    const s = await createCore(fakePort()).homeSummary();
    expect(s.entries).toEqual([]);
    expect(s.text).toBe("The record folder is empty.");
  });

  it("lists files and folders sorted by name", async () => {
    const core = createCore(fakePort({ "z.md": "", "notes/a.md": "", "a.txt": "" }));
    const s = await core.homeSummary();
    expect(s.text).toBe("3 items: a.txt, notes/, z.md");
  });

  it("uses the singular for one item", async () => {
    const s = await createCore(fakePort({ "a.txt": "" })).homeSummary();
    expect(s.text).toBe("1 item: a.txt");
  });
});
