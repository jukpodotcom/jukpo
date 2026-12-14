// Shared display formatting for workspace views: relative edit timestamps, Space role labels, and connection status copy.
import type { ConnectionState, SpaceRole } from "../bridge";

export const roleLabels: Record<SpaceRole, string> = {
  owner: "Owner",
  editor: "Editor",
  reader: "Reader",
};

export type ConnectionPresentation = {
  tone: "ok" | "pending" | "error";
  statusLabel: string;
  banner?: {
    message: string;
    severity: "offline" | "error";
    showAccounts: boolean;
  };
};

export function describeConnection(state: ConnectionState, serverName: string): ConnectionPresentation {
  switch (state) {
    case "connected":
      return { tone: "ok", statusLabel: `Connected to ${serverName}` };
    case "connecting":
      return { tone: "pending", statusLabel: `Connecting to ${serverName}…` };
    case "offline":
      return {
        tone: "error",
        statusLabel: "Offline — changes will sync when reconnected",
        banner: {
          message: `Offline — unable to reach ${serverName}. Changes will sync when reconnected.`,
          severity: "offline",
          showAccounts: false,
        },
      };
    case "unauthorized":
      return {
        tone: "error",
        statusLabel: "Session expired — log in again to sync",
        banner: {
          message: `Session expired on ${serverName} — log in again to sync.`,
          severity: "error",
          showAccounts: true,
        },
      };
    case "app-too-old":
      return {
        tone: "error",
        statusLabel: "Update required — this app version is too old to sync",
        banner: {
          message: `Update required — this app version is too old to sync with ${serverName}.`,
          severity: "error",
          showAccounts: false,
        },
      };
    case "server-too-old":
      return {
        tone: "error",
        statusLabel: `${serverName} needs an update to sync with this app`,
        banner: {
          message: `${serverName} needs an update to sync with this app.`,
          severity: "error",
          showAccounts: false,
        },
      };
    case "disabled":
      return {
        tone: "error",
        statusLabel: `Account disabled on ${serverName}`,
        banner: {
          message: `Your account is disabled on ${serverName}.`,
          severity: "error",
          showAccounts: false,
        },
      };
    case "deleted":
      return {
        tone: "error",
        statusLabel: `Account removed from ${serverName}`,
        banner: {
          message: `Your account was removed from ${serverName}.`,
          severity: "error",
          showAccounts: true,
        },
      };
  }
}

export function formatEdited(timestamp: number, current: number): string {
  const deltaSeconds = Math.max(0, Math.floor((current - timestamp) / 1000));
  if (deltaSeconds < 60) return "Just now";
  const minutes = Math.floor(deltaSeconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
