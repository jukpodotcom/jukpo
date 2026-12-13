// Browser-only Capacitor SQLite fallback: mounts jeep-sqlite's IndexedDB web store and persists every commit to it.
import { CapacitorSQLite } from "@capacitor-community/sqlite";
import { defineCustomElement } from "jeep-sqlite/dist/components/jeep-sqlite";
import type { CapacitorSqliteLike } from "./sql-driver";

/**
 * Returns the Capacitor SQLite plugin ready to use in a plain browser. `wasmPath` is the folder serving the
 * `sql-wasm.wasm` build that matches jeep-sqlite's bundled sql.js (see `vite.mobile.config.ts`).
 */
export async function openWebSqlite(wasmPath: string): Promise<CapacitorSqliteLike> {
  defineCustomElement();
  if (document.querySelector("jeep-sqlite") === null) {
    const element = document.createElement("jeep-sqlite");
    element.setAttribute("wasmpath", wasmPath);
    element.setAttribute("autosave", "true");
    document.body.append(element);
  }
  await customElements.whenDefined("jeep-sqlite");
  await CapacitorSQLite.initWebStore();

  const plugin = CapacitorSQLite;
  return {
    createConnection: (options) => plugin.createConnection(options),
    open: (options) => plugin.open(options),
    close: (options) => plugin.close(options),
    closeConnection: (options) => plugin.closeConnection(options),
    run: (options) => plugin.run(options),
    query: (options) => plugin.query(options),
    beginTransaction: (options) => plugin.beginTransaction(options),
    // jeep-sqlite autosaves single statements but not explicit transactions, so a commit must save the store itself.
    async commitTransaction(options) {
      const result = await plugin.commitTransaction(options);
      await plugin.saveToStore({ database: options.database });
      return result;
    },
    rollbackTransaction: (options) => plugin.rollbackTransaction(options),
  };
}
