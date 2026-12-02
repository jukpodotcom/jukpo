/**
 * Test support: waiting for work that nothing else signals. Not used by the app.
 */
/**
 * Resolves once everything the core is doing on its own has run as far as it
 * can without outside input. All core work is promise-driven (no core code
 * uses a timer; the fake port's models and files answer from promises), and a
 * promise queue is drained completely before the next macrotask, so one
 * macrotask turn is a true "nothing more can happen" point, not a guess at how
 * long work takes. Use it to check that something did not happen yet, or to
 * wait for background work that has no `idle()` of its own.
 */
export const settle = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Settles until `ok()` holds; fails the test (rather than hanging) if it never does. Takes no wall-clock time: each
 * round is one `settle`.
 */
export async function until(ok: () => boolean, rounds = 1_000): Promise<void> {
  for (let i = 0; i < rounds && !ok(); i++) await settle();
  if (!ok()) throw new Error("until: the condition never became true");
}
