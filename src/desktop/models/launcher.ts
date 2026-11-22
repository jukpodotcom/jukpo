/**
 * Starting and ending child processes. The one place the adapter calls
 * `spawn`: always with no shell (a program and an argument list, never a
 * command line), with a working folder given by the caller, and with every
 * process remembered so that `killAll` (at app quit) leaves none behind.
 *
 * Hides: Node's ChildProcess (a `Proc` is what the adapters see, which a
 * test's fake child also is), that a spawn failure arrives as an event, that a
 * process that ignores SIGTERM is killed for good two seconds later, and that
 * a broken pipe to a process that already left is not an error.
 *
 * Ending a process: `kill()` asks (SIGTERM; on Windows `taskkill /T /F`, which
 * ends the whole tree, run without a shell) and insists with SIGKILL two
 * seconds later; `killAll()`, for quit, does both within a cap and resolves
 * only when nothing is left (or the cap has passed), so the insisting is never
 * left to a timer that quitting would cut short.
 *
 * A caller may rely on: `start` rejects (FAILED, with the errno but no path)
 * rather than returning a process that never started; `kill()` is safe at any
 * time; `exited` resolves once, with the exit code.
 */
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { basename } from "node:path";
import type { Readable, Writable } from "node:stream";
import { errnoOf, Fault } from "./fault";

export interface Proc {
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr: Readable;
  /** Ends the process: asks, then insists. */
  kill(): void;
  /** Ends it for good now (SIGKILL; on Windows the tree). */
  hardKill(): void;
  /** The exit code, or null if a signal ended it. */
  readonly exited: Promise<number | null>;
}

export interface Launcher {
  start(program: string, args: readonly string[], cwd: string): Promise<Proc>;
  /** Ends every process still running, insisting after `capMs`; resolves when they have gone. */
  killAll(capMs?: number): Promise<void>;
}

/** Ends a process and its children on Windows (`taskkill /pid N /T /F`, no shell). */
export type KillTree = (pid: number) => void;

const taskkill: KillTree = (pid) => {
  const child = nodeSpawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", shell: false, windowsHide: true });
  child.on("error", () => undefined);
};

export type SpawnFn = (program: string, args: readonly string[], options: { cwd: string; stdio: "pipe"; windowsHide: true; shell: false }) => ChildProcessWithoutNullStreams;

const INSIST_AFTER_MS = 2000;

export function createLauncher(spawn: SpawnFn = nodeSpawn as SpawnFn, options: { platform?: string; killTree?: KillTree } = {}): Launcher {
  const windows = (options.platform ?? process.platform) === "win32";
  const killTree = options.killTree ?? taskkill;
  const running = new Set<Proc>();
  return {
    start(program, args, cwd) {
      return new Promise<Proc>((resolve, reject) => {
        const child = spawn(program, args, { cwd, stdio: "pipe", windowsHide: true, shell: false });
        child.once("error", (e) => reject(new Fault("FAILED", `Cannot start ${basename(program)}: ${errnoOf(e)}`)));
        child.once("spawn", () => {
          child.on("error", () => undefined);
          for (const pipe of [child.stdin, child.stdout, child.stderr]) pipe.on("error", () => undefined);
          let insist: ReturnType<typeof setTimeout> | undefined;
          let done = false;
          const exited = new Promise<number | null>((resolveExit) => {
            child.once("close", (code) => {
              done = true;
              clearTimeout(insist);
              running.delete(proc);
              resolveExit(code);
            });
          });
          const proc: Proc = {
            stdin: child.stdin,
            stdout: child.stdout,
            stderr: child.stderr,
            exited,
            kill() {
              if (done) return;
              if (windows && child.pid !== undefined) killTree(child.pid);
              else child.kill("SIGTERM");
              insist ??= setTimeout(() => child.kill("SIGKILL"), INSIST_AFTER_MS);
              insist.unref();
            },
            hardKill() {
              if (done) return;
              if (windows && child.pid !== undefined) killTree(child.pid);
              else child.kill("SIGKILL");
            },
          };
          running.add(proc);
          resolve(proc);
        });
      });
    },
    async killAll(capMs = 1500) {
      const all = [...running];
      for (const proc of all) proc.kill();
      const gone = Promise.all(all.map((p) => p.exited));
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<"late">((resolve) => (timer = setTimeout(() => resolve("late"), capMs)));
      if ((await Promise.race([gone, late])) === "late") {
        for (const proc of all) proc.hardKill();
        await Promise.race([gone, new Promise((r) => setTimeout(r, 500))]);
      }
      clearTimeout(timer);
    },
  };
}

const readAll = (stream: Readable): Promise<string> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = [];
    stream.on("data", (c: Buffer | string) => chunks.push(Buffer.from(c)));
    stream.once("close", () => resolve(Buffer.concat(chunks).toString("utf8")));
    stream.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });

/** Kills `proc` if `signal` aborts. Returns the way to stop listening. */
export function killOnAbort(proc: Proc, signal: AbortSignal): () => void {
  const kill = () => proc.kill();
  if (signal.aborted) kill();
  else signal.addEventListener("abort", kill, { once: true });
  return () => signal.removeEventListener("abort", kill);
}

/**
 * Runs `program` to its end: writes `input` (if any) and closes its input,
 * returns what it wrote. Rejects with the signal's reason if `signal` aborts first.
 */
export async function runToEnd(launcher: Launcher, program: string, args: readonly string[], cwd: string, signal: AbortSignal, input?: string): Promise<{ stdout: string; stderr: string; code: number | null }> {
  signal.throwIfAborted();
  const proc = await launcher.start(program, args, cwd);
  const stop = killOnAbort(proc, signal);
  try {
    const out = readAll(proc.stdout);
    const err = readAll(proc.stderr);
    proc.stdin.end(input ?? "");
    const [stdout, stderr, code] = await Promise.all([out, err, proc.exited]);
    signal.throwIfAborted();
    return { stdout, stderr, code };
  } finally {
    stop();
    proc.kill();
  }
}
