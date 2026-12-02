/**
 * The idea's head, the idea page's "head" step: where the idea stands (the mark, the level, what was last shown of
 * each key point, the learner's take) and the way on from it. During a walk (a lesson, a practice round, "I already
 * know this") it is one line: the title, the level, and where the learner is (`where`) at the right.
 */
import { MoreHorizontal } from "lucide-react";
import { useRef, useState } from "react";
import { MARK_WORDS, type IdeaSession, type IdeaView, type SpaceView, type Study } from "../../../core";
import { Button } from "../../components/Button";
import { Chip } from "../../components/Marks";
import { DropdownMenu } from "../../components/Menu";
import { ObjectionForm } from "../../learn/Objections";
import { LEVEL_WORDS, WORTH_REVISITING } from "../../app/words";
import { Mark, progressWords, standingFor, STANDING_COLOUR } from "../../components/Standing";

const card = "flex flex-col gap-4 rounded-panel border border-line bg-card p-5 shadow-card";

/** The head: where the idea stands. */
export function Head({
  view,
  idea,
  session,
  where,
}: {
  view: SpaceView;
  idea: IdeaView;
  session: IdeaSession;
  /** During a walk: where the learner is ("Lesson · 2 of 4"); the head is then one line. */ where?: string;
}) {
  const standing = standingFor(view.learning, idea.id);
  if (where !== undefined)
    return (
      <section
        aria-label="Where it stands"
        data-testid="idea-head"
        data-state="walk"
        className="flex items-center gap-2.5 rounded-panel border border-line bg-card px-4 py-2 shadow-card"
      >
        <span className="truncate font-semibold text-ink">{idea.title}</span>
        <Chip colour={STANDING_COLOUR[standing.level]}>{LEVEL_WORDS[standing.level]}</Chip>
        <span data-testid="idea-where" className="ml-auto shrink-0 text-small text-faint">
          {where}
        </span>
      </section>
    );
  const mine = view.learning.ideas.get(idea.id);
  const buildsOn = session.head?.buildsOn ?? [];
  const line =
    [
      ...progressWords(view.learning, idea.id),
      ...(buildsOn.length > 0 ? [`Builds on ${buildsOn.join(", ")}`] : []),
    ].join(" · ") ||
    (idea.keyPoints.some((k) => k.evidence.length > 0) ? idea.afterThis : "Nothing has been shown on your own yet.");
  return (
    <section aria-label="Where it stands" data-testid="idea-head" className={card}>
      <div className="flex items-start gap-3">
        <Mark standing={standing} size={32} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-title font-semibold">
            {idea.title}
            <Chip colour={STANDING_COLOUR[standing.level]}>{LEVEL_WORDS[standing.level]}</Chip>
            {mine?.worthRevisiting && <Chip colour="var(--amber)">{WORTH_REVISITING}</Chip>}
          </p>
          <p className="mt-0.5 text-small text-faint">{line}</p>
        </div>
      </div>
      {idea.keyPoints.length > 0 && (
        <ul aria-label="Key points" className="flex flex-col gap-1 text-small">
          {idea.keyPoints.map((k) => {
            const p = mine?.points.find((x) => x.id === k.id);
            return (
              <li key={k.id} className="flex items-baseline gap-2">
                <span className="text-faint" aria-hidden>
                  ·
                </span>
                <span className="flex-1 text-ink">{k.text}</span>
                {p?.last && <span className="text-faint">{MARK_WORDS[p.last.mark]}</span>}
              </li>
            );
          })}
        </ul>
      )}
      {session.take && (
        <div>
          <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">Your take</p>
          <p data-testid="your-take" className="text-body">
            {session.take}
          </p>
        </div>
      )}
    </section>
  );
}

/**
 * The head's way on: one primary (the lesson, or practice once it is read), at most one secondary beside it (the
 * lesson again when practice is the primary, practice when the lesson was left halfway), and everything else in one
 * "More" menu at the right: I already know this, Too big, Too small, Report an error in this lesson. Back to Space is
 * the breadcrumb's; the next idea is offered where a round ends, not here.
 */
export function HeadActions({
  head,
  study,
  hasLesson,
}: {
  head: NonNullable<IdeaSession["head"]>;
  study: Study;
  hasLesson: boolean;
}) {
  const [reporting, setReporting] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  if (reporting)
    return (
      <div className="flex flex-wrap items-center gap-2">
        {/* Sent, the form goes and the row comes back, its primary focused; the page says what the report does. */}
        <ObjectionForm
          what="error"
          onSend={(note) => {
            setReporting(false);
            void study.objections.report("error", "lesson", note);
          }}
          onCancel={() => {
            setReporting(false);
            setTimeout(() => more.current?.focus(), 0);
          }}
        />
      </div>
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      {head.action === "practice" ? (
        <Button variant="primary" autoFocus onClick={() => void study.practice.start()}>
          Practice
        </Button>
      ) : (
        <Button variant="primary" autoFocus onClick={() => void study.lesson.continue()}>
          {head.action === "continue" ? "Continue the lesson" : "Start the lesson"}
        </Button>
      )}
      {head.action === "practice" && head.readLesson ? (
        <Button variant="quiet" onClick={() => void study.lesson.read()}>
          Read the lesson
        </Button>
      ) : head.practise ? (
        <Button variant="quiet" onClick={() => void study.practice.start()}>
          Practice
        </Button>
      ) : null}
      <span className="flex-1" />
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button ref={more} variant="quiet" icon aria-label="More for this idea">
            <MoreHorizontal className="size-4" aria-hidden />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          {head.knowIt && (
            <DropdownMenu.Item onSelect={() => void study.practice.knowIt()}>I already know this</DropdownMenu.Item>
          )}
          <DropdownMenu.Item onSelect={() => void study.objections.size("tooBig")}>Too big…</DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => void study.objections.size("tooSmall")}>Too small…</DropdownMenu.Item>
          {hasLesson && (
            <>
              <DropdownMenu.Separator />
              <DropdownMenu.Item onSelect={() => setReporting(true)}>Report an error in this lesson…</DropdownMenu.Item>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  );
}
