/**
 * What happens when a window is closed: the renderer is asked to save what was
 * typed, the close waits (a bounded time) for its answer, then the window goes.
 * If the close was part of quitting the app (Cmd+Q, "Quit"), the quit is asked
 * for again once the window is gone: Electron treats a prevented close as a
 * cancelled quit, and on macOS closing the last window does not quit by itself,
 * so without this the app would stay running with no window.
 *
 * Pure of Electron (everything it does is a `Host` call) so the logic is tested
 * without a window.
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
}

export function createClosing(host: ClosingHost) {
  let ready = false;
  const finish = () => {
    if (ready) return;
    ready = true;
    host.closeWindow();
    if (host.quitting()) host.quitApp();
  };
  return {
    /** The window's `close` event: held back until the renderer has saved. */
    onClose(event: { preventDefault(): void }): void {
      if (ready || host.unreachable()) return;
      event.preventDefault();
      host.ask();
      host.later(finish, CLOSE_WAIT_MS);
    },
    /** The renderer's answer. */
    done: finish,
  };
}
