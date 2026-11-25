/**
 * Where to reopen: how Jukpo finds itself again at launch, as pure functions over what this device
 * kept. Two device files, both per device and never synced: `window.json` (the window's size,
 * place and maximised or full-screen state) and `where.json` (the page last open and, on an idea's
 * page, the step the learner was at).
 *
 * Hides: that both files read as "nothing remembered" when missing, torn or from a newer Jukpo,
 * field by field; that a window is only put where a screen can show it (a place that is off every
 * screen, or on a screen that is gone, is the system's own placing, and a size is brought within
 * the screen and above a floor); that a platform that does not let an app place its windows
 * (Wayland) keeps size and state but not position; that a route whose Space, area or idea is gone
 * (deleted, split, merged) lands on its nearest live parent, never on an error; and that a step
 * left more than `rules.reopenHours` ago is not resumed, the idea opens at its head.
 *
 * What a caller may rely on:
 * - nothing here reads or writes the record: a landing is a place to show, and showing it asks
 *   nothing and answers nothing (the caller must not count it as a read, an answer or an attempt);
 * - `landing` never returns a route that does not exist: at worst Home;
 * - the step to resume is `null` unless the route is the idea it was left on, it is recent, and
 *   it is a step that can be resumed.
 */
import { isId, type AreaId, type QuestionId, type SpaceId } from "../ids";
import type { Route, SettingsSection } from "./route";

// ---- the window ----------------------------------------------------------------------------

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The window as it was left: the size and place it has when not maximised or full screen, and which of those it was in. */
export interface WindowState extends Rect {
  readonly maximized: boolean;
  readonly fullscreen: boolean;
}

/** What a new window is made with. `at` is null when the system places it (centred where it can be, else wherever the compositor chooses). */
export interface WindowStart {
  readonly width: number;
  readonly height: number;
  readonly at: { readonly x: number; readonly y: number } | null;
  readonly maximized: boolean;
  readonly fullscreen: boolean;
}

export const WINDOW_DEFAULT = { width: 960, height: 640 } as const;
/** The smallest window a stored size can bring back: a damaged file cannot make a window that cannot be used. */
export const WINDOW_MIN = { width: 480, height: 360 } as const;
/** How much of a stored window must be on a screen for its place to be kept: enough to find and drag it. */
export const WINDOW_VISIBLE = { width: 120, height: 60 } as const;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const whole = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const json = (text: string | null): unknown => {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return null;
  }
};

/** The window file's text as a state, or null if it holds no usable size. */
export function parseWindow(text: string | null): WindowState | null {
  const o = json(text);
  if (!isObject(o) || !whole(o["width"]) || !whole(o["height"]) || !whole(o["x"]) || !whole(o["y"])) return null;
  return {
    x: Math.round(o["x"]),
    y: Math.round(o["y"]),
    width: Math.round(o["width"]),
    height: Math.round(o["height"]),
    maximized: o["maximized"] === true,
    fullscreen: o["fullscreen"] === true,
  };
}

export const serializeWindow = (w: WindowState): string => `${JSON.stringify({ format: 1, ...w }, null, 2)}\n`;

const overlap = (a: Rect, b: Rect): { width: number; height: number } => ({
  width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
});

/**
 * The window to open. `screens` are the work areas of the screens there are now, the primary first;
 * `canPlace` is whether the platform lets an app choose where its window goes (Wayland does not).
 */
export function windowToStart(saved: WindowState | null, screens: readonly Rect[], canPlace: boolean): WindowStart {
  const primary = screens[0];
  if (!saved) return { ...WINDOW_DEFAULT, at: null, maximized: false, fullscreen: false };
  // Never larger than the screen it will be on, never smaller than the floor.
  const fit = (size: number, floor: number, room: number | undefined) => Math.max(floor, Math.min(size, room ?? size));
  const onScreen = canPlace ? screens.find((s) => overlap(saved, s).width >= WINDOW_VISIBLE.width && overlap(saved, s).height >= WINDOW_VISIBLE.height && saved.y >= s.y - 1) : undefined;
  const room = onScreen ?? primary;
  const width = fit(saved.width, WINDOW_MIN.width, room?.width);
  const height = fit(saved.height, WINDOW_MIN.height, room?.height);
  let at: WindowStart["at"] = null;
  if (canPlace && onScreen) at = { x: saved.x, y: saved.y };
  // A place that cannot be shown: centred on the primary screen.
  else if (canPlace && primary) at = { x: Math.round(primary.x + (primary.width - width) / 2), y: Math.round(primary.y + (primary.height - height) / 2) };
  return { width, height, at, maximized: saved.maximized, fullscreen: saved.fullscreen };
}

// ---- the page ------------------------------------------------------------------------------

/** What an idea's page was showing: the lesson at its card, or one question. Anything else is the head. */
export type Step = { readonly kind: "card" } | { readonly kind: "question"; readonly question: QuestionId };

/** A sitting that was under way: the Space and whether it was "Revisits only". */
export interface SittingWas {
  readonly revisitsOnly: boolean;
}

export interface Where {
  readonly route: Route;
  /** Which Settings section was open (only said for the Settings route). */
  readonly settings: SettingsSection;
  /** The idea's area, for an idea route: where it falls back to if the idea has gone. */
  readonly area: AreaId | null;
  readonly step: Step | null;
  readonly sitting: SittingWas | null;
  /** When this was last true (ms): the window's closing sets it again. */
  readonly at: number;
}

export const NOWHERE: Where = { route: { page: "home" }, settings: "appearance", area: null, step: null, sitting: null, at: 0 };

const SECTIONS: readonly SettingsSection[] = ["appearance", "model", "storage", "about"];
const idOf = <P extends string>(x: unknown, prefix: P): `${P}_${string}` | null => (isId(prefix, x) ? x : null);

function parseRoute(raw: unknown): Route {
  if (!isObject(raw)) return { page: "home" };
  const space = idOf(raw["space"], "s");
  const area = idOf(raw["area"], "a");
  const idea = idOf(raw["idea"], "i");
  switch (raw["page"]) {
    case "settings":
      return { page: "settings" };
    case "archive":
      return { page: "archive" };
    case "space":
      return space ? { page: "space", space, ...(area ? { area } : {}), ...(idea ? { idea } : {}) } : { page: "home" };
    case "idea":
      return space && idea ? { page: "idea", space, idea } : space ? { page: "space", space } : { page: "home" };
    case "sitting":
      return space ? { page: "sitting", space } : { page: "home" };
    // History is not reopened: the page it was opened from is (its filter was for that visit).
    case "history":
      return space ? { page: "space", space } : { page: "home" };
    default:
      return { page: "home" };
  }
}

/** The where file's text as a place; anything not well-formed is left out, field by field. */
export function parseWhere(text: string | null): Where {
  const o = json(text);
  if (!isObject(o)) return NOWHERE;
  const route = parseRoute(o["route"]);
  const settings = SECTIONS.find((s) => s === o["settings"]) ?? NOWHERE.settings;
  const step = isObject(o["step"]) ? o["step"] : null;
  const question = step ? idOf(step["question"], "q") : null;
  return {
    route,
    settings,
    area: route.page === "idea" ? idOf(o["area"], "a") : null,
    step: route.page !== "idea" || !step ? null : step["kind"] === "card" ? { kind: "card" } : step["kind"] === "question" && question ? { kind: "question", question } : null,
    sitting: route.page === "sitting" && isObject(o["sitting"]) ? { revisitsOnly: o["sitting"]["revisitsOnly"] === true } : route.page === "sitting" ? { revisitsOnly: false } : null,
    at: whole(o["at"]) ? o["at"] : 0,
  };
}

export const serializeWhere = (w: Where): string => `${JSON.stringify({ format: 1, route: w.route, settings: w.settings, area: w.area, step: w.step, sitting: w.sitting, at: w.at }, null, 2)}\n`;

/** What the page being left shows of the idea session: only what decides a step. */
export interface Showing {
  readonly kind: string;
  readonly ask?: { readonly stage: string; readonly question: { readonly id: QuestionId } } | null;
}

/**
 * The step an idea's page is at, as far as it can be resumed: a lesson card, or a question not yet
 * answered. A question that was answered, the head, the opener, "I already know this" and the
 * rest open at the head.
 */
export function stepOf(showing: Showing | null): Step | null {
  if (!showing) return null;
  const asking = showing.ask && showing.ask.stage === "asking" ? showing.ask.question.id : null;
  // A card's own quick check is the card's: the lesson resumes at the card, which shows its check.
  if (showing.kind === "card") return { kind: "card" };
  if ((showing.kind === "practice" || showing.kind === "explain") && asking) return { kind: "question", question: asking };
  return null;
}

/** What is there to land on: for each live Space, its areas and their ideas (null: the Space is gone). */
export type Known = (space: SpaceId) => { readonly areas: readonly { readonly id: string; readonly ideas: readonly string[] }[] } | null;

export type Landing =
  | { readonly kind: "go"; readonly route: Route; readonly settings: SettingsSection; readonly step: Step | null }
  /** A sitting to start again (it was recent). */
  | { readonly kind: "sitting"; readonly space: SpaceId; readonly revisitsOnly: boolean }
  /** A sitting that ended with the window: its Space, and the words to say. */
  | { readonly kind: "ended"; readonly space: SpaceId };

/**
 * Where to land. `hours` is how long a step stays resumable (`rules.reopenHours`), `now` is the
 * clock's. A stale id falls to the nearest live parent: idea → its area → its Space → Home.
 */
export function landing(where: Where, known: Known, now: number, hours: number): Landing {
  const recent = now - where.at <= hours * 3_600_000;
  const home: Landing = { kind: "go", route: { page: "home" }, settings: where.settings, step: null };
  // History lands on the page it was opened from (parseRoute already says so; a route given here directly is read alike).
  const r: Route = where.route.page === "history" ? (where.route.space ? { page: "space", space: where.route.space } : { page: "home" }) : where.route;
  if (r.page === "home") return home;
  if (r.page === "settings" || r.page === "archive") return { kind: "go", route: r, settings: where.settings, step: null };
  const space = known(r.space);
  if (!space) return home;
  const here = (route: Route, step: Step | null = null): Landing => ({ kind: "go", route, settings: where.settings, step });
  if (r.page === "sitting") return recent ? { kind: "sitting", space: r.space, revisitsOnly: where.sitting?.revisitsOnly ?? false } : { kind: "ended", space: r.space };
  const area = (id: string | null | undefined) => (id && space.areas.some((a) => a.id === id) ? (id as AreaId) : null);
  const hasIdea = (id: string) => space.areas.some((a) => a.ideas.includes(id));
  if (r.page === "idea") {
    if (hasIdea(r.idea)) return here(r, recent ? where.step : null);
    const a = area(where.area);
    return here(a ? { page: "space", space: r.space, area: a } : { page: "space", space: r.space });
  }
  // A Space's page: what it names that is gone is dropped.
  const a = area(r.area);
  const idea = r.idea && hasIdea(r.idea) ? r.idea : null;
  return here({ page: "space", space: r.space, ...(a ? { area: a } : {}), ...(idea ? { idea } : {}) });
}
