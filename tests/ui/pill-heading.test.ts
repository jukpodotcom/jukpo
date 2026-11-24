import { describe, expect, it } from "vitest";
import { workHeading } from "../../src/ui/app/words";

describe("the activity list's heading", () => {
  it("says what runs and what waits apart, never added up", () => {
    expect(workHeading(1, 4)).toBe("1 running · 4 waiting");
    expect(workHeading(2, 0)).toBe("2 running");
    expect(workHeading(0, 3)).toBe("3 waiting");
  });
  it("says so when nothing runs or waits", () => {
    expect(workHeading(0, 0)).toBe("Nothing running now");
  });
});
