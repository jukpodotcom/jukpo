/**
 * Replies under way for the bridge: which window asked for which, so that
 * `models:stop` ends one and a window that goes away (closed, reloaded,
 * crashed) ends all of its own. A reply's text goes back to the asking window
 * as `models:text` events tied to the caller's request id, and what the model
 * is doing before its text comes as `models:status` events likewise.
 *
 * Hides: that a window's lifetime is three events (destroyed, navigated,
 * render process gone) with one listener each per window, however many
 * replies it has, taken off when its last reply ends. A window can stop only
 * its own replies, and at most `most` run at once.
 */
import type { CompleteRequest, Completion, ModelsPort } from "../../core/port";

/** What of Electron's `WebContents` this needs; a test gives it an emitter. */
export interface Sender {
  send(channel: string, ...args: unknown[]): void;
  isDestroyed(): boolean;
  on(event: string, listener: () => void): unknown;
  removeListener(event: string, listener: () => void): unknown;
}

const GONE = ["destroyed", "did-navigate", "render-process-gone"] as const;

export function createReplies(models: Pick<ModelsPort, "complete">, most = 8) {
  const byWindow = new Map<Sender, { replies: Map<string, Completion>; leave: () => void }>();
  const total = () => [...byWindow.values()].reduce((n, w) => n + w.replies.size, 0);

  return {
    start(sender: Sender, id: string, request: CompleteRequest): Promise<string> {
      let mine = byWindow.get(sender);
      if (mine?.replies.has(id)) return Promise.reject(new Error("INVALID: that request id is already in use"));
      if (total() >= most) return Promise.reject(new Error("FAILED: too many replies at once"));
      if (!mine) {
        const replies = new Map<string, Completion>();
        const leave = () => {
          for (const reply of [...replies.values()]) reply.stop();
        };
        for (const event of GONE) sender.on(event, leave);
        mine = { replies, leave };
        byWindow.set(sender, mine);
      }
      const window = mine;
      const reply = models.complete(
        request,
        (text) => {
          if (!sender.isDestroyed()) sender.send("models:text", id, text);
        },
        (status) => {
          if (!sender.isDestroyed()) sender.send("models:status", id, status);
        },
      );
      window.replies.set(id, reply);
      return reply.result.finally(() => {
        window.replies.delete(id);
        if (window.replies.size === 0) {
          for (const event of GONE) sender.removeListener(event, window.leave);
          byWindow.delete(sender);
        }
      });
    },
    stop(sender: Sender, id: string): void {
      byWindow.get(sender)?.replies.get(id)?.stop();
    },
  };
}
