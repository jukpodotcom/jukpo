/**
 * The notice said once a changed task's replies keep failing the app's checks, shown over any
 * page, and the way it asks Settings to open that task. The asking is a one-shot hand-over:
 * the notice names a task and goes to Settings › Model; Customize by task takes the task when
 * it is next shown (or at once, if it is), and the asking is used up.
 */
import { useEffect, useState } from "react";
import { instructionsTask, taskInfo, type TaskId } from "../../core";
import { Button } from "../components/Button";
import { core, workspace } from "../app/core";

/** A task the failure notice asked to show: the card opens on it and its editor, when it is next shown or at once if it is. */
let asked: TaskId | null = null;
const askedListeners = new Set<() => void>();
function showTask(task: TaskId) {
  asked = instructionsTask(task);
  workspace.setSettingsSection("model");
  workspace.go({ page: "settings" });
  for (const listener of [...askedListeners]) listener();
}
/** The task asked for, once: the asking is used up. */
export function takeAsked(): TaskId | null {
  const task = asked;
  asked = null;
  return task;
}

/** Whether a task is waiting to be taken. */
export const isAsked = (): boolean => asked !== null;
/** Calls `listener` whenever a task is asked for; returns the unsubscribe. */
export function onAsked(listener: () => void): () => void {
  askedListeners.add(listener);
  return () => void askedListeners.delete(listener);
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Said once a changed task's replies keep failing the app's checks: what may be why, and the way back (reset the task, or open
 * it in the list). Several such tasks are one notice. Shown over any page, as the workspace's own notices are.
 */
export function CustomFailingNotice() {
  const [tasks, setTasks] = useState<readonly TaskId[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => core.models.onCustomFailing((task) => setTasks((all) => (all.includes(task) ? all : [...all, task]))), []);
  const task = tasks[0];
  if (!task) return null;
  const { name } = taskInfo(task);
  const done = () => {
    setTasks((all) => all.slice(1));
    setProblem(null);
  };
  return (
    <div role="alert" data-testid="custom-failing" className="fixed bottom-[calc(1rem+var(--pill-space,0px))] right-4 z-30 flex max-w-md flex-col gap-2 rounded-panel border border-line bg-card p-3 text-body shadow-float">
      <p>
        <span className="font-medium">“{name}” keeps failing.</span> <span className="text-soft">Its replies keep failing the app’s checks since it was changed in Customize by task; your changes may be why.</span>
        {tasks.length > 1 && <span className="text-soft"> {tasks.length - 1 === 1 ? "One more task is" : `${tasks.length - 1} more tasks are`} failing too.</span>}
      </p>
      {problem && <p className="text-danger">{problem}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="quiet" onClick={done}>
          Dismiss
        </Button>
        <Button variant="quiet" onClick={() => {
            showTask(task);
            done();
          }}>
          Open it
        </Button>
        <Button
          onClick={() =>
            void (async () => {
              await core.models.setTaskModel(task, null);
              if (!taskInfo(task).follows) await core.models.setTaskInstructions(task, null);
            })().then(done, (e: unknown) => setProblem(messageOf(e)))
          }
        >
          Reset this task
        </Button>
      </div>
    </div>
  );
}
