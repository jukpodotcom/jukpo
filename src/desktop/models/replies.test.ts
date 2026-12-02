import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { FakeModels } from "../../core/testing/fake-port";
import { createReplies, type Sender } from "./replies";

class FakeWindow extends EventEmitter implements Sender {
  sent: unknown[][] = [];
  destroyed = false;
  send(channel: string, ...args: unknown[]) {
    this.sent.push([channel, ...args]);
  }
  isDestroyed() {
    return this.destroyed;
  }
}
const request = {
  model: { provider: "claude", model: "haiku" },
  system: "",
  messages: [{ role: "user", content: "hi" }],
  task: "t",
} as const;
const slow = () => {
  const m = new FakeModels();
  m.script = () => ["a", "b", "c", "d", "e", "f"];
  return m;
};

describe("replies for the bridge", () => {
  it("send each piece to the asking window with the request id, and resolve with the text", async () => {
    const replies = createReplies(new FakeModels());
    const win = new FakeWindow();
    expect(await replies.start(win, "id-aaaaaaaa", request)).toBe("ok");
    expect(win.sent).toEqual([["models:text", "id-aaaaaaaa", "ok"]]);
  });

  it("a window can stop its own reply, not another window's", async () => {
    const replies = createReplies(slow());
    const [a, b] = [new FakeWindow(), new FakeWindow()];
    const reply = replies.start(a, "id-aaaaaaaa", request);
    replies.stop(b, "id-aaaaaaaa");
    replies.stop(a, "id-aaaaaaaa");
    await expect(reply).rejects.toThrow(/STOPPED/);
  });

  for (const event of ["did-navigate", "render-process-gone", "destroyed"]) {
    it(`a window's replies stop when it emits ${event} (a reload leaves none running)`, async () => {
      const replies = createReplies(slow());
      const win = new FakeWindow();
      const one = replies.start(win, "id-aaaaaaaa", request);
      const two = replies.start(win, "id-bbbbbbbb", request);
      win.emit(event);
      await expect(one).rejects.toThrow(/STOPPED/);
      await expect(two).rejects.toThrow(/STOPPED/);
    });
  }

  it("keeps one listener per event per window, however many replies, and none once they have ended", async () => {
    const replies = createReplies(new FakeModels());
    const win = new FakeWindow();
    await Promise.all([
      replies.start(win, "id-aaaaaaaa", request),
      replies.start(win, "id-bbbbbbbb", request),
      replies.start(win, "id-cccccccc", request),
    ]);
    for (const event of ["destroyed", "did-navigate", "render-process-gone"]) expect(win.listenerCount(event)).toBe(0);
    const pending = replies.start(win, "id-dddddddd", request);
    const more = replies.start(win, "id-eeeeeeee", request);
    expect(win.listenerCount("did-navigate")).toBe(1);
    await Promise.all([pending, more]);
    expect(win.listenerCount("did-navigate")).toBe(0);
  });

  it("refuses a reused id and too many at once", async () => {
    const replies = createReplies(slow(), 2);
    const win = new FakeWindow();
    const first = replies.start(win, "id-aaaaaaaa", request);
    const reused = replies.start(win, "id-aaaaaaaa", request);
    const second = replies.start(win, "id-bbbbbbbb", request);
    const third = replies.start(win, "id-cccccccc", request);
    await expect(reused).rejects.toThrow(/INVALID/);
    await expect(third).rejects.toThrow(/too many/);
    await Promise.all([first, second]);
  });

  it("does not send to a window that has been destroyed", async () => {
    const replies = createReplies(slow());
    const win = new FakeWindow();
    const reply = replies.start(win, "id-aaaaaaaa", request);
    win.destroyed = true;
    await reply;
    expect(win.sent).toEqual([]);
  });
});

describe("what the model is doing", () => {
  it("goes to the asking window as models:status events with the request id", async () => {
    const models = new FakeModels();
    models.thinking = [{ phase: "thinking", seconds: 3 }];
    const win = new FakeWindow();
    await createReplies(models).start(win, "id-aaaaaaaa", request);
    expect(win.sent).toEqual([
      ["models:status", "id-aaaaaaaa", { phase: "thinking", seconds: 3 }],
      ["models:text", "id-aaaaaaaa", "ok"],
    ]);
  });
});
