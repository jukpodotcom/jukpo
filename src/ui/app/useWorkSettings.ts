/**
 * This device's model work settings (how many calls at once, and Prepare ahead), for
 * every screen that shows them: Settings › Model › Model work and the activity pill's switch. The
 * core owns the setting and its file; this hook reads it once and then hears every change, so a
 * change made in one place shows in the other at once.
 *
 * `settings` is null until the device's settings are read; `busy` is true while a change is being
 * kept; a change that fails keeps the old setting and says why in `error`.
 */
import { useEffect, useState } from "react";
import { learnerMessage, type WorkSettings } from "../../core";
import { core } from "./core";
import { useAsync } from "./useAsync";

export interface WorkSettingsHandle {
  readonly settings: WorkSettings | null;
  readonly busy: boolean;
  readonly error: string | null;
  change(next: WorkSettings): void;
}

export function useWorkSettings(): WorkSettingsHandle {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useAsync(() => core.models.work.settings(), [], {
    failed: (e) => setError(learnerMessage(e)),
  });
  useEffect(() => core.models.work.onSettings(setSettings), [setSettings]);

  const change = (next: WorkSettings) => {
    setBusy(true);
    setError(null);
    // The setting comes back through `onSettings` once it is kept.
    void core.models.work.setSettings(next).then(
      () => setBusy(false),
      (e: unknown) => {
        setError(learnerMessage(e));
        setBusy(false);
      },
    );
  };

  return { settings, busy, error, change };
}
