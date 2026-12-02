/**
 * "Which model does what": the three tiers, each a model of any provider that
 * is on and available. Pure.
 *
 * Responsible for what Settings offers for a tier and how a saved choice reads.
 * The rule "a tier with no model of its own uses Standard's" is `models.ts`'s;
 * here it only decides that Fast and Deep offer "Same as Standard" first.
 *
 * Hides: that a model offered at several thinking levels is one entry with
 * levels ("Gemini 4 Neon": Low, Medium, High) rather than several models (its
 * provider says which entries are one model's levels, `ModelInfo.thinking`),
 * which level choosing the model picks (High, else the middle one), and that
 * a saved choice no provider offers any more stays visible, marked unavailable
 * once the providers have answered, so nothing changes unseen.
 */
import type { ModelChoice, ModelInfo, ProviderId, ProviderStatus, Tier, Tiers } from "../port";
import { providerMaker, providerName } from "./providers";

export const TIER_INFO: readonly { readonly id: Tier; readonly label: string; readonly hint: string }[] = [
  { id: "fast", label: "Fast", hint: "Quick reads and short notes. A small model is enough." },
  { id: "standard", label: "Standard", hint: "Questions and grading. Everyday work." },
  { id: "deep", label: "Deep", hint: "Writing lessons and examples. Your most capable model." },
];

/** Tiers with no model chosen: a first start's, and what Settings shows until the tiers are read. */
export const NO_TIERS: Tiers = { fast: null, standard: null, deep: null };

export const SAME_AS_STANDARD = "Same as Standard";
/**
 * What Standard's closed menu says with no model chosen (the error a call then fails with is models.ts's `NO_MODEL`).
 */
export const CHOOSE_A_MODEL = "Choose a model";

/** The level choosing a model picks, when its provider offers a level by this name. */
const USUAL_LEVEL = "High";

/**
 * One model in a provider's list. Choosing it picks `usual`; `levels`, lowest first, are empty for a model with no
 * thinking levels (a second, small select offers them once it is chosen).
 */
interface ModelEntry {
  readonly label: string;
  readonly usual: ModelChoice;
  readonly levels: readonly { readonly choice: ModelChoice; readonly label: string }[];
}

interface TierMenu {
  /** Whether "Same as Standard" is offered (Fast and Deep). */
  readonly same: boolean;
  /** A saved choice no provider offers now, kept first; `unavailable` once the providers have answered. */
  readonly kept: { readonly choice: ModelChoice; readonly label: string; readonly unavailable: boolean } | null;
  /**
   * Each provider that is on and available, alphabetically as given, with its models: two levels of menu, provider then
   * model.
   */
  readonly providers: readonly {
    readonly id: ProviderId;
    readonly name: string;
    readonly maker: string | null;
    readonly entries: readonly ModelEntry[];
  }[];
}

export const sameChoice = (a: ModelChoice | null, b: ModelChoice | null): boolean =>
  a === null || b === null ? a === b : a.provider === b.provider && a.model === b.model;

/** Whether `choice` is this model, at any of its levels. */
export const isModel = (entry: ModelEntry, choice: ModelChoice | null): boolean =>
  choice !== null && (sameChoice(entry.usual, choice) || entry.levels.some((l) => sameChoice(l.choice, choice)));

/** The model `choice` names, as its provider lists it now; undefined if it does not. */
const offered = (statuses: readonly ProviderStatus[] | null, choice: ModelChoice): ModelInfo | undefined =>
  statuses?.find((s) => s.id === choice.provider)?.models.find((m) => m.id === choice.model);

/**
 * A saved model as a person reads it, with its level: its name if its provider lists it, else its id with a capital
 * ("haiku" is "Haiku").
 */
export const keptName = (statuses: readonly ProviderStatus[] | null, saved: ModelChoice): string =>
  offered(statuses, saved)?.name ?? saved.model.replace(/^./, (c) => c.toUpperCase());

/** A model as the activity pill names it: "Claude Sonnet", the provider then the model. */
export const shortModel = (statuses: readonly ProviderStatus[] | null, model: ModelChoice): string =>
  `${providerName(model.provider)} ${keptName(statuses, model)}`;

/** The menu for `tier`: `statuses` is what `providers()` answered (null before it has). */
export function tierMenu(statuses: readonly ProviderStatus[] | null, tiers: Tiers, tier: Tier): TierMenu {
  const providers = (statuses ?? [])
    .filter((s) => s.enabled && s.state === "available" && s.models.length > 0)
    .map((s) => {
      // A model's levels, listed lowest first by its provider, are one entry.
      const grouped = new Map<string, { label: string; models: ModelInfo[] }>();
      for (const model of s.models) {
        const key = model.thinking?.model ?? `\u0000${model.id}`;
        const group = grouped.get(key) ?? { label: model.thinking?.model ?? model.name, models: [] };
        group.models.push(model);
        grouped.set(key, group);
      }
      const entries = [...grouped.values()].map(({ label, models }): ModelEntry => {
        const choice = (m: ModelInfo): ModelChoice => ({ provider: s.id, model: m.id });
        const [only] = models;
        if (models.length === 1 && only && !only.thinking) return { label, usual: choice(only), levels: [] };
        const middle = models[Math.floor((models.length - 1) / 2)];
        const usual = models.find((m) => m.thinking?.level === USUAL_LEVEL) ?? middle;
        if (usual === undefined) throw new Error(`The group ${label} lists no model.`);
        return {
          label,
          usual: choice(usual),
          levels: models.map((m) => ({ choice: choice(m), label: m.thinking?.level ?? m.name })),
        };
      });
      return { id: s.id, name: providerName(s.id), maker: providerMaker(s.id), entries };
    });
  const saved = tiers[tier];
  const kept =
    saved && !providers.some((p) => p.entries.some((e) => isModel(e, saved)))
      ? {
          choice: saved,
          label: `${keptName(statuses, saved)} · ${providerName(saved.provider)}`,
          unavailable: statuses !== null,
        }
      : null;
  return { same: tier !== "standard", kept, providers };
}

/**
 * The thinking levels of the model a tier has chosen, for the small select beside the menu; empty when the model has
 * none (or none is chosen).
 */
export function levelsOf(
  menu: TierMenu,
  current: ModelChoice | null,
): readonly { readonly choice: ModelChoice; readonly label: string }[] {
  for (const p of menu.providers) for (const e of p.entries) if (isModel(e, current)) return e.levels;
  return [];
}

/** What a tier's closed menu says: "Gemini 4 Neon · Antigravity", "Same as Standard", or "Choose a model". */
export function tierSummary(statuses: readonly ProviderStatus[] | null, tiers: Tiers, tier: Tier): string {
  const saved = tiers[tier];
  if (!saved) return tier === "standard" ? CHOOSE_A_MODEL : SAME_AS_STANDARD;
  // The thinking level is the second select's to show, so the menu says only the model.
  return `${offered(statuses, saved)?.thinking?.model ?? keptName(statuses, saved)} · ${providerName(saved.provider)}`;
}
