/**
 * This device's model work settings (how many calls at once, and whether background work runs), for
 * every screen that shows them: Settings › Model › Model work and the activity pill's switch. The
 * core owns the setting and its file; this hook reads it once and then hears every change, so a
 * change made in one place shows in the other at once.
 *
 * `settings` is null until the device's settings are read; `busy` is true while a change is being
 * kept; a change that fails keeps the old setting and says why in `error`.
 */
import { useEffect, useState } from "react";
import type { WorkSettings } from "../../core";
import { core } from "./core";

export interface WorkSettingsHandle {
  readonly settings: WorkSettings | null;
  readonly busy: boolean;
  readonly error: string | null;
  change(next: WorkSettings): void;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function useWorkSettings(): WorkSettingsHandle {
  const [settings, setSettings] = useState<WorkSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    const stop = core.models.onWorkSettings((value) => current && setSettings(value));
    void core.models.workSettings().then(
      (value) => current && setSettings(value),
      (e: unknown) => current && setError(message(e)),
    );
    return () => {
      current = false;
      stop();
    };
  }, []);

  const change = (next: WorkSettings) => {
    setBusy(true);
    setError(null);
    // The setting comes back through `onWorkSettings` once it is kept.
    void core.models.setWorkSettings(next).then(
      () => setBusy(false),
      (e: unknown) => {
        setError(message(e));
        setBusy(false);
      },
    );
  };

  return { settings, busy, error, change };
}
