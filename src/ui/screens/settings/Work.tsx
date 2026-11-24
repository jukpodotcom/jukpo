/**
 * Model work, in Settings › Model: how many calls run at once on this device and whether background
 * work runs at all. What a valid setting is, and the defaults, are the core's (model-work-settings);
 * this is disabled until the device's settings are read, and a failed change keeps the old one and says why.
 */
import { useEffect, useState } from "react";
import { DEFAULT_WORK_SETTINGS, type WorkSettings } from "../../../core/models/model-work-settings";
import { Card, SettingRow } from "../../components/Card";
import { Switch } from "../../components/Controls";
import { core } from "../../app/core";

const choices = [2, 3, 4, 5, 6];

export function WorkCard() {
  const [settings, setSettings] = useState<WorkSettings>(DEFAULT_WORK_SETTINGS);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void core.models.workSettings().then(
      (value) => { if (current) { setSettings(value); setBusy(false); } },
      (e: unknown) => { if (current) setError(e instanceof Error ? e.message : String(e)); },
    );
    return () => { current = false; };
  }, []);

  const change = (next: WorkSettings) => {
    setBusy(true);
    setError(null);
    void core.models.setWorkSettings(next).then(
      () => { setSettings(next); setBusy(false); },
      (e: unknown) => { setError(e instanceof Error ? e.message : String(e)); setBusy(false); },
    );
  };

  return (
    <Card title="Model work" help="These choices apply only on this device.">
      <SettingRow title="Model calls at once" help="2 is light and frugal; 4 is recommended and balanced; 6 prepares more ahead but uses more memory and provider quota.">
        <select aria-label="Model calls at once" disabled={busy} value={settings.callsAtOnce} onChange={(e) => change({ ...settings, callsAtOnce: Number(e.target.value) })} className="h-8 rounded-control border border-edge bg-input px-2.5 text-body text-ink disabled:opacity-50">
          {choices.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </SettingRow>
      <SettingRow title="Background work" help="When on, Jukpo prepares learning material automatically. Turning it off stops queued and in-flight automatic work; calls you request directly continue.">
        <fieldset disabled={busy}><Switch label="Background work" checked={settings.background} onCheckedChange={(background) => change({ ...settings, background })} /></fieldset>
      </SettingRow>
      {error && <p role="alert" className="px-4 pb-3 text-small text-danger">{error}</p>}
    </Card>
  );
}
