/**
 * Model work, in Settings › Model: how many calls run at once on this device and whether Jukpo
 * prepares ahead (`PREPARE_AHEAD`'s words, which the activity pill's switch uses too). What a valid setting is, and the
 * defaults, are the core's (model-work-settings);
 * reading it and hearing changes made elsewhere (the activity pill's switch) is `useWorkSettings`.
 * This is disabled until the device's settings are read, and a failed change keeps the old one and says why.
 */
import { DEFAULT_WORK_SETTINGS } from "../../../core";
import { Card, SettingRow } from "../../components/Card";
import { Switch } from "../../components/Controls";
import { useWorkSettings } from "../../app/useWorkSettings";
import { PREPARE_AHEAD } from "../../app/words";

const choices = [2, 3, 4, 5, 6];

export function WorkCard() {
  const work = useWorkSettings();
  const settings = work.settings ?? DEFAULT_WORK_SETTINGS;
  const busy = work.busy || work.settings === null;
  const change = work.change;

  return (
    <Card title="Model work" help="These choices apply only on this device.">
      <SettingRow
        title="Model calls at once"
        help={
          "2 is light and frugal; 4 is recommended and balanced; 6 prepares more ahead but uses more " +
          "memory and provider quota."
        }
      >
        <select
          aria-label="Model calls at once"
          disabled={busy}
          value={settings.callsAtOnce}
          onChange={(e) => change({ ...settings, callsAtOnce: Number(e.target.value) })}
          className="h-8 rounded-control border border-edge bg-input px-2.5 text-body text-ink disabled:opacity-50"
        >
          {choices.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </SettingRow>
      <SettingRow title={PREPARE_AHEAD.title} help={PREPARE_AHEAD.help}>
        <fieldset disabled={busy}>
          <Switch
            label={PREPARE_AHEAD.title}
            checked={settings.prepareAhead}
            onCheckedChange={(prepareAhead) => change({ ...settings, prepareAhead })}
          />
        </fieldset>
      </SettingRow>
      {work.error && (
        <p role="alert" className="px-4 pb-3 text-small text-danger">
          {work.error}
        </p>
      )}
    </Card>
  );
}
