/**
 * What the models adapter keeps in the device folder, and nothing else:
 *
 * - `settings.json` under its `models` key: which providers are on, the
 *   OpenAI-compatible address, and each tier's model. The file also holds the
 *   record's place (places.ts), so a change here goes through the file's one
 *   writer (files/settings.ts), which keeps every other key and lands one
 *   change after another; a file that does not parse is left alone (a change
 *   then fails; reading gives the defaults).
 * - `secrets.json`: the API key and the origin it was saved for, in a file only its owner can read (0600 where
 *   the system has modes), written whole or not at all. The key is read only
 *   by the adapter's own code; `hasKey` is all that leaves it.
 *
 * Hides: the `models` value's format and secrets.json's, and their repair
 * (what is read is checked field by field, so a hand-edited or older file
 * yields defaults for what is wrong and keeps what is right), the API
 * address's policy (`checkedBaseUrl`: https anywhere, plain http only to this
 * computer), held on every path: an address read that fails it is the
 * default, one being saved that fails it is refused, so no other is ever used, serialisation of
 * the key's changes (one at a time), and that the `OPENAI_API_KEY` variable,
 * when set, is the key.
 */
import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { PROVIDER_IDS, TIERS, isModelId, type ModelChoice, type ProviderId, type Tiers } from "../../core/port";
import { NO_TIERS } from "../../core/models/tiers";
import { isObject } from "../../core/record/schema";
import { changeSettings, readSettings } from "../files/settings";
import { errnoOf, Fault } from "./fault";

export const DEFAULT_BASE_URL = "https://api.openai.com/v1";

export interface ModelSettings {
  readonly enabled: Readonly<Record<ProviderId, boolean>>;
  readonly baseUrl: string;
  readonly tiers: Tiers;
  /**
   * Whether a reply's thoughts may leave the main process for the window to show. On unless the learner turned it off.
   */
  readonly showThinking: boolean;
}

/** The plans are on (they cost nothing until signed in); an API is off until the learner turns it on. */
export const defaults = (): ModelSettings => ({
  enabled: { antigravity: true, claude: true, codex: true, openai: false },
  baseUrl: DEFAULT_BASE_URL,
  tiers: NO_TIERS,
  showThinking: true,
});

function choiceOf(x: unknown): ModelChoice | null {
  if (!isObject(x)) return null;
  const { provider, model } = x;
  const id = PROVIDER_IDS.find((p) => p === provider);
  return id && typeof model === "string" && isModelId(model.trim()) ? { provider: id, model: model.trim() } : null;
}

/** The `models` value as stored, repaired field by field. */
export function readModelSettings(stored: unknown): ModelSettings {
  const out = defaults();
  if (!isObject(stored)) return out;
  const providers = isObject(stored["providers"]) ? stored["providers"] : {};
  const enabled = { ...out.enabled };
  for (const id of PROVIDER_IDS) {
    const kept = providers[id];
    if (isObject(kept) && typeof kept["enabled"] === "boolean") enabled[id] = kept["enabled"];
  }
  const openai = providers["openai"];
  const baseUrl =
    (isObject(openai) && typeof openai["baseUrl"] === "string" && checkedBaseUrl(openai["baseUrl"])) || out.baseUrl;
  const saved = isObject(stored["tiers"]) ? stored["tiers"] : {};
  const showThinking = typeof stored["showThinking"] === "boolean" ? stored["showThinking"] : out.showThinking;
  return {
    enabled,
    baseUrl,
    tiers: { fast: choiceOf(saved["fast"]), standard: choiceOf(saved["standard"]), deep: choiceOf(saved["deep"]) },
    showThinking,
  };
}

/**
 * The settings as written under `models`: only what differs from nothing being said. An address `checkedBaseUrl`
 * refuses is never written.
 */
export function writeModelSettings(settings: ModelSettings): unknown {
  const baseUrl = checkedBaseUrl(settings.baseUrl);
  if (baseUrl === null)
    throw new Fault(
      "INVALID",
      "The address must be an https address, or http to this computer, such as https://api.openai.com/v1.",
    );
  const tiers: Record<string, ModelChoice> = {};
  for (const tier of TIERS) {
    const choice = settings.tiers[tier];
    if (choice) tiers[tier] = choice;
  }
  return {
    providers: {
      antigravity: { enabled: settings.enabled.antigravity },
      claude: { enabled: settings.enabled.claude },
      codex: { enabled: settings.enabled.codex },
      openai: { enabled: settings.enabled.openai, baseUrl },
    },
    tiers,
    showThinking: settings.showThinking,
  };
}

/** localhost, 127.0.0.0/8 and ::1 (as a URL spells it). */
function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(hostname);
}

/** The origin of an address ("https://api.openai.com"), or "" if it is not one. */
export function originOf(address: string): string {
  try {
    return new URL(address).origin;
  } catch {
    return "";
  }
}

const OPENAI_ORIGIN = "https://api.openai.com";

/**
 * `address` as the API's base address (no trailing slash), or null if it is not an http(s) address without credentials.
 */
export function checkedBaseUrl(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return null;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.hostname === "")
    return null;
  // A key must not travel in the clear: plain http only to this computer.
  if (url.protocol === "http:" && !isLoopback(url.hostname)) return null;
  url.hash = "";
  url.search = "";
  return url.toString().replace(/\/+$/, "");
}

export interface Store {
  settings(): Promise<ModelSettings>;
  /** Applies `change` to the settings and saves them; one change at a time. */
  change(change: (current: ModelSettings) => ModelSettings): Promise<ModelSettings>;
  /**
   * The OpenAI-compatible key for the API at `origin`, or null. A stored key
   * belongs to the origin it was saved for and is given to no other, so
   * pointing the address elsewhere cannot send it there; OPENAI_API_KEY from
   * the environment is for https://api.openai.com only.
   */
  key(origin: string): Promise<string | null>;
  hasKey(origin: string): Promise<boolean>;
  /** Keeps the key for `origin`; "" forgets it. */
  setKey(key: string, origin: string): Promise<void>;
}

export function createStore(device: string, env: Readonly<Record<string, string | undefined>> = {}): Store {
  const secretsFile = join(device, "secrets.json");
  let queue: Promise<unknown> = Promise.resolve();
  const serially = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run, run);
    queue = next.catch(() => undefined);
    return next;
  };

  /** The whole file as an object, `null` if it is missing, "damaged" if it does not parse. */
  async function readWhole(file: string): Promise<Record<string, unknown> | null | "damaged"> {
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch {
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      return isObject(parsed) ? parsed : "damaged";
    } catch {
      return "damaged";
    }
  }

  /** Writes `file` whole or not at all; a failure is a `Fault` naming the file, never its place on this computer. */
  async function writeWhole(file: string, value: unknown, mode: number): Promise<void> {
    const temp = join(device, `.${randomBytes(6).toString("hex")}.tmp`);
    try {
      await mkdir(device, { recursive: true });
      await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { mode });
      await chmod(temp, mode);
      await rename(temp, file);
    } catch (e) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw new Fault("FAILED", `${basename(file)} could not be saved (${errnoOf(e)}).`);
    }
  }

  return {
    async settings() {
      const whole = await readSettings(device);
      return readModelSettings(whole === "damaged" ? null : whole["models"]);
    },
    async change(change) {
      let next = defaults();
      const changed = await changeSettings(device, (whole) => {
        next = change(readModelSettings(whole["models"]));
        return { ...whole, models: writeModelSettings(next) };
      });
      if (!changed) throw new Fault("FAILED", "settings.json does not parse, so it was left alone.");
      return next;
    },
    async key(origin) {
      if (origin === "") return null;
      const whole = await readWhole(secretsFile);
      const ok = whole !== null && whole !== "damaged" && whole["openaiOrigin"] === origin;
      const kept = ok ? whole["openai"] : undefined;
      if (typeof kept === "string" && kept !== "") return kept;
      const fromEnv = env["OPENAI_API_KEY"]?.trim();
      return fromEnv && origin === OPENAI_ORIGIN ? fromEnv : null;
    },
    async hasKey(origin) {
      return (await this.key(origin)) !== null;
    },
    setKey: (key, origin) =>
      serially(async () => {
        const whole = await readWhole(secretsFile);
        if (whole === "damaged") throw new Fault("FAILED", "secrets.json does not parse, so it was left alone.");
        const next = { ...whole };
        if (key.trim() === "") {
          delete next["openai"];
          delete next["openaiOrigin"];
        } else {
          next["openai"] = key.trim();
          next["openaiOrigin"] = origin;
        }
        await writeWhole(secretsFile, next, 0o600);
      }),
  };
}
