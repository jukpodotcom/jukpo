/**
 * The link from a model work's failure to Settings › Model, shown beside the failure's words by
 * every screen whose work a model does (the New space page, a Space's areas, the split dialog).
 *
 * Shown only for a failure Settings › Model can fix (the core's `fixedInSettings`); for any other it draws nothing. A
 * caller may rely on it going to Settings › Model and calling `onGo` first (to close what the link was shown in).
 */
import { fixedInSettings, type WorkError } from "../../core";
import { useWorkspace } from "../app/workspace";

export function ModelLink({ error, onGo }: { error: WorkError; onGo?(): void }) {
  const ws = useWorkspace();
  if (!fixedInSettings(error.code)) return null;
  return (
    <button
      type="button"
      className="text-sage-ink underline-offset-2 hover:underline"
      onClick={() => {
        onGo?.();
        ws.navigation.setSettingsSection("model");
        ws.navigation.go({ page: "settings" });
      }}
    >
      Open Settings › Model
    </button>
  );
}
