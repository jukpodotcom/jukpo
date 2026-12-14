import { describe, expect, it } from "vitest";
import type { AccountCatalog, ConnectionState } from "../bridge";
import { findConnectionAlert, rearmConnectedAlerts } from "./connection-alerts.svelte";

const entry = (accountId: string, serverName: string, connection: ConnectionState): AccountCatalog => ({
  accountId,
  account: {
    serverAddress: "https://example.test",
    serverName,
    username: "ada",
    displayName: "Ada",
    role: "admin",
  },
  connection,
  spaces: [],
});

describe("connection-alerts", () => {
  it("surfaces offline and refusal alerts, suppresses dismissed states, and re-arms on reconnect", () => {
    const dismissed = new Map<string, ConnectionState>();

    expect(findConnectionAlert([entry("a1", "Home", "connected")], dismissed)).toBeUndefined();
    expect(findConnectionAlert([entry("a1", "Home", "connecting")], dismissed)).toBeUndefined();

    const offline = findConnectionAlert([entry("a1", "Home", "offline")], dismissed);
    expect(offline).toMatchObject({ accountId: "a1", state: "offline", severity: "offline", showAccounts: false });

    dismissed.set("a1", "offline");
    expect(findConnectionAlert([entry("a1", "Home", "offline")], dismissed)).toBeUndefined();

    // A different refusal state surfaces even while offline was dismissed.
    const expired = findConnectionAlert([entry("a1", "Home", "unauthorized")], dismissed);
    expect(expired).toMatchObject({ accountId: "a1", state: "unauthorized", severity: "error", showAccounts: true });

    // Reconnecting clears the dismissal so a subsequent disconnect surfaces again.
    rearmConnectedAlerts([entry("a1", "Home", "connected")], dismissed);
    expect(findConnectionAlert([entry("a1", "Home", "offline")], dismissed)).toMatchObject({
      accountId: "a1",
      state: "offline",
    });
  });
});
