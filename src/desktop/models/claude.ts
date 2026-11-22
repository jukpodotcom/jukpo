/**
 * Claude through the person's own Claude Code, so a Claude plan can teach.
 * Jukpo never handles a Claude credential: signing in runs Claude Code's own
 * `claude auth login`, and each reply runs `claude -p` with Jukpo's system
 * prompt in place of Claude Code's, no tools, no MCP servers, no skills, no
 * settings files and no saved session, in an empty folder of Jukpo's own.
 * Usage counts against whatever Claude Code is signed in with.
 *
 * Hides: the command lines, the `stream-json` output, that the system prompt
 * goes in a file (a long one would not fit a Windows command line), that
 * Claude Code has no command listing its models (the first line it writes for
 * a prompt names the model an alias stands for, so each alias is asked once a
 * run and stopped as that line arrives), and how "claude-opus-5-5" reads as
 * "Opus 5.5".
 */
import { randomBytes } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { ModelInfo } from "../../core/port";
import { excerpt, Fault } from "./fault";
import { killOnAbort, runToEnd } from "./launcher";
import { systemPrompt, transcript, type Environment, type Job, type Provider, type Standing } from "./provider";

/** The models Claude Code takes by alias; it picks the latest of each. */
const ALIASES = ["sonnet", "opus", "haiku"] as const;

const NOT_INSTALLED = new Fault("NOT_INSTALLED", "Claude Code is not installed. Install it from https://claude.com/claude-code, then check again.");

/** A model id as a person reads it: "claude-opus-5-5" is "Opus 5.5" (a release date is left out); an alias is capitalised. */
export function displayName(id: string): string {
  const [family = id, ...rest] = id.replace(/^claude-/, "").split("-");
  const version = rest.filter((part) => /^\d{1,7}$/.test(part));
  const name = family.charAt(0).toUpperCase() + family.slice(1);
  return version.length > 0 ? `${name} ${version.join(".")}` : name;
}

/** The command line for one reply: print mode streaming JSON, nothing loaded but Jukpo's system prompt, no session kept. */
export function replyArguments(model: string, systemPromptFile: string): string[] {
  return ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--tools", "", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence", "--setting-sources", "", "--model", model, "--system-prompt-file", systemPromptFile];
}

type Line = { text: string } | { end: true } | { error: string } | null;

/** One line of `--output-format stream-json`: a piece of text, the end, an error result, or nothing worth passing on. */
export function parseLine(line: string): Line {
  let event: unknown;
  try {
    event = JSON.parse(line);
  } catch {
    return null;
  }
  const e = event as { type?: string; event?: { type?: string; delta?: { text?: unknown } }; is_error?: boolean; result?: unknown };
  if (e.type === "stream_event" && e.event?.type === "content_block_delta") {
    const text = e.event.delta?.text;
    return typeof text === "string" && text !== "" ? { text } : null;
  }
  if (e.type === "result") {
    if (e.is_error !== true) return { end: true };
    return { error: typeof e.result === "string" && e.result !== "" ? e.result : "it gave no reason" };
  }
  return null;
}

export function createClaude(env: Environment): Provider {
  let resolved: ModelInfo[] | null = null;

  async function withPrompt<T>(system: string, run: (file: string) => Promise<T>): Promise<T> {
    const file = join(await env.scratchFolder(), `system-${randomBytes(6).toString("hex")}.txt`);
    await writeFile(file, system, { mode: 0o600 });
    try {
      return await run(file);
    } finally {
      await rm(file, { force: true });
    }
  }

  /** The model id `alias` stands for, read from the init line Claude Code writes before it answers; the process is stopped as soon as it is read. */
  async function resolve(claude: string, alias: string, signal: AbortSignal): Promise<string | null> {
    try {
      return await withPrompt(".", async (file) => {
        const proc = await env.launcher.start(claude, replyArguments(alias, file), await env.workFolder());
        const stop = killOnAbort(proc, signal);
        try {
          proc.stdin.end(".");
          for await (const line of createInterface({ input: proc.stdout })) {
            try {
              const event = JSON.parse(line) as { type?: string; subtype?: string; model?: unknown };
              if (event.type === "system" && event.subtype === "init" && typeof event.model === "string") return event.model;
            } catch {
              // not a message
            }
          }
          return null;
        } finally {
          stop();
          proc.kill();
        }
      });
    } catch {
      signal.throwIfAborted();
      return null;
    }
  }

  async function modelNames(claude: string, signal: AbortSignal): Promise<ModelInfo[]> {
    if (resolved) return resolved;
    const found = await Promise.all(ALIASES.map(async (alias) => ({ alias, id: await resolve(claude, alias, signal) })));
    const names = found.map(({ alias, id }) => ({ id: alias, name: displayName(id ?? alias) }));
    // A run that could not read them all asks again next time.
    if (found.every(({ id }) => id !== null)) resolved = names;
    return names;
  }

  const provider: Provider = {
    async status(signal) {
      const claude = env.find("claude");
      if (!claude) return { state: "not-installed", models: [], account: null, detail: null };
      const { stdout } = await runToEnd(env.launcher, claude, ["auth", "status", "--json"], await env.workFolder(), signal).catch((e: unknown) => {
        signal.throwIfAborted();
        throw e;
      });
      let status: { loggedIn?: unknown; email?: unknown; subscriptionType?: unknown } = {};
      try {
        status = JSON.parse(stdout) as typeof status;
      } catch {
        // An answer that cannot be read reads as signed out.
      }
      if (status.loggedIn !== true) return { state: "signed-out", models: [], account: null, detail: null } satisfies Standing;
      const who = [status.email, status.subscriptionType].filter((x): x is string => typeof x === "string" && x !== "").join(" · ");
      return { state: "available", models: await modelNames(claude, signal), account: who || null, detail: null };
    },

    async signIn(signal) {
      const claude = env.find("claude");
      if (!claude) throw NOT_INSTALLED;
      // Its input stays open, as in a terminal, so the browser can complete the sign-in.
      const proc = await env.launcher.start(claude, ["auth", "login", "--claudeai"], await env.workFolder());
      const stop = killOnAbort(proc, signal);
      let said = "";
      for (const pipe of [proc.stdout, proc.stderr]) pipe.on("data", (c: Buffer) => (said = (said + c.toString()).slice(-4000)));
      try {
        const code = await proc.exited;
        signal.throwIfAborted();
        if (code === 0 && (await provider.status(signal)).state === "available") return;
        const url = /https:\/\/\S+/.exec(said)?.[0];
        throw new Fault("FAILED", `Signing in with Claude did not finish.${url ? ` If the browser did not open, sign in at ${url}` : ""}`);
      } finally {
        stop();
        proc.kill();
      }
    },

    async stream(job: Job, onText, signal) {
      const claude = env.find("claude");
      if (!claude) throw NOT_INSTALLED;
      await withPrompt(systemPrompt(job.system, { json: job.json, textOnly: false }), async (file) => {
        const proc = await env.launcher.start(claude, replyArguments(job.model, file), await env.workFolder());
        const stop = killOnAbort(proc, signal);
        let said = "";
        proc.stderr.on("data", (c: Buffer) => (said = (said + c.toString()).slice(-4000)));
        try {
          // Closing its input tells Claude Code the prompt is complete.
          proc.stdin.end(transcript(job.messages));
          let ended = false;
          for await (const line of createInterface({ input: proc.stdout })) {
            const parsed = parseLine(line);
            if (parsed === null) continue;
            if ("text" in parsed) onText(parsed.text);
            else if ("end" in parsed) ended = true;
            else throw new Fault("FAILED", `Claude Code could not answer: ${excerpt(parsed.error)}`);
          }
          signal.throwIfAborted();
          const code = await proc.exited;
          if (!ended && code !== 0) throw new Fault("FAILED", said.trim() ? `Claude Code stopped without a reply: ${excerpt(said)}` : "Claude Code stopped without a reply.");
        } finally {
          stop();
          proc.kill();
        }
      });
      signal.throwIfAborted();
    },
  };
  return provider;
}
