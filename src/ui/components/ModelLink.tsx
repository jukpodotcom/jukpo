/**
 * The link from a model work's failure to Settings › Model, shown beside the failure's words by
 * every screen whose work a model does (the New space page, a Space's areas, the split dialog).
 *
 * Hides: which failures Settings › Model can fix (no model chosen, a provider off, not installed,
 * signed out, needing setup); for any other it draws nothing. A caller may rely on it going to
 * Settings › Model and calling `onGo` first (to close what the link was shown in).
 */
import type { WorkError } from "../../core";
import { useWorkspace } from "../app/workspace";

/** Whether Settings › Model can fix each error: every code is listed, so a code added to the port must be decided here. */
const FIXABLE: Record<WorkError["code"], boolean> = {
  NO_MODEL: true,
  OFF: true,
  NOT_INSTALLED: true,
  SIGNED_OUT: true,
  NEEDS_SETUP: true,
  STOPPED: false,
  TIMEOUT: false,
  INVALID: false,
  FAILED: false,
  RECORD: false,
};

export function ModelLink({ error, onGo }: { error: WorkError; onGo?(): void }) {
  const ws = useWorkspace();
  if (!FIXABLE[error.code]) return null;
  return (
    <button
      type="button"
      className="text-sage-ink underline-offset-2 hover:underline"
      onClick={() => {
        onGo?.();
        ws.setSettingsSection("model");
        ws.go({ page: "settings" });
      }}
    >
      Open Settings › Model
    </button>
  );
}
