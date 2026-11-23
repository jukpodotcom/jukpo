/** Appearance: theme, text size, content width and reduce motion. Each change is applied at once (the app sets the attributes the theme reads) and remembered by the workspace. */
import { TEXT_SIZES, THEMES, WIDTHS } from "../../core";
import { Card, SettingRow } from "../components/Card";
import { Segmented, Switch } from "../components/Controls";
import { useSnapshot, useWorkspace } from "../workspace";

export function Appearance() {
  const { appearance } = useSnapshot();
  const ws = useWorkspace();
  return (
    <Card title="Appearance">
      <SettingRow title="Theme" help="System follows your computer.">
        <Segmented label="Theme" value={appearance.theme} onChange={(theme) => ws.setAppearance({ theme })} choices={THEMES} />
      </SettingRow>
      <SettingRow title="Text size">
        <Segmented label="Text size" value={appearance.textSize} onChange={(textSize) => ws.setAppearance({ textSize })} choices={TEXT_SIZES} />
      </SettingRow>
      <SettingRow title="Content width" help="How wide a page's text runs.">
        <Segmented label="Content width" value={appearance.width} onChange={(width) => ws.setAppearance({ width })} choices={WIDTHS} />
      </SettingRow>
      <SettingRow title="Reduce motion" help="No transitions or animation anywhere.">
        <Switch label="Reduce motion" checked={appearance.reduceMotion} onCheckedChange={(reduceMotion) => ws.setAppearance({ reduceMotion })} />
      </SettingRow>
    </Card>
  );
}
