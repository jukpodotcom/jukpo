/**
 * The label scheme a model's reply uses for key points and wrong answers (P1, P1.W1) and the refusal for a name that
 * is not there. Hides how a label is spelled and matched; callers get the point or wrong answer, or a `ReplyError`.
 */
import type { KeyPointId } from "../ids";
import type { WrongRef } from "../record/space-teaching";
import { Refusal } from "../models/model-error";

/** The whole reply is refused, with a sentence for the learner and, if the caller recovers from it, a reason. */
export class ReplyError extends Error {
  constructor(
    message: string,
    readonly reason: string | null = null,
  ) {
    super(message);
  }

  get refusal(): Refusal {
    return new Refusal(this.message, this.reason);
  }
}

export interface PointInfo {
  readonly id: KeyPointId;
  readonly label: string;
  readonly text: string;
  /** In order: `P1.W1` is the first. A wrong option's feedback is made from their text and why. */
  readonly wrongs: readonly { readonly text: string; readonly why: string }[];
}

/** The `source` is kept so a caller never looks a key point up by position. */
export type Labelled<Source> = PointInfo & { readonly source: Source };

export function labelled<
  Source extends { id: KeyPointId; text: string; wrongs?: readonly { text: string; why: string }[] },
>(points: readonly Source[]): Labelled<Source>[] {
  return points.map((p, i) => ({ id: p.id, label: `P${i + 1}`, text: p.text, wrongs: p.wrongs ?? [], source: p }));
}

function label(value: unknown, points: readonly PointInfo[]): PointInfo {
  const text = typeof value === "string" ? value.replace(/\s+/g, "").toUpperCase() : "";
  const found = points.find((p) => p.label === text);
  if (!found)
    throw new ReplyError(
      `The model named a key point (${JSON.stringify(typeof value === "string" ? value.slice(0, 20) : value)}) that \
the idea does not have.`,
    );
  return found;
}

/** `value` may be a list or a lone string; none, or a repeat, is a refusal. */
export function labels(value: unknown, points: readonly PointInfo[]): PointInfo[] {
  const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const out: PointInfo[] = [];
  for (const item of list) {
    const found = label(item, points);
    if (!out.includes(found)) out.push(found);
  }
  if (out.length === 0) throw new ReplyError("The model left out which key point a part is about.");
  return out;
}

/** A name that is not there refuses the reply. */
export function wrongOf(value: unknown, among: readonly PointInfo[]): { ref: WrongRef; text: string; why: string } {
  const m = typeof value === "string" ? /^(P\d+)\.W(\d+)$/.exec(value.replace(/\s+/g, "").toUpperCase()) : null;
  const point = m ? among.find((p) => p.label === m[1]) : undefined;
  const index = m ? Number(m[2]) - 1 : -1;
  const wrong = point?.wrongs[index];
  if (!point || !wrong)
    throw new ReplyError(
      `The model named a wrong answer (${JSON.stringify(typeof value === "string" ? value.slice(0, 20) : value)}) that \
is not one of the key point's.`,
    );
  return { ref: { keyPoint: point.id, index }, text: wrong.text, why: wrong.why };
}
