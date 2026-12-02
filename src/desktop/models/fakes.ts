/**
 * Test doubles for the models adapter's seams: a fake child process (whose
 * stdout a test scripts and whose kill it records), and a scripted JSON-RPC
 * peer on the other end of one. Used by tests only.
 */
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createLauncher, type Launcher, type SpawnFn } from "./launcher";

export class FakeChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly signals: string[] = [];
  closed = false;
  pid: number | undefined = undefined;
  /** Ignores SIGTERM, as a process stuck in a handler would; only SIGKILL ends it. */
  stubborn = false;
  /** What was written to its input, line by line. */
  readonly written: string[] = [];
  /** `started`, when given, holds the process back from having started until it resolves (a spawn still under way). */
  constructor(started: Promise<void> = Promise.resolve()) {
    super();
    const lines = createInterface({ input: this.stdin });
    lines.on("line", (line) => this.written.push(line));
    void started.then(() => this.emit("spawn"));
  }
  kill(signal: string = "SIGTERM"): boolean {
    this.signals.push(signal);
    if (!this.stubborn || signal === "SIGKILL") this.end(null);
    return true;
  }
  /** Ends the process as one that exited. */
  end(code: number | null): void {
    if (this.closed) return;
    this.closed = true;
    this.stdout.end();
    this.stderr.end();
    setImmediate(() => this.emit("close", code));
  }
  say(message: unknown): void {
    this.stdout.write(`${JSON.stringify(message)}\n`);
  }
}

export interface Spawned {
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly child: FakeChild;
}

/** A launcher whose processes are `FakeChild`ren; `onSpawn` gets each so a test can script it. */
export function fakeLauncher(
  onSpawn: (spawned: Spawned) => void = () => undefined,
  options: Parameters<typeof createLauncher>[1] = {},
): { launcher: Launcher; spawned: Spawned[] } {
  const spawned: Spawned[] = [];
  const spawn: SpawnFn = (program, args, options) => {
    const child = new FakeChild();
    const entry = { program, args, cwd: options.cwd, child };
    spawned.push(entry);
    onSpawn(entry);
    return child as unknown as ChildProcessWithoutNullStreams;
  };
  return { launcher: createLauncher(spawn, options), spawned };
}

type Message = { id?: number | string; method?: string; params?: Record<string, unknown> };

/**
 * Makes `child` a JSON-RPC peer: each message the client sends goes to
 * `handle`, which may answer with `reply(id, result)`, `fail(id, code, msg)`
 * or `say(message)`. The client's answers to the peer's own requests arrive too.
 */
export function peer(
  child: FakeChild,
  handle: (
    message: Message,
    io: {
      reply(id: unknown, result?: unknown): void;
      fail(id: unknown, code: number, message: string): void;
      say(message: unknown): void;
    },
  ) => void,
): void {
  const io = {
    reply: (id: unknown, result: unknown = {}) => child.say({ jsonrpc: "2.0", id, result }),
    fail: (id: unknown, code: number, message: string) => child.say({ jsonrpc: "2.0", id, error: { code, message } }),
    say: (message: unknown) => child.say(message),
  };
  const lines = createInterface({ input: child.stdin });
  lines.on("line", (line) => handle(JSON.parse(line) as Message, io));
}

import { mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { findExecutable, type Where } from "./executables";
import type { Environment } from "./provider";

/**
 * An `Environment` over the real launcher and real folders under `root`, finding CLIs only where `where` says
 * (so a test's PATH holds the fake scripts it wrote), and recording the
 * addresses it was asked to open.
 */
export function testEnvironment(
  root: string,
  where: Where,
  overrides: Partial<Environment> = {},
): Environment & { opened: string[] } {
  const opened: string[] = [];
  return {
    launcher: createLauncher(),
    find: (cli) => findExecutable(cli, where),
    workFolder: async () => {
      const folder = join(root, "work");
      await mkdir(folder, { recursive: true });
      return folder;
    },
    scratchFolder: () => mkdtemp(join(root, "scratch-")),
    openUrl: (url) => opened.push(url),
    fetch: globalThis.fetch,
    version: "0.0.0-test",
    ...overrides,
    opened,
  };
}
