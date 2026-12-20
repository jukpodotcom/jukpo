import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createVersionScheduler,
  versionIdleMs,
  versionLongestMs,
  type PageRef,
  type SchedulerClock,
} from "./version-scheduler";

const page: PageRef = { accountId: "a1", spaceId: "s1", noteId: "n1" };
const other: PageRef = { accountId: "a1", spaceId: "s1", noteId: "n2" };
const minute = 60 * 1000;

const fakeClock: SchedulerClock = {
  now: () => Date.now(),
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (handle) => clearTimeout(handle),
};

function harness() {
  const saved: PageRef[] = [];
  const save = vi.fn(async (ref: PageRef) => {
    saved.push(ref);
  });
  return { saved, save, scheduler: createVersionScheduler(save, fakeClock) };
}

describe("createVersionScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("saves a Page 2 minutes after its last edit", async () => {
    const { saved, scheduler } = harness();
    scheduler.edited(page);
    await vi.advanceTimersByTimeAsync(versionIdleMs - 1);
    scheduler.edited(page);
    await vi.advanceTimersByTimeAsync(versionIdleMs - 1);
    expect(saved).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(saved).toEqual([page]);
    await vi.advanceTimersByTimeAsync(versionLongestMs);
    expect(saved).toEqual([page]);
  });

  it("saves a Page 10 minutes into continuous editing, then starts counting again", async () => {
    const { saved, scheduler } = harness();
    for (let elapsed = 0; elapsed < versionLongestMs; elapsed += minute) {
      scheduler.edited(page);
      await vi.advanceTimersByTimeAsync(minute);
    }
    expect(saved).toEqual([page]);
    scheduler.edited(page);
    await vi.advanceTimersByTimeAsync(versionIdleMs);
    expect(saved).toEqual([page, page]);
  });

  it("times each Page apart", async () => {
    const { saved, scheduler } = harness();
    scheduler.edited(page);
    await vi.advanceTimersByTimeAsync(minute);
    scheduler.edited(other);
    await vi.advanceTimersByTimeAsync(minute);
    expect(saved).toEqual([page]);
    await vi.advanceTimersByTimeAsync(minute);
    expect(saved).toEqual([page, other]);
  });

  it("saves a closing Page at once, and only if it has unsaved edits", async () => {
    const { saved, scheduler } = harness();
    await scheduler.flushNote(page);
    expect(saved).toEqual([]);
    scheduler.edited(page);
    await scheduler.flushNote(page);
    expect(saved).toEqual([page]);
    await vi.advanceTimersByTimeAsync(versionLongestMs);
    expect(saved).toEqual([page]);
  });

  it("saves every edited Page and waits for saves under way as the App quits", async () => {
    const { saved, save, scheduler } = harness();
    const slow = Promise.withResolvers<void>();
    save.mockImplementationOnce(async (ref: PageRef) => {
      await slow.promise;
      saved.push(ref);
    });
    scheduler.edited(page);
    await vi.advanceTimersByTimeAsync(versionIdleMs);
    scheduler.edited(other);
    const quitting = scheduler.flushAll();
    await vi.advanceTimersByTimeAsync(0);
    expect(saved).toEqual([other]);
    let done = false;
    void quitting.then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    slow.resolve();
    await quitting;
    expect(saved).toEqual([other, page]);
  });

  it("disarms a scheduled save and retries a failed idle save on Page close", async () => {
    const { saved, save, scheduler } = harness();
    expect(scheduler.disarm(page)).toBe(false);
    scheduler.edited(page);
    expect(scheduler.disarm(page)).toBe(true);
    await scheduler.flushNote(page);
    await vi.advanceTimersByTimeAsync(versionLongestMs);
    expect(saved).toEqual([]);

    save.mockRejectedValueOnce(new Error("transient busy"));
    scheduler.edited(page);
    await vi.advanceTimersByTimeAsync(versionIdleMs);
    expect(saved).toEqual([]);
    await scheduler.flushNote(page);
    expect(saved).toEqual([page]);

    // If close starts while a failing idle save is still in flight, flushNote waits and retries it.
    const failing = Promise.withResolvers<void>();
    save.mockImplementationOnce(() => failing.promise);
    scheduler.edited(other);
    await vi.advanceTimersByTimeAsync(versionIdleMs);
    const closing = scheduler.flushNote(other);
    failing.reject(new Error("busy"));
    await closing;
    expect(saved).toEqual([page, other]);
  });
});
