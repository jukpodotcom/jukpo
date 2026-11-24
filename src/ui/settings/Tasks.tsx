/**
 * Customize by task: every task the app asks a model to do, grouped, each
 * with where it runs and a menu to move it to another tier or a model of its
 * own, and an editor for its instructions. What the rows say, what the menus
 * offer and what is saved are the core's (customize.ts, models.ts); this file
 * only lays them out and keeps what is being typed.
 *
 * The editor shows the instructions to edit, the default beside them on
 * request, and below them the fixed contract the app relies on, read-only.
 * A model change is saved at once (like the tiers); instructions are saved
 * with Save, and each has its own Reset to default. Reset all asks first.
 */
import { useCallback, useEffect, useState } from "react";
import {
  MAX_INSTRUCTIONS,
  chosenKey,
  countLine,
  taskInfo,
  taskModelMenu,
  taskRows,
  type ProviderStatus,
  type TaskId,
  type TaskModel,
  type TaskRow,
  type TaskSettings,
  type Tiers,
} from "../../core";
import { Button } from "../components/Button";
import { Card, SettingRow } from "../components/Card";
import { SelectButton, TextArea } from "../components/Controls";
import { Dialog } from "../components/Dialog";
import { DropdownMenu } from "../components/Menu";
import { cx } from "../components/cx";
import { core, workspace } from "../core";

const NONE: Tiers = { fast: null, standard: null, deep: null };
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The tiers and the task settings, read again after every change here and whenever `version` (a tier changed above) moves. */
function useTasks(version: number) {
  const [tiers, setTiers] = useState<Tiers>(NONE);
  const [settings, setSettings] = useState<TaskSettings>({});
  const [error, setError] = useState<string | null>(null);
  const read = () => Promise.all([core.models.tiers(), core.models.taskSettings()]);
  const reload = useCallback(async () => {
    const [t, s] = await read();
    setTiers(t);
    setSettings(s);
  }, []);
  useEffect(() => {
    let current = true;
    void read().then(
      ([t, s]) => current && (setTiers(t), setSettings(s)),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [version]);
  const run = useCallback(
    async (change: () => Promise<void>) => {
      setError(null);
      try {
        await change();
      } catch (e) {
        setError(messageOf(e));
      }
      await reload().catch(() => undefined);
    },
    [reload],
  );
  return { tiers, settings, error, run };
}

export function TasksCard({ statuses, version }: { statuses: readonly ProviderStatus[] | null; version: number }) {
  const { tiers, settings, error, run } = useTasks(version);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<TaskId | null>(null);
  const [confirming, setConfirming] = useState(false);
  const changed = Object.keys(settings).length;
  const groups = taskRows(statuses, tiers, settings);
  return (
    <div>
      <Card sub title="By task" help="Each task runs on its workload’s model with its own instructions, unless you change it here.">
        <SettingRow
          title="Customize by task"
          id="customize-by-task"
          help={changed === 0 ? "Move a single task to another tier or model, or change what it is told." : `${changed} ${changed === 1 ? "task is" : "tasks are"} changed on this device.`}
        >
          {changed > 0 && (
            <Button variant="quiet" onClick={() => setConfirming(true)}>
              Reset all
            </Button>
          )}
          <Button aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? "Done" : "Customize"}
          </Button>
        </SettingRow>
        {open && (
          <div data-testid="task-list" className="pb-2">
            <p className="px-4 pb-1 pt-3.5 text-small text-faint">Each task runs on the tier shown unless you choose another tier or a model for it. Its instructions say how it teaches; what the app needs back stays fixed.</p>
            {groups.map((g) => (
              <section key={g.group} aria-label={g.label} className="pt-3">
                <h4 className="px-4 pb-1 text-eyebrow font-semibold uppercase tracking-wide text-faint">{g.label}</h4>
                {g.rows.map((row) => (
                  <TaskLine key={row.task.id} row={row} statuses={statuses} tiers={tiers} settings={settings} onModel={(m) => void run(() => core.models.setTaskModel(row.task.id, m))} onEdit={() => setEditing(row.task.id)} />
                ))}
              </section>
            ))}
          </div>
        )}
        {error && (
          <div role="alert" className="px-4 py-3 text-body text-danger">
            {error}
          </div>
        )}
      </Card>
      {editing && <TaskEditor task={editing} custom={settings[editing]?.instructions ?? null} onClose={() => setEditing(null)} onSave={(text) => run(() => core.models.setTaskInstructions(editing, text))} />}
      <Dialog open={confirming} onOpenChange={setConfirming} title="Reset every task?" subtitle="Each task goes back to its tier and its default instructions." done="Close" className="w-[440px] max-w-[calc(100vw-2rem)]">
        <p className="text-body text-soft">The models you chose for single tasks and every instruction you wrote are forgotten on this device. The tiers above stay as they are.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button autoFocus onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void run(() => core.models.resetTasks()).then(() => setConfirming(false))}>
            Reset all
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

function Changed() {
  return <span className="rounded-chip border border-line px-1.5 text-tiny text-faint">Changed</span>;
}

function TaskLine({ row, statuses, tiers, settings, onModel, onEdit }: { row: TaskRow; statuses: readonly ProviderStatus[] | null; tiers: Tiers; settings: TaskSettings; onModel(model: TaskModel | null): void; onEdit(): void }) {
  const { task } = row;
  const menu = taskModelMenu(statuses, tiers, task.id);
  const all = [...menu.tiers, ...menu.providers.flatMap((p) => p.choices)];
  return (
    <div data-task={task.id} className="flex items-center gap-4 px-4 py-2">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-body font-medium">{task.name}</span>
          {(row.modelChanged || row.instructionsChanged) && <Changed />}
        </div>
        <div className="text-tiny text-faint">{task.line}</div>
        <div data-testid="runs-on" className="text-tiny text-soft">
          {row.runsOn}
          {row.instructionsChanged && " · your instructions"}
        </div>
        {row.warning && (
          <div role="note" className="mt-0.5 text-tiny text-amber">
            {row.warning}
          </div>
        )}
      </div>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <SelectButton short className="w-[200px]" aria-label={`${task.name}: model`}>
            {row.choice}
          </SelectButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          <DropdownMenu.RadioGroup value={chosenKey(settings, task.id)} onValueChange={(key) => onModel(all.find((c) => c.key === key)?.value ?? null)}>
            {menu.tiers.map((c) => (
              <DropdownMenu.RadioItem key={c.key} value={c.key}>
                {c.label}
              </DropdownMenu.RadioItem>
            ))}
            {menu.providers.length > 0 && <DropdownMenu.Separator />}
            {menu.providers.map((p) => (
              <DropdownMenu.Sub key={p.id}>
                <DropdownMenu.SubTrigger>{p.name}</DropdownMenu.SubTrigger>
                <DropdownMenu.SubContent>
                  {p.choices.map((c) => (
                    <DropdownMenu.RadioItem key={c.key} value={c.key}>
                      {c.label}
                    </DropdownMenu.RadioItem>
                  ))}
                </DropdownMenu.SubContent>
              </DropdownMenu.Sub>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      <Button variant="quiet" aria-label={`${task.name}: instructions`} onClick={onEdit}>
        Instructions
      </Button>
    </div>
  );
}

/** A labelled block of prompt text: the eyebrow, then the text in Geist Mono, read-only. */
function Fixed({ label, text, testId }: { label: string; text: string; testId: string }) {
  return (
    <div>
      <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">{label}</p>
      <pre data-testid={testId} className="mt-1.5 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-control border border-line bg-recessed px-2.5 py-2 font-mono text-small text-soft">
        {text}
      </pre>
    </div>
  );
}

function TaskEditor({ task, custom, onClose, onSave }: { task: TaskId; custom: string | null; onClose(): void; onSave(text: string | null): Promise<void> }) {
  const info = taskInfo(task);
  const saved = custom ?? info.prompt.instructions;
  const [text, setText] = useState(saved);
  const [showDefault, setShowDefault] = useState(false);
  const dirty = text !== saved;
  const isDefault = text === info.prompt.instructions;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={info.name} subtitle={info.line} done={null} className="flex max-h-[calc(100vh-3rem)] w-[760px] max-w-[calc(100vw-2rem)] flex-col">
      <div data-testid="task-editor" className="-mx-5 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5">
        <p className="text-small text-faint">
          Say how this task should teach: its role, style, tone and what to emphasise. Custom instructions can make replies worse; the app still checks every reply, and if replies keep failing those checks it will say your instructions may be why. They are kept on this device and sent only to the model that answers this task.
        </p>
        <div>
          <div className="flex items-center gap-2">
            <label htmlFor="task-instructions" className="text-eyebrow font-semibold uppercase tracking-wide text-faint">
              Instructions
            </label>
            {custom !== null && <Changed />}
            <span className="flex-1" />
            <Button variant="quiet" aria-pressed={showDefault} onClick={() => setShowDefault((s) => !s)}>
              {showDefault ? "Hide the default" : "Show the default"}
            </Button>
            <span data-testid="instructions-count" className={cx("text-tiny tabular-nums", text.length >= MAX_INSTRUCTIONS ? "text-amber" : "text-faint")}>
              {countLine(text)}
            </span>
          </div>
          <TextArea id="task-instructions" data-autofocus spellCheck={false} maxLength={MAX_INSTRUCTIONS} value={text} onChange={(e) => setText(e.target.value)} className="mt-1.5 h-64 resize-y font-mono text-small" />
        </div>
        {showDefault && <Fixed label="Default instructions" text={info.prompt.instructions} testId="default-instructions" />}
        <Fixed label="Fixed: the app relies on this" text={info.prompt.contract} testId="fixed-contract" />
      </div>
      <div className="mt-4 flex items-center gap-2">
        <Button
          variant="quiet"
          disabled={custom === null && isDefault}
          onClick={() => {
            setText(info.prompt.instructions);
            void onSave(null);
          }}
        >
          Reset to default
        </Button>
        <span className="flex-1" />
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!dirty} onClick={() => void onSave(isDefault ? null : text).then(onClose)}>
          Save
        </Button>
      </div>
    </Dialog>
  );
}

/**
 * Said once a task's replies keep failing the app's checks since its instructions were changed: what may be why, and the way
 * back (reset them, or open the list). Shown over any page, as the workspace's own notices are.
 */
export function CustomFailingNotice() {
  const [task, setTask] = useState<TaskId | null>(null);
  useEffect(() => core.models.onCustomFailing(setTask), []);
  if (!task) return null;
  const { name } = taskInfo(task);
  return (
    <div role="alert" data-testid="custom-failing" className="fixed bottom-4 right-4 z-30 flex max-w-md flex-col gap-2 rounded-panel border border-line bg-card p-3 text-body shadow-float">
      <p>
        <span className="font-medium">“{name}” keeps failing.</span> <span className="text-soft">Its replies keep failing the app’s checks since its instructions were changed; your instructions may be why.</span>
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="quiet" onClick={() => setTask(null)}>
          Dismiss
        </Button>
        <Button
          variant="quiet"
          onClick={() => {
            workspace.setSettingsSection("model");
            workspace.go({ page: "settings" });
            setTask(null);
          }}
        >
          Open Customize by task
        </Button>
        <Button onClick={() => void core.models.setTaskInstructions(task, null).then(() => setTask(null))}>Reset instructions</Button>
      </div>
    </div>
  );
}
