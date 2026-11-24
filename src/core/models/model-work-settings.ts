/** Per-device limits for model work. Invalid file fields fall back independently. */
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
