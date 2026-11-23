/**
 * The New space dialog. One form, never a wizard: what the learner wants to
 * learn (a line), and below it the Space's title and areas, which the model
 * fills in as they stream and the learner may change before Create. With no
 * model chosen the form still works by hand, and says where to choose one.
 *
 * The form's state is the workspace's (`snapshot().work.newSpace`), so a draft
 * that arrives while the learner reads is never lost to a re-render, and the
 * model can never overwrite an edit: fields are read only while it drafts.
 */
import { Plus, Square, X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { WorkError } from "../../core";
import { Button } from "../components/Button";
import { TextArea, TextInput } from "../components/Controls";
import { Dialog } from "../components/Dialog";
import { useSnapshot, useWorkspace } from "../workspace";

/** The errors that Settings › Model can fix. */
const FIXABLE = new Set(["NO_MODEL", "OFF", "NOT_INSTALLED", "SIGNED_OUT", "NEEDS_SETUP"]);

export function ModelLink({ error, onGo }: { error: WorkError; onGo?(): void }) {
  const ws = useWorkspace();
  if (!FIXABLE.has(error.code)) return null;
  return (
    <button
      type="button"
      className="text-sage-ink underline-offset-2 hover:underline"
      onClick={() => {
        onGo?.();
        ws.setSettingsSection("model");
        ws.go({ page: "settings" });
      }}
    >
      Open Settings › Model
    </button>
  );
}

export function NewSpaceDialog() {
  const { work } = useSnapshot();
  const ws = useWorkspace();
  const form = work.newSpace;
  return (
    <Dialog open={form.open} onOpenChange={(open) => !open && ws.work.closeNewSpace()} title="New space" description="Say what you want to learn; the areas are drafted for you to change." className="flex max-h-[85vh] w-[36rem] max-w-[calc(100vw-2rem)] flex-col">
      {form.open && <Form />}
    </Dialog>
  );
}

function Form() {
  const { work } = useSnapshot();
  const ws = useWorkspace();
  const api = ws.work;
  const form = work.newSpace;
  const drafting = form.phase === "drafting";
  const list = useRef<HTMLDivElement>(null);
  const added = useRef(false);

  // A new blank area, added by the button or by Enter, takes the focus.
  useEffect(() => {
    if (!added.current) return;
    added.current = false;
    const inputs = list.current?.querySelectorAll<HTMLInputElement>("input[data-area]");
    inputs?.[inputs.length - 1]?.focus();
  }, [form.areas.length]);
  const addArea = () => {
    added.current = true;
    api.addArea();
  };

  const create = () => void api.createNewSpace();
  const canCreate = form.title.trim() !== "" && !drafting && !form.creating;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col px-4 pb-4 pt-3"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && (e.target as HTMLElement).tagName !== "TEXTAREA") {
          e.preventDefault();
          if (canCreate) create();
        }
      }}
    >
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        <label className="block text-sm font-medium" htmlFor="goal">
          What do you want to learn?
        </label>
        <TextArea
          id="goal"
          autoFocus
          rows={2}
          className="mt-1.5"
          placeholder="For example: the basics of photosynthesis"
          value={form.goal}
          disabled={drafting}
          onChange={(e) => api.setGoal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey || !e.shiftKey)) {
              e.preventDefault();
              api.draftNewSpace();
            }
          }}
        />
        <div className="mt-2 flex items-center gap-3">
          {drafting ? (
            <Button onClick={() => api.stopDrafting()} aria-label="Stop">
              <Square className="size-3.5" /> Stop
            </Button>
          ) : (
            <Button variant="secondary" disabled={form.goal.trim() === "" || form.hasModel === false} onClick={() => api.draftNewSpace()}>
              Draft the areas
            </Button>
          )}
          {drafting && <span role="status" className="text-sm text-soft">Drafting the areas…</span>}
        </div>
        {form.hasModel === false && !form.error && (
          <p data-testid="no-model" className="mt-2 text-sm text-soft">
            No model is chosen yet, so the areas cannot be drafted for you; you can name them yourself below.{" "}
            <ModelLink error={{ code: "NO_MODEL", message: "" }} onGo={() => api.closeNewSpace()} />
          </p>
        )}
        {form.error && (
          <p role="alert" data-testid="draft-error" className="mt-2 text-sm text-danger">
            {form.error.message}{" "}
            <ModelLink error={form.error} onGo={() => api.closeNewSpace()} />
          </p>
        )}

        <label className="mt-5 block text-sm font-medium" htmlFor="space-title">
          Title
        </label>
        <TextInput
          id="space-title"
          aria-label="Space title"
          className="mt-1.5"
          value={form.title}
          readOnly={drafting}
          placeholder={drafting ? "" : "Name the Space"}
          onChange={(e) => api.setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && canCreate) create();
          }}
        />

        <div className="mt-5 text-sm font-medium" id="areas-label">
          Areas
        </div>
        <div ref={list} role="list" aria-labelledby="areas-label" className="mt-1.5 flex flex-col gap-1.5">
          {form.areas.map((a, i) => (
            <div key={a.key} role="listitem" data-area-row className="flex items-center gap-1.5">
              <TextInput
                data-area=""
                aria-label={`Area ${i + 1}`}
                value={a.title}
                readOnly={drafting}
                placeholder="Name an area"
                title={a.afterThis || undefined}
                onChange={(e) => api.setAreaTitle(a.key, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    addArea();
                  }
                }}
              />
              <Button variant="quiet" icon aria-label={`Remove area ${a.title || i + 1}`} disabled={drafting} onClick={() => api.removeArea(a.key)}>
                <X className="size-4" />
              </Button>
            </div>
          ))}
          {drafting && form.areas.length === 0 && <p className="text-sm text-faint">Waiting for the first area…</p>}
        </div>
        <Button variant="quiet" className="mt-1.5" disabled={drafting} onClick={addArea}>
          <Plus className="size-4" /> Add an area
        </Button>
      </div>

      <div className="mt-4 flex items-center justify-end gap-2 border-t border-line pt-3">
        <Button onClick={() => api.closeNewSpace()}>Cancel</Button>
        <Button variant="primary" disabled={!canCreate} onClick={create}>
          Create
        </Button>
      </div>
    </div>
  );
}
