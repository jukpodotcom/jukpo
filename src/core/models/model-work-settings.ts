/**
 * How much model work this device runs: how many calls at once (`callsAtOnce`, 2 to 6) and whether
 * Jukpo prepares ahead (`prepareAhead`: writes the next idea's lesson and questions before the learner
 * gets there; off, nothing is written until they ask). Per device: kept beside the rules in the device
 * folder's rules file; model-work.ts reads it and holds it.
 *
 * Hides: what a well-formed setting is; that reading never fails (a file that is missing, torn or
 * holds a field out of range is the defaults, field by field); and that Prepare ahead is stored under
 * the key `background` (its earlier name, kept so no file needs moving, and because the rules file's
 * `prepareAhead` is the learning rules' count of ideas prepared ahead).
 *
 * What a caller may rely on: `parseWorkSettings` always answers with settings `isWorkSettings` accepts;
 * `isWorkSettings` is the one check a change must pass before it is kept; `mergeWorkSettings` is the
 * one text written to the file, and it keeps every other key the file holds (the learning rules').
 */
import { isObject } from "../record/schema";

/** Per-device limits for model work. */
export interface WorkSettings {
  callsAtOnce: number;
  prepareAhead: boolean;
}

export const DEFAULT_WORK_SETTINGS: WorkSettings = { callsAtOnce: 4, prepareAhead: true };

/** The rules file's key for Prepare ahead. */
const PREPARE_AHEAD_KEY = "background";

const isCallsAtOnce = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 2 && value <= 6;

export function isWorkSettings(value: unknown): value is WorkSettings {
  return isObject(value) && isCallsAtOnce(value["callsAtOnce"]) && typeof value["prepareAhead"] === "boolean";
}

/** The rules file's keys: none for a file that is missing, torn or not an object. */
function keysOf(text: string | null): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text ?? "null");
  } catch {
    value = null;
  }
  return isObject(value) ? value : {};
}

export function parseWorkSettings(text: string | null): WorkSettings {
  const object = keysOf(text);
  const prepareAhead = object[PREPARE_AHEAD_KEY];
  return {
    callsAtOnce: isCallsAtOnce(object["callsAtOnce"]) ? object["callsAtOnce"] : DEFAULT_WORK_SETTINGS.callsAtOnce,
    prepareAhead: typeof prepareAhead === "boolean" ? prepareAhead : DEFAULT_WORK_SETTINGS.prepareAhead,
  };
}

/**
 * The rules file's text (`text`, null if there is none) with `settings` written over its keys, the others kept as they
 * were.
 */
export const mergeWorkSettings = (text: string | null, settings: WorkSettings): string => {
  const merged = { ...keysOf(text), callsAtOnce: settings.callsAtOnce, [PREPARE_AHEAD_KEY]: settings.prepareAhead };
  return `${JSON.stringify(merged, null, 2)}\n`;
};
