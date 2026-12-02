/**
 * The card that says a model must be connected first, with the way to Settings: on the New space page, and on a Space's
 * page while no model is chosen.
 */
import { useAsync } from "../../app/useAsync";
import { Button } from "../../components/Button";
import { core } from "../../app/core";
import { useWorkspace } from "../../app/workspace";

/**
 * Whether a Standard model is chosen (null until asked). Asked when the page is shown, and again when Settings may have
 * changed it.
 */
export function useHasModel(): boolean | null {
  return useAsync(
    () =>
      core.models.settings.tiers().then(
        (t) => t.standard !== null,
        () => false,
      ),
    [],
  )[0];
}

/**
 * `stacked` (on a Space's page): a label, the words, and the button under them; otherwise (the New space page) a dot,
 * the words, and the button at the right.
 */
export function ConnectModel({ onGo, testId, stacked }: { onGo?(): void; testId?: string; stacked?: boolean }) {
  const ws = useWorkspace();
  const open = () => {
    onGo?.();
    ws.navigation.setSettingsSection("model");
    ws.navigation.go({ page: "settings" });
  };
  if (stacked)
    return (
      <div
        data-testid={testId}
        className="flex flex-col items-start gap-2.5 rounded-panel border border-line bg-card p-5 shadow-card"
      >
        <p className="text-eyebrow font-semibold uppercase tracking-wide text-soft">Connect a model first</p>
        <p className="text-body leading-[1.6] text-faint">
          Jukpo writes every explanation and question with a language model. Connect Anthropic, or anything
          OpenAI-compatible, including a model running on your own machine.
        </p>
        <Button onClick={open}>Open settings</Button>
      </div>
    );
  return (
    <div
      data-testid={testId}
      className="flex items-start gap-3 rounded-panel border border-line bg-card p-4 shadow-card"
    >
      <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber" />
      <div className="min-w-0 flex-1">
        <p className="text-body font-medium">Connect a model first</p>
        <p className="mt-1 text-small leading-[1.5] text-faint">
          Jukpo writes every explanation and question with a language model. Connect Anthropic, or anything
          OpenAI-compatible, including a model running on your own machine.
        </p>
      </div>
      <Button onClick={open}>Open settings</Button>
    </div>
  );
}
