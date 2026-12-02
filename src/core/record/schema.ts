/**
 * Shape checks that are also types. A `Schema<T>` is a check that narrows an
 * unknown value to `T`; `Infer` gives the type back, so an event's TypeScript
 * type and the check that guards the disk are one declaration and cannot drift.
 * `isObject` is the core's one test of a plain object, which every module that
 * reads a value it did not make (a settings file, a model's reply) uses too.
 *
 * Hides: how a value is tested. A check looks only at the fields it declares:
 * a field a newer Jukpo added is allowed, and an optional field added later
 * does not change a kind's version (see events.ts).
 */
import { isId, type Id } from "../ids";
import { isHash, type Hash } from "./sha256";
import { isPos, type Pos } from "./positions";

export interface Schema<T> {
  readonly check: (x: unknown) => x is T;
}
export type Infer<S> = S extends Schema<infer T> ? T : never;

const make = <T>(check: (x: unknown) => boolean): Schema<T> => ({ check: check as (x: unknown) => x is T });
/** A plain object: not null, not an array. */
export const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

export const str = make<string>((x) => typeof x === "string");
export const num = make<number>((x) => typeof x === "number" && Number.isFinite(x));
export const count = make<number>((x) => typeof x === "number" && Number.isSafeInteger(x) && x >= 0);
export const bool = make<boolean>((x) => typeof x === "boolean");
export const yes = make<true>((x) => x === true);
export const pos = make<Pos>(isPos);
export const hash = make<Hash>(isHash);
export const id = <P extends string>(prefix: P): Schema<Id<P>> => make((x) => isId(prefix, x));
export const lit = <T extends string>(value: T): Schema<T> => make((x) => x === value);
export const oneOf = <T extends string>(...values: readonly T[]): Schema<T> =>
  make((x) => typeof x === "string" && (values as readonly string[]).includes(x));
export const arr = <T>(item: Schema<T>): Schema<T[]> => make((x) => Array.isArray(x) && x.every(item.check));
export const pair = <A, B>(a: Schema<A>, b: Schema<B>): Schema<[A, B]> =>
  make((x) => Array.isArray(x) && x.length === 2 && a.check(x[0]) && b.check(x[1]));
export const either = <A extends Schema<unknown>[]>(...options: A): Schema<Infer<A[number]>> =>
  make((x) => options.some((o) => o.check(x)));
export const both = <A, B>(a: Schema<A>, b: Schema<B>): Schema<A & B> => make((x) => a.check(x) && b.check(x));
/** An object with these keys; each a value of this kind. */
export const rec = <K extends string, V>(key: Schema<K>, value: Schema<V>): Schema<Partial<Record<K, V>>> =>
  make((x) => isObject(x) && Object.entries(x).every(([k, v]) => key.check(k) && value.check(v)));

type Shape = Record<string, Schema<unknown>>;
type Flat<T> = { [K in keyof T]: T[K] };
type Fields<R extends Shape, O extends Shape> = Flat<
  { [K in keyof R]: Infer<R[K]> } & { [K in keyof O]?: Infer<O[K]> }
>;

/** An object with these required and these optional fields. */
export function obj<R extends Shape, O extends Shape = Record<never, never>>(
  required: R,
  optional?: O,
): Schema<Fields<R, O>> {
  const req = Object.entries(required);
  const opt = Object.entries(optional ?? {});
  return make(
    (x) =>
      isObject(x) && req.every(([k, s]) => s.check(x[k])) && opt.every(([k, s]) => x[k] === undefined || s.check(x[k])),
  );
}

/** An object whose declared fields are all optional: a set of changes. */
export const partial = <O extends Shape>(optional: O): Schema<Fields<Record<never, never>, O>> => obj({}, optional);
