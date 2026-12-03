/**
 * All notes with nothing written and nothing kept yet: what notes are for, and each Space with "Start its notebook"
 * (the first the one primary), and the other way in: an idea's page, where Ctrl+Shift+N writes beside its lesson.
 */
import { NotebookPen } from "lucide-react";
import { spaceSummary, type NotesSpace, type SpaceEntry, type SpaceId } from "../../../core";
import { Button } from "../../components/Button";
import { Sprout } from "../../components/Marks";
import { SpaceTile } from "../../spaces/look/SpaceTile";
import { usePlatform } from "../../app/core";
import { ALL_NOTES } from "../../app/words";

export function Empty({
  spaces,
  entries,
  onStart,
}: {
  spaces: readonly NotesSpace[];
  entries: ReadonlyMap<SpaceId, SpaceEntry>;
  onStart(space: SpaceId): void;
}) {
  const mac = usePlatform() === "macos";
  return (
    <div data-testid="notes-empty" className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[680px] flex-col gap-6 px-8 pb-14 pt-7">
        <div className="flex flex-col items-center rounded-panel border border-line bg-canvas px-8 py-9 text-center">
          <Sprout width={60} leftOpacity={0.6} rightOpacity={0.6} />
          <h2 className="mt-3.5 text-title font-semibold">{ALL_NOTES.emptyTitle}</h2>
          <p className="mt-2 max-w-[460px] text-small leading-[1.6] text-soft">{ALL_NOTES.emptyWhat}</p>
          <p className="mt-2 max-w-[460px] text-small leading-[1.6] text-faint">{ALL_NOTES.emptyBook}</p>
        </div>
        {spaces.length > 0 && (
          <div className="flex flex-col gap-2">
            <h2 className="text-eyebrow font-semibold uppercase tracking-wide text-faint">{ALL_NOTES.startWith}</h2>
            <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-card">
              {spaces.map((s, i) => {
                const entry = entries.get(s.id);
                return (
                  <li key={s.id} className="flex items-center gap-3 px-4 py-3">
                    {entry && <SpaceTile space={entry} size="md" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body font-medium">{s.title}</span>
                      <span className="block text-tiny text-faint">{spaceSummary(s)}</span>
                    </span>
                    <Button
                      variant={i === 0 ? "primary" : "secondary"}
                      aria-label={`${ALL_NOTES.startBook}: ${s.title}`}
                      onClick={() => onStart(s.id)}
                    >
                      <NotebookPen className="size-3.5" aria-hidden />
                      {ALL_NOTES.startBook}
                    </Button>
                  </li>
                );
              })}
            </ul>
            <p className="text-small text-faint">
              {ALL_NOTES.orIdea}{" "}
              <kbd className="rounded-key border border-line bg-recessed px-1 font-mono text-micro text-soft">
                {mac ? "⌘ ⇧ N" : "Ctrl Shift N"}
              </kbd>{" "}
              {ALL_NOTES.orIdeaAfter}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
