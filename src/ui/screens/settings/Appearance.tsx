/**
 * Appearance: theme, text size, content width and reduce motion. Each change is applied at once (the app sets the
 * attributes the theme reads) and remembered by the workspace.
 */
import { resolveMotion, TEXT_SIZES, THEMES, WIDTHS, WINDOW_BUTTONS } from "../../../core";
import { usePlatform } from "../../app/core";
import { useSystemReducesMotion } from "../../app/systemMotion";
import { Card, SettingRow } from "../../components/Card";
import { Segmented, Switch } from "../../components/Controls";
import { useSnapshot, useWorkspace } from "../../app/workspace";

export function Appearance() {
  const { appearance } = useSnapshot();
  const ws = useWorkspace();
  const systemReduces = useSystemReducesMotion();
  const platform = usePlatform();
  const reduced = resolveMotion(appearance.reduceMotion, systemReduces);
  const leavesNote = reduced ? " Off while Reduce motion is on." : "";
  return (
    <Card title="Appearance" help="How Jukpo looks.">
      <SettingRow title="Theme" help="System follows your computer.">
        <Segmented
          label="Theme"
          value={appearance.theme}
          onChange={(theme) => ws.setAppearance({ theme })}
          choices={THEMES}
        />
      </SettingRow>
      <SettingRow title="Text size">
        <Segmented
          label="Text size"
          value={appearance.textSize}
          onChange={(textSize) => ws.setAppearance({ textSize })}
          choices={TEXT_SIZES}
        />
      </SettingRow>
      <SettingRow title="Content width" help="How wide a page's text runs.">
        <Segmented
          label="Content width"
          value={appearance.width}
          onChange={(width) => ws.setAppearance({ width })}
          choices={WIDTHS}
        />
      </SettingRow>
      <SettingRow
        title="Reduce motion"
        help="No transitions or animation anywhere. Until you choose, your computer’s own setting is followed."
      >
        <Switch
          label="Reduce motion"
          checked={resolveMotion(appearance.reduceMotion, systemReduces)}
          onCheckedChange={(reduceMotion) => ws.setAppearance({ reduceMotion })}
        />
      </SettingRow>
      <SettingRow
        title="Model activity"
        help={
          "A small pill at the foot of the page says what the model is doing, and is quiet when " +
          "nothing runs; click it for everything running, waiting and just finished."
        }
      >
        <Switch
          label="Show the model’s activity"
          checked={appearance.activityPill}
          onCheckedChange={(activityPill) => ws.setAppearance({ activityPill })}
        />
      </SettingRow>
      <SettingRow
        title="Falling leaves"
        help={`A few leaves fall in the activity bar when work finishes.${leavesNote}`}
      >
        <Switch
          label="Falling leaves"
          checked={appearance.leaves}
          onCheckedChange={(leaves) => ws.setAppearance({ leaves })}
        />
      </SettingRow>
      {platform === "linux" && (
        <SettingRow
          title="Window buttons"
          help={
            "Who draws the minimise, maximise and close buttons. “System” leaves them to your desktop, " +
            "which some don’t draw; “Jukpo’s own” puts them in a bar at the top of the window. Takes " +
            "effect the next time Jukpo starts."
          }
        >
          <Segmented
            label="Window buttons"
            value={appearance.windowButtons}
            onChange={(windowButtons) => ws.setAppearance({ windowButtons })}
            choices={WINDOW_BUTTONS}
          />
        </SettingRow>
      )}
    </Card>
  );
}
