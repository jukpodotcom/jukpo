import { describe, expect, it } from "vitest";
import { CLOSE_WAIT_MS, createClosing } from "./closing";
import { settle } from "../../../tests/support/settle";

const flush = settle;

function setup(over: { quitting?: boolean; unreachable?: boolean; writing?: Promise<void> } = {}) {
  const log: string[] = [];
  const timers: { run: () => void; ms: number }[] = [];
  const closing = createClosing({
    ask: () => log.push("ask"),
    closeWindow: () => log.push("close"),
    quitApp: () => log.push("quit"),
    quitting: () => over.quitting ?? false,
    unreachable: () => over.unreachable ?? false,
    later: (run, ms) => timers.push({ run, ms }),
    settled: () => over.writing ?? Promise.resolve(),
  });
  const event = () => {
    const e = {
      prevented: false,
      preventDefault() {
        e.prevented = true;
      },
    };
    return e;
  };
  return { log, timers, closing, event };
}

describe("closing a window", () => {
  it("holds the close, asks the renderer, and closes when it answers", async () => {
    const t = setup();
    const e = t.event();
    t.closing.onClose(e);
    expect(e.prevented).toBe(true);
    expect(t.log).toEqual(["ask"]);
    t.closing.done();
    await flush();
    expect(t.log).toEqual(["ask", "close"]);
    // The close that follows goes through.
    const again = t.event();
    t.closing.onClose(again);
    expect(again.prevented).toBe(false);
  });

  it(
    "does not wait longer than the bound for a renderer that never answers, and " + "answering later does nothing more",
    async () => {
      const t = setup();
      t.closing.onClose(t.event());
      expect(t.timers.map((x) => x.ms)).toEqual([CLOSE_WAIT_MS]);
      t.timers[0]!.run();
      t.closing.done();
      await flush();
      expect(t.log).toEqual(["ask", "close"]);
    },
  );

  it("when the app is quitting (Cmd+Q), the quit is asked for again once the window has gone", async () => {
    const t = setup({ quitting: true });
    t.closing.onClose(t.event());
    t.closing.done();
    await flush();
    expect(t.log).toEqual(["ask", "close", "quit"]);
  });

  it("a plain close does not quit the app", async () => {
    const t = setup({ quitting: false });
    t.closing.onClose(t.event());
    t.closing.done();
    await flush();
    expect(t.log).not.toContain("quit");
  });

  it("a page that is loading or gone is closed with nobody to ask", async () => {
    const t = setup({ unreachable: true });
    const e = t.event();
    t.closing.onClose(e);
    expect(e.prevented).toBe(true);
    await flush();
    expect(t.log).toEqual(["close"]);
  });

  it("the window and the quit wait for the size still being written", async () => {
    let landed!: () => void;
    const t = setup({ quitting: true, writing: new Promise<void>((r) => (landed = r)) });
    t.closing.onClose(t.event());
    t.closing.done();
    await flush();
    expect(t.log).toEqual(["ask"]);
    landed();
    await flush();
    expect(t.log).toEqual(["ask", "close", "quit"]);
  });
});
