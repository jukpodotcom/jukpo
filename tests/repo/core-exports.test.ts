/**
 * Keeps the core's public face from widening unnoticed: `src/core/index.ts` is the only part of the core the UI may
 * import, so every name it exports is a contract. The test counts its runtime and type exports as the compiler sees
 * them and fails when either count grows past the one recorded here.
 */
import { resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

/** The counts the index was trimmed to. Lower them when an export goes; raise them only with a reason (below). */
const MOST = { values: 111, types: 103 };

const index = resolve(__dirname, "../../src/core/index.ts");

function exportCounts(): { values: number; types: number } {
  const program = ts.createProgram([index], { strict: true, noEmit: true, skipLibCheck: true });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(index);
  const module = source && checker.getSymbolAtLocation(source);
  if (!module) throw new Error(`The compiler could not read ${index}.`);
  const exported = checker.getExportsOfModule(module);
  const isValue = (s: ts.Symbol) =>
    ((s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s).flags & ts.SymbolFlags.Value) !== 0;
  const values = exported.filter(isValue).length;
  return { values, types: exported.length - values };
}

it("the core's index exports no more names than it was trimmed to", () => {
  const counts = exportCounts();
  const why =
    `src/core/index.ts exports ${counts.values} values and ${counts.types} types (at most ${MOST.values} and ` +
    `${MOST.types}). Every export is public API (APOSD rule 13, "exports are contracts"): before adding one, see ` +
    `whether the value the UI wants can be computed onto a view it already receives. If the export is still right, ` +
    `say why in the pull request and raise MOST in tests/repo/core-exports.test.ts.`;
  expect(counts.values <= MOST.values && counts.types <= MOST.types, why).toBe(true);
});
