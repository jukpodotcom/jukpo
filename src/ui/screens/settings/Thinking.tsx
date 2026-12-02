/**
 * Whether the model's thinking may be shown while it works: one switch, per device, on unless turned off. The button
 * that shows it lives by each wait.
 */
import { useState } from "react";
import { Card, SettingRow } from "../../components/Card";
import { Switch } from "../../components/Controls";
import { learnerMessage } from "../../../core";
import { modelSettings } from "../../app/core";
import { useAsync } from "../../app/useAsync";

export function ThinkingCard() {
  const [shown, setOn] = useAsync(() => modelSettings.showThinking(), []);
  const on = shown ?? true;
  const [error, setError] = useState<string | null>(null);
  const change = (next: boolean) => {
    setOn(next);
    setError(null);
    modelSettings.setShowThinking(next).catch((e: unknown) => {
      setOn(!next);
      setError(learnerMessage(e));
    });
  };
  return (
    <Card title="Thinking" help="What the model thinks while it works, which some models share.">
      <SettingRow
        title="Show the model’s thinking"
        help={
          "Adds a quiet “Show thinking” button beside a wait, such as while a lesson is written. The " +
          "thinking is shown as it comes and never kept. Never shown while questions are written. Off " +
          "removes the button, and the thinking is not even sent to the window."
        }
      >
        <Switch label="Show the model’s thinking" checked={on} onCheckedChange={change} />
      </SettingRow>
      {error && (
        <p role="alert" className="px-4 pb-3 text-small text-danger">
          {error}
        </p>
      )}
    </Card>
  );
}
