/**
 * How much model work this device runs: how many calls at once (`callsAtOnce`, 2 to 6) and whether
 * Jukpo prepares ahead (`prepareAhead`: writes the next idea's lesson and questions before the learner
 * gets there; off, nothing is written until they ask). Per device: kept beside the rules in the device
 * folder's rules file; models.ts reads it and holds it.
 *
 * Hides: what a well-formed setting is; that reading never fails (a file that is missing, torn or
 * holds a field out of range is the defaults, field by field); and that Prepare ahead is stored under
 * the key `background` (its earlier name, kept so no file needs moving, and because the rules file's
 * `prepareAhead` is the learning rules' count of ideas prepared ahead).
 *
 * What a caller may rely on: `parseWorkSettings` always answers with settings `isWorkSettings` accepts;
 * `isWorkSettings` is the one check a change must pass before it is kept; `storedWorkSettings` is the
 * one shape written to the file.
 */

/** Per-device limits for model work. */
export interface WorkSettings {
  callsAtOnce: number;
  prepareAhead: boolean;
}

export const DEFAULT_WORK_SETTINGS: WorkSettings = { callsAtOnce: 4, prepareAhead: true };

/** The rules file's key for Prepare ahead. */
const PREPARE_AHEAD_KEY = "background";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isCallsAtOnce = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 2 && value <= 6;

export function isWorkSettings(value: unknown): value is WorkSettings {
  return isObject(value) && isCallsAtOnce(value["callsAtOnce"]) && typeof value["prepareAhead"] === "boolean";
}

export function parseWorkSettings(text: string | null): WorkSettings {
  let value: unknown;
  try {
    value = JSON.parse(text ?? "null");
  } catch {
    value = null;
  }
  const object = isObject(value) ? value : {};
  const prepareAhead = object[PREPARE_AHEAD_KEY];
  return {
    callsAtOnce: isCallsAtOnce(object["callsAtOnce"]) ? object["callsAtOnce"] : DEFAULT_WORK_SETTINGS.callsAtOnce,
    prepareAhead: typeof prepareAhead === "boolean" ? prepareAhead : DEFAULT_WORK_SETTINGS.prepareAhead,
  };
}

/** The settings as the rules file keeps them, to be merged over its other keys. */
export const storedWorkSettings = (settings: WorkSettings): Record<string, unknown> => ({ callsAtOnce: settings.callsAtOnce, [PREPARE_AHEAD_KEY]: settings.prepareAhead });

export const serializeWorkSettings = (settings: WorkSettings): string => `${JSON.stringify({ format: 1, ...storedWorkSettings(settings) }, null, 2)}\n`;
