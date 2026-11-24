import { describe, expect, it } from "vitest";
import type { SpaceId } from "../ids";
import { createStrandedWatch, STRANDED_AFTER } from "./stranded";

const A = "s_aaaaaaaaaaaa" as SpaceId;
const B = "s_bbbbbbbbbbbb" as SpaceId;
const waiting = (id: SpaceId) => ({ id, status: "waiting" as const });
const live = (id: SpaceId) => ({ id, status: "live" as const });

describe("a Space whose beginning never arrives", () => {
  it("is told of once, after it has waited long enough, and only while the record holds an erasure", () => {
    const watch = createStrandedWatch();
    expect(watch.check([waiting(A)], true, 0)).toBe(false);
    expect(watch.check([waiting(A)], false, STRANDED_AFTER)).toBe(false);
    expect(watch.check([waiting(A)], true, STRANDED_AFTER - 1)).toBe(false);
    expect(watch.check([waiting(A)], true, STRANDED_AFTER)).toBe(true);
    expect(watch.check([waiting(A)], true, 2 * STRANDED_AFTER)).toBe(false);
  });

  it("starts over when it arrives and then waits again", () => {
    const watch = createStrandedWatch();
    watch.check([waiting(A)], true, 0);
    watch.check([live(A)], true, STRANDED_AFTER - 1);
    expect(watch.check([waiting(A)], true, STRANDED_AFTER)).toBe(false);
    expect(watch.check([waiting(A)], true, 2 * STRANDED_AFTER)).toBe(true);
  });

  it("tells of one Space per check; the next is told at the next", () => {
    const watch = createStrandedWatch();
    watch.check([waiting(A), waiting(B)], true, 0);
    expect(watch.check([waiting(A), waiting(B)], true, STRANDED_AFTER)).toBe(true);
    expect(watch.check([waiting(A), waiting(B)], true, STRANDED_AFTER)).toBe(true);
    expect(watch.check([waiting(A), waiting(B)], true, STRANDED_AFTER)).toBe(false);
  });
});
