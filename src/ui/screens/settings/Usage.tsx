/**
 * Plan usage, in Settings › Model: one row that opens the Usage popover (the
 * same one the sidebar's Usage button opens). Usage is read only when the
 * popover is open; nothing here reads it.
 */
import { Button } from "../../components/Button";
import { Card, SettingRow } from "../../components/Card";
import { UsagePopover } from "../../shell/status/UsagePanel";

export function UsageCard() {
  return (
    <Card
      sub
      title="Usage"
      help={
        "How much of each plan’s limits is used, as each provider you use reports it. Read without " +
        "sending anything to the model, when you open it."
      }
    >
      <SettingRow title="Plan usage" help="Each limit, how much of it is used, and when it resets.">
        <UsagePopover side="bottom">
          <Button variant="secondary">Show usage</Button>
        </UsagePopover>
      </SettingRow>
    </Card>
  );
}
