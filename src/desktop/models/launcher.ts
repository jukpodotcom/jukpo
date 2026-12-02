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
 * `killAll()` also closes the launcher, for good: a spawn still under way is
 * waited for and its process ended with the rest, and a `start` asked after it
 * spawns nothing; both reject (STOPPED). So no child outlives quit.
 *
 * A caller may rely on: `start` rejects (FAILED, with the errno but no path)
 * rather than returning a process that never started; `kill()` is safe at any
 * time; `exited` resolves once, with the exit code.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, win32 } from "node:path";
import { childPath } from "./executables";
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
  /**
   * Refuses every later start, and ends every process running or still starting, insisting after `capMs`; resolves when
   * they have gone.
   */
  killAll(capMs?: number): Promise<void>;
}

/** Ends a process and its children on Windows (`taskkill /pid N /T /F`, no shell). */
export type KillTree = (pid: number) => void;

const taskkill: KillTree = (pid) => {
  const child = nodeSpawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
    stdio: "ignore",
    shell: false,
    windowsHide: true,
  });
  child.on("error", () => undefined);
};

/** The part of a Node child process the launcher uses, so a test's fake child needs no cast. */
export interface ChildProcess {
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr: Readable;
  readonly pid?: number | undefined;
  once(event: "error", listener: (error: Error) => void): unknown;
  once(event: "spawn", listener: () => void): unknown;
  once(event: "close", listener: (code: number | null) => void): unknown;
  on(event: "error", listener: () => void): unknown;
  kill(signal: "SIGTERM" | "SIGKILL"): boolean;
}

export type SpawnFn = (
  program: string,
  args: readonly string[],
  options: { cwd: string; stdio: "pipe"; windowsHide: true; shell: false; env: NodeJS.ProcessEnv },
) => ChildProcess;

/**
 * npm's Windows shim (`codex.cmd`) as the program and script it runs: the
 * shim ends in `"%dp0%\path\to\script.js" %*`, run by the `node.exe` beside
 * it if there is one, else the `node` on the PATH. Jukpo spawns that node
 * with that script directly (our fixed flags after it) rather than run the shim
 * through `cmd.exe`, so no command line is ever built or parsed by a shell.
 * Null for a shim that is not of that shape.
 */
export function resolveShim(
  text: string,
  dir: string,
  exists: (file: string) => boolean = existsSync,
): { program: string; script: string } | null {
  const script = /"%dp0%\\([^"\r\n]+?\.(?:c|m)?js)"\s+%\*/i.exec(text)?.[1];
  if (!script) return null;
  const beside = win32.join(dir, "node.exe");
  return { program: exists(beside) ? beside : "node", script: win32.join(dir, script) };
}

const INSIST_AFTER_MS = 2000;

export function createLauncher(
  spawn: SpawnFn = (program, args, options) => nodeSpawn(program, args, options),
  options: {
    platform?: string;
    killTree?: KillTree;
    env?: NodeJS.ProcessEnv;
    home?: string;
    readShim?: (file: string) => string;
    fileExists?: (file: string) => boolean;
  } = {},
): Launcher {
  const windows = (options.platform ?? process.platform) === "win32";
  const killTree = options.killTree ?? taskkill;
  const base = options.env ?? process.env;
  const pathKey = Object.keys(base).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const running = new Set<Proc>();
  /** Starts asked for whose process has not yet started or failed to. */
  const starting = new Set<Promise<Proc>>();
  let closed = false;
  const closing = () => new Fault("STOPPED", "Jukpo is closing.");
  return {
    start(program, args, cwd) {
      if (closed) return Promise.reject(closing());
      const started = new Promise<Proc>((resolve, reject) => {
        let run = { program, args };
        if (windows && /\.cmd$/i.test(program)) {
          let shim: ReturnType<typeof resolveShim> = null;
          try {
            shim = resolveShim(
              (options.readShim ?? ((f) => readFileSync(f, "utf8")))(program),
              win32.dirname(program),
              options.fileExists,
            );
          } catch {
            // unreadable: reported below
          }
          if (!shim)
            return reject(
              new Fault(
                "FAILED",
                `Cannot start ${basename(program)}: it is not an npm shim Jukpo can run without a shell.`,
              ),
            );
          run = { program: shim.program, args: [shim.script, ...args] };
        }
        const env = {
          ...base,
          [pathKey]: childPath(program, {
            path: base[pathKey] ?? "",
            home: options.home ?? base["HOME"] ?? base["USERPROFILE"] ?? "",
            platform: options.platform ?? process.platform,
          }),
        };
        const child = spawn(run.program, run.args, { cwd, stdio: "pipe", windowsHide: true, shell: false, env });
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
              // Asks once; the insisting is already on its way after that.
              if (done || insist !== undefined) return;
              if (windows && child.pid !== undefined) killTree(child.pid);
              else child.kill("SIGTERM");
              insist = setTimeout(() => child.kill("SIGKILL"), INSIST_AFTER_MS);
              insist.unref();
            },
            hardKill() {
              if (done) return;
              if (windows && child.pid !== undefined) killTree(child.pid);
              else child.kill("SIGKILL");
            },
          };
          running.add(proc);
          if (closed) {
            // Started after killAll began (even after it stopped waiting): ended now, and its caller never gets it.
            proc.kill();
            reject(closing());
          } else resolve(proc);
        });
      });
      starting.add(started);
      const settled = () => void starting.delete(started);
      started.then(settled, settled);
      return started;
    },
    async killAll(capMs = 1500) {
      closed = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const capped = <T>(work: Promise<T>) => {
        clearTimeout(timer);
        return Promise.race([
          work,
          new Promise<"late">((resolve) => (timer = setTimeout(() => resolve("late"), capMs))),
        ]);
      };
      // Waiting for spawns under way and then for the processes to end each get the cap, so the polite kill has its
      // grace.
      await capped(Promise.allSettled([...starting]));
      const all = [...running];
      for (const proc of all) proc.kill();
      const gone = Promise.all(all.map((p) => p.exited));
      if ((await capped(gone)) === "late") {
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
export async function runToEnd(
  launcher: Launcher,
  program: string,
  args: readonly string[],
  cwd: string,
  signal: AbortSignal,
  input?: string,
): Promise<{ stdout: string; stderr: string; code: number | null }> {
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
