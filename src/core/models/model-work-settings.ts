/**
 * How much model work this device runs: how many calls at once (`callsAtOnce`, 2 to 6) and whether
 * work the learner is not waiting for runs at all (`background`). Per device: kept beside the rules
 * in the device folder's rules file; models.ts reads it and holds it.
 *
 * Hides: what a well-formed setting is, and that reading never fails (a file that is missing, torn or
 * holds a field out of range is the defaults, field by field).
 *
 * What a caller may rely on: `parseWorkSettings` always answers with settings `isWorkSettings` accepts;
 * `isWorkSettings` is the one check a change must pass before it is kept.
 */

/** Per-device limits for model work. */
export interface WorkSettings {
  callsAtOnce: number;
  background: boolean;
}

export const DEFAULT_WORK_SETTINGS: WorkSettings = { callsAtOnce: 4, background: true };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isCallsAtOnce = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 2 && value <= 6;

export function isWorkSettings(value: unknown): value is WorkSettings {
  return isObject(value) && isCallsAtOnce(value["callsAtOnce"]) && typeof value["background"] === "boolean";
}

export function parseWorkSettings(text: string | null): WorkSettings {
  let value: unknown;
  try {
    value = JSON.parse(text ?? "null");
  } catch {
    value = null;
  }
  const object = isObject(value) ? value : {};
  return {
    callsAtOnce: isCallsAtOnce(object["callsAtOnce"]) ? object["callsAtOnce"] : DEFAULT_WORK_SETTINGS.callsAtOnce,
    background: typeof object["background"] === "boolean" ? object["background"] : DEFAULT_WORK_SETTINGS.background,
  };
}

export const serializeWorkSettings = (settings: WorkSettings): string => `${JSON.stringify({ format: 1, ...settings }, null, 2)}\n`;
