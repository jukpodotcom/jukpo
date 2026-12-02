/**
 * What happens when a window is closed: the renderer is asked to save, the close waits (a bounded time) for its answer
 * and for writes already begun, then the window goes. A window nobody can ask still waits for those writes, so quitting
 * never drops them.
 *
 * If the close was part of quitting the app, the quit is asked for again once the window is gone: Electron treats a
 * prevented close as a cancelled quit. Pure of Electron (everything is a `Host` call), so it is tested without a
 * window.
 */

/** The longest the window waits for the renderer to save before it closes anyway. */
export const CLOSE_WAIT_MS = 3000;

export interface ClosingHost {
  /** Asks the renderer to save and answer when done. */
  ask(): void;
  closeWindow(): void;
  quitApp(): void;
  /** Whether the app is quitting (a quit was begun: `before-quit` has fired). */
  quitting(): boolean;
  /** Whether the page is still loading or gone, so there is nobody to ask. */
  unreachable(): boolean;
  later(run: () => void, ms: number): void;
  /** Resolves once every write begun so far (the window's remembered size) is on disk; never rejects. */
  settled(): Promise<void>;
}

export function createClosing(host: ClosingHost) {
  let ready = false;
  let finishing = false;
  const finish = () => {
    if (finishing) return;
    finishing = true;
    void host.settled().then(() => {
      ready = true;
      host.closeWindow();
      if (host.quitting()) host.quitApp();
    });
  };
  return {
    /** The window's `close` event: held back until the renderer has saved. */
    onClose(event: { preventDefault(): void }): void {
      if (ready) return;
      event.preventDefault();
      if (host.unreachable()) return finish();
      host.ask();
      host.later(finish, CLOSE_WAIT_MS);
    },
    /** The renderer's answer. */
    done: finish,
  };
}
