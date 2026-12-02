/**
 * The main process's end of the bridge: the one place that answers the renderer. `serve` registers a handler for every
 * method of a section of the bridge's table, and only those; each handler refuses a call that is not from the top frame
 * of the app's own page (or, when the section belongs to one window, from that window), checks the arguments against
 * the table (`checkArgs`), and only then calls the section's implementation. `heard` does the same for the one message
 * the renderer sends without an answer, the close hand-over.
 *
 * Hides: Electron's ipcMain, channel names, the guard and the order of guard, check and call. What a caller may rely
 * on: an implementation is only ever called with arguments its port's types allow.
 */
import { ipcMain, type WebContents, type WebFrameMain } from "electron";
import { isObject } from "../core/record/schema";
import { CLOSE_DONE, checkArgs, methodsOf, type Calls, type Section, type Streams } from "./bridge";

/** What of an IPC event says who sent it. */
export interface Sent {
  readonly sender: WebContents;
  readonly senderFrame: WebFrameMain | null;
}

/** A section's stream, answered in the main process: given the window that asked, then the stream's own arguments. */
type Answered<T> = {
  [M in keyof T]: T[M] extends (...args: infer A) => infer R ? (sender: WebContents, ...args: A) => R : never;
};

/**
 * What answers a section: its calls as the port types them, and its streams, if it has any, with the asking window
 * first.
 */
export type Handlers<S extends Section> = { readonly calls: Calls<S> } & ([keyof Streams<S>] extends [never]
  ? unknown
  : { readonly streams: Answered<Streams<S>> });

export interface Server {
  /**
   * Answers every method of `section`, from the app's own page; with `only`, from that window's page alone. Returns how
   * to stop answering.
   */
  serve<S extends Section>(section: S, handlers: Handlers<S>, only?: WebContents): () => void;
  /** Runs `run` when the window `only` says, from its own page, that it is ready to close. Returns how to stop. */
  heard(channel: typeof CLOSE_DONE, run: () => void, only: WebContents): () => void;
}

/** `isOwnPage` says who counts as the app's own page: true only for a call from its top frame. */
export function createServer(isOwnPage: (event: Sent) => boolean): Server {
  const admitted = (event: Sent, only: WebContents | undefined) =>
    isOwnPage(event) && (only === undefined || event.sender === only);
  return {
    serve(section, handlers, only) {
      const methods = methodsOf(section);
      // The table is checked against the port's types (bridge.ts), so once `checkArgs` has passed, the arguments are
      // what the method's parameters say; TypeScript cannot follow a method chosen by name at run time.
      for (const { name, channel, streamed } of methods) {
        const table: unknown = Reflect.get(handlers, streamed ? "streams" : "calls");
        if (!isObject(table)) throw new Error(`${channel}: the section has no ${streamed ? "streams" : "calls"}`);
        const answer = table[name];
        if (typeof answer !== "function") throw new Error(`${channel}: not answered`);
        const run = (...given: unknown[]): unknown => Reflect.apply(answer, table, given);
        ipcMain.handle(channel, (event, ...args: unknown[]) => {
          if (!admitted(event, only)) throw new Error("EDENIED: not the app's own page");
          checkArgs(channel, args);
          return streamed ? run(event.sender, ...args) : run(...args);
        });
      }
      return () => {
        for (const { channel } of methods) ipcMain.removeHandler(channel);
      };
    },
    heard(channel, run, only) {
      const listener = (event: Sent) => {
        if (admitted(event, only)) run();
      };
      ipcMain.on(channel, listener);
      return () => void ipcMain.removeListener(channel, listener);
    },
  };
}
