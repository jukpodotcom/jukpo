/**
 * The device's call log: one line per model call, kept in the device folder so
 * a change to the learner's waits can be judged on numbers. The main process
 * writes the lines (it alone sees a call's clock and the tokens a provider
 * reports); the diagnostics page reads them back as a summary per task.
 *
 * Hides: the line's shape, written and read here only (`model call key=value …`,
 * one word per value, "-" for what is not known), and how lines become a
 * summary (medians, so one stalled call does not hide the usual one).
 *
 * What must stay true: a line holds names, sizes, counts and times, never any
 * of the prompt or the reply; a name is one word of visible ASCII, so nothing a
 * provider or a task says can forge a second line or a second key.
 *
 * Also hides the file: its name in the device folder, that lines are only
 * appended (one at a time, in order), and that it never grows past
 * `CALL_LOG_CAP`: past it, the older half is dropped.
 *
 * What a caller may rely on: `parseCall` returns null for any line that is not
 * a call (another log line, a line cut short) and never throws; `summarize`
 * reads any text, lines it cannot parse skipped; `add` never rejects (a log
 * that cannot be written is not the learner's problem) and `read` gives "" for
 * a log not written yet.
 */
import { DEVICE_FILES } from "../device/device-files";
import { TIERS, type DeviceFiles, type ProviderId, type Tier } from "../port";

/** How a call ended, as its line says it. */
const CALL_OUTCOMES = ["ok", "invalid", "timeout", "stopped", "error"] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

/** One call, as the log keeps it. A count is null when it is not known (a provider that does not report tokens). */
export interface CallLine {
  readonly task: string;
  /**
   * The tier whose model answered; "own" when the task has a model of its own; null when not said (an older line, the
   * diagnostics box).
   */
  readonly tier: Tier | "own" | null;
  readonly provider: ProviderId | string;
  readonly model: string;
  /** Everything sent, in characters. */
  readonly promptChars: number;
  /**
   * As the provider counted them: all of the prompt (cached or not), the part of it read from its cache, and the reply.
   */
  readonly promptTokens: number | null;
  readonly cachedTokens: number | null;
  readonly outputTokens: number | null;
  /** The reply, in characters. */
  readonly outputChars: number;
  /** Milliseconds from the call's start: the first sign of life, the first text, the end. */
  readonly firstActivityMs: number | null;
  readonly firstTextMs: number | null;
  readonly totalMs: number;
  readonly outcome: CallOutcome;
}

const PREFIX = "model call ";

/**
 * A name as one word of the line: anything but visible ASCII becomes "?", so a name cannot forge a second line or key.
 */
const word = (name: string): string => name.replace(/[^\x21-\x7e]/g, "?").slice(0, 200) || "-";
const count = (n: number | null): string => (n === null ? "-" : String(Math.round(n)));

/** The call as its one line. */
export function formatCall(c: CallLine): string {
  const parts = [
    `task=${word(c.task)}`,
    `tier=${c.tier ?? "-"}`,
    `provider=${word(c.provider)}`,
    `model=${word(c.model)}`,
    `prompt=${count(c.promptChars)}`,
    `prompt-tokens=${count(c.promptTokens)}`,
    `cached-tokens=${count(c.cachedTokens)}`,
    `output-tokens=${count(c.outputTokens)}`,
    `first-activity-ms=${count(c.firstActivityMs)}`,
    `first-text-ms=${count(c.firstTextMs)}`,
    `total-ms=${count(c.totalMs)}`,
    `output=${count(c.outputChars)}`,
    `outcome=${c.outcome}`,
  ];
  return `${PREFIX}${parts.join(" ")}`;
}

/** The line's tier words: a tier's name, or "own" for a task's own model. */
const TIER_WORDS = [...TIERS, "own"] as const;

/** A line of the log as a call; null if it is not one. */
export function parseCall(line: string): CallLine | null {
  const at = line.indexOf(PREFIX);
  if (at < 0) return null;
  const fields = new Map<string, string>();
  for (const part of line
    .slice(at + PREFIX.length)
    .trim()
    .split(" ")) {
    const eq = part.indexOf("=");
    if (eq > 0) fields.set(part.slice(0, eq), part.slice(eq + 1));
  }
  const num = (key: string): number | null => {
    const v = fields.get(key);
    return v !== undefined && /^\d+$/.test(v) ? Number(v) : null;
  };
  const task = fields.get("task");
  const outcome = CALL_OUTCOMES.find((o) => o === fields.get("outcome"));
  const total = num("total-ms");
  if (!task || task === "-" || !outcome || !CALL_OUTCOMES.includes(outcome) || total === null) return null;
  const tier = TIER_WORDS.find((word) => word === fields.get("tier"));
  return {
    task,
    tier: tier ?? null,
    provider: fields.get("provider") ?? "-",
    model: fields.get("model") ?? "-",
    promptChars: num("prompt") ?? 0,
    promptTokens: num("prompt-tokens"),
    cachedTokens: num("cached-tokens"),
    outputTokens: num("output-tokens"),
    outputChars: num("output") ?? 0,
    firstActivityMs: num("first-activity-ms"),
    firstTextMs: num("first-text-ms"),
    totalMs: total,
    outcome,
  };
}

/** One task's calls in the log, summed up. A median is null when no call said it. */
export interface TaskCalls {
  readonly task: string;
  readonly calls: number;
  /** Calls that ended with a reply. */
  readonly ok: number;
  /** Medians over the calls that ended with a reply. */
  readonly seconds: number | null;
  readonly firstTextSeconds: number | null;
  readonly promptTokens: number | null;
  readonly cachedTokens: number | null;
  readonly outputTokens: number | null;
  readonly outputChars: number | null;
}

const median = (xs: readonly (number | null)[]): number | null => {
  const known = xs.filter((x): x is number => x !== null).sort((a, b) => a - b);
  if (known.length === 0) return null;
  const middle = known.slice(Math.ceil(known.length / 2) - 1, Math.floor(known.length / 2) + 1);
  return middle.reduce((sum, x) => sum + x, 0) / middle.length;
};
const seconds = (ms: number | null): number | null => (ms === null ? null : Math.round(ms / 100) / 10);

/** The log's calls per task, the most called first (then by name). */
export function summarize(log: string): TaskCalls[] {
  const byTask = new Map<string, CallLine[]>();
  for (const line of log.split("\n")) {
    const call = parseCall(line);
    if (call) byTask.set(call.task, [...(byTask.get(call.task) ?? []), call]);
  }
  return [...byTask.entries()]
    .map(([task, calls]) => {
      const ok = calls.filter((c) => c.outcome === "ok");
      return {
        task,
        calls: calls.length,
        ok: ok.length,
        seconds: seconds(median(ok.map((c) => c.totalMs))),
        firstTextSeconds: seconds(median(ok.map((c) => c.firstTextMs))),
        promptTokens: median(ok.map((c) => c.promptTokens)),
        cachedTokens: median(ok.map((c) => c.cachedTokens)),
        outputTokens: median(ok.map((c) => c.outputTokens)),
        outputChars: median(ok.map((c) => c.outputChars)),
      };
    })
    .sort((a, b) => b.calls - a.calls || a.task.localeCompare(b.task));
}

/** The most the log holds, in bytes (about three thousand calls); past it the older half goes. */
const CALL_LOG_CAP = 1_000_000;

interface CallLog {
  /** Appends one call's line. */
  add(call: CallLine): Promise<void>;
  /** The log's text, oldest first. */
  read(): Promise<string>;
}

/** The call log in the device folder; `cap` is for tests. */
export function createCallLog(
  files: Pick<DeviceFiles, "appendText" | "readText" | "writeText" | "stat">,
  cap = CALL_LOG_CAP,
): CallLog {
  const name = DEVICE_FILES.calls;
  let writing: Promise<unknown> = Promise.resolve();
  const append = async (line: string): Promise<void> => {
    await files.appendText(name, `${line}\n`);
    const size = (await files.stat(name))?.size ?? 0;
    if (size <= cap) return;
    const lines = ((await files.readText(name)) ?? "").split("\n").filter((l) => l !== "");
    await files.writeText(name, `${lines.slice(Math.floor(lines.length / 2)).join("\n")}\n`);
  };
  return {
    add(call) {
      // The call log is for diagnosis: a line that cannot be written is lost, never the call's failure.
      const run = writing.then(() => append(formatCall(call))).catch(() => undefined);
      writing = run;
      return run;
    },
    async read() {
      await writing;
      return (await files.readText(name).catch(() => null)) ?? "";
    },
  };
}
