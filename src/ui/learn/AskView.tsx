/**
 * The learn/ folder is the question kinds as a learner answers them: the taps
 * (Tap*), fills, typed answers, self-marking, what an answer earned and the
 * objections, with AskView (this module) putting one question on whatever page
 * hosts it. Every rule is the core's (learning/ and the study session); these
 * draw what they are given and report what the learner did.
 *
 * One question on the idea page or in a sitting, as the parts of the host's
 * step card: the question as the tap or typed components draw it, what the
 * answer earned (a typed one from the moment it is sent: the question stays
 * visible above the learner's words and a good answer, and the grader's marks
 * are drawn in as they land), and the self-marking used only when no model can
 * grade it now, each with its head and its foot.
 * It keeps only what no one else needs (the tap in progress, the ticks); every
 * rule is the study session's, which hands in the stage and the feedback. It
 * draws by case: the question's form and stage (`Ask`) say which part shows,
 * and the session cannot hand in a combination with nothing to draw.
 *
 * A host gives the head (`AskHead`) and, for the question being asked, its actions (`AskActions`): the reports ("This
 * wasn't taught", "Report an error"), which act on the question drawn here (and its answer), named to the session, and
 * the foot's ways on and out. A past question shown above the one being asked gets no actions.
 *
 * The practice note (whether this answer counts, and why) is said once, in the
 * head of whatever stage is showing. The way on (`next`) shows once answered
 * and the way out (`leave`) always; the foot holds them.
 *
 * Once answered, and not before, its words may be selected and asked about
 * (content/selection.ts): asking about a question still open would answer it.
 */
import { useState, type ReactNode } from "react";
import {
  answerOf,
  kindOf,
  overallWord,
  startingAnswer,
  VERDICT,
  type Ask,
  type DraftAnswer,
  type IdeaSession,
  type Study,
} from "../../core";
import { ReasonFeedback } from "./ReasonFeedback";
import { SelfMark, type SelfMarkValue } from "./SelfMark";
import { FillAsk } from "./FillAsk";
import { TapAsk } from "./TapAsk";
import { TypedFeedback } from "./TypedFeedback";
import { TypedQuestion } from "./TypedQuestion";
import { practiceNote } from "./tag";
import { ACTIVITIES, KIND_HINT, PRACTICE, type ActivityKind } from "../app/words";
import { askable } from "../content/selection";
import { useWorkspace } from "../app/workspace";

export interface AskProps {
  ask: Ask;
  rules: IdeaSession["rules"];
  /** How it is headed. */
  head: AskHead;
  /**
   * What the host offers on the question being asked; none for a past one shown above it (only read: no reports, no
   * foot of its own to act in).
   */
  actions?: AskActions;
}

/** How a question is headed: what the host says around it. */
export interface AskHead {
  /** The head's title; null for none (a card's check, under the card). */
  readonly activity: ActivityKind | null;
  /** After the title: "1 of 2". */
  readonly detail?: string;
  /** Say whether the answer counts (practice and a sitting's questions). */
  readonly tag: boolean;
  /** The line over a typed answer's box, in place of its kind's ("Two or three sentences, in your own words."). */
  readonly hint?: string;
  /** A line under the head (what was said before, "In a new form"). */
  readonly context?: ReactNode;
}

/** What the host offers on the question being asked: its reports and the foot's ways on and out. */
export interface AskActions {
  /** What "This wasn't taught" and "Report an error" do, once answered. */
  readonly reports: Reports;
  /** The way on, once answered. */
  readonly next: ReactNode;
  /** The way out, always. */
  readonly leave?: ReactNode;
  /** More quiet actions at the foot's right. */
  readonly quiet?: ReactNode;
}

/** What a report is about: the question drawn, and its answer if it has one. */
export interface About {
  readonly question: Ask["question"]["id"];
  readonly attempt?: NonNullable<Ask["attempt"]>;
}

/** The two reports of an answered question, as its host gives them. */
export interface Reports {
  notTaught(note: string, about: About): void;
  error(note: string, about: About): void;
}

/** The reports, made to the study session about the question they are pressed on. */
export function reportsOf(study: Study): Reports {
  return {
    notTaught: (note, about) => void study.objections.report("notTaught", "question", note, about),
    error: (note, about) => void study.objections.report("error", "question", note, about),
  };
}

export function AskView(props: AskProps) {
  // Keyed by showing: the next question, or the same one asked again, starts fresh (no entries, no guess flag).
  return <Body key={props.ask.shown} {...props} />;
}

function Body({
  ask,
  rules,
  head: { activity: given, detail: givenDetail, tag: showTag, hint, context },
  actions,
}: AskProps) {
  const reports = actions?.reports;
  const next = actions?.next;
  const leave = actions?.leave;
  const quiet = actions?.quiet;
  const { study } = useWorkspace();
  const q = ask.question;
  // A question of a kind with a name of its own is headed by it; the activity it is asked in follows.
  const kind = kindOf(q);
  const activity: ActivityKind | null = kind ?? given;
  const detail = kind && given ? [ACTIVITIES[given].title, givenDetail].filter(Boolean).join(" \u00b7 ") : givenDetail;
  const [value, setValue] = useState<DraftAnswer>(() => (ask.form === "tap" ? startingAnswer(ask.layout) : []));
  const [entries, setEntries] = useState<string[]>(() => (ask.form === "fill" ? ask.question.gaps.map(() => "") : []));
  const [reason, setReason] = useState("");
  const [guessing, setGuessing] = useState(false);
  const [marks, setMarks] = useState<SelfMarkValue>({ ticked: [], chosen: {} });
  // When the question was shown: the tag's minutes count from then, so "From 15:40" is read against it.
  const [shownAt] = useState(() => Date.now());
  const answered = ask.stage === "answered";
  const word = ask.word ?? (ask.typed ? overallWord(ask.typed.map((p) => p.mark ?? p.learner ?? "untested")) : null);
  const right =
    ask.form === "tap" && ask.stage === "answered"
      ? ask.tap.right
      : ask.form === "fill" && ask.stage === "answered"
        ? ask.fill.right
        : word !== null && VERDICT[word] === "right";
  const counted = ask.counted ? { ...ask.tag, counts: ask.counted.counts, why: ask.counted.why } : ask.tag;
  const noteText = !showTag
    ? null
    : answered
      ? practiceNote(counted, right, shownAt)
      : practiceNote(ask.tag, null, shownAt);
  const note = noteText && <span data-testid={answered ? "practice-note" : "practice-tag"}>{noteText}</span>;
  const today =
    answered && ask.thatsToday ? (
      <p data-testid="thats-today" className="text-body text-soft">
        {PRACTICE.today}
      </p>
    ) : null;
  const about: About = ask.attempt ? { question: q.id, attempt: ask.attempt } : { question: q.id };
  const notTaught = reports ? (note: string) => reports.notTaught(note, about) : undefined;
  const report = reports ? (note: string) => reports.error(note, about) : undefined;
  const head = { kind: activity, ...(detail ? { detail } : {}), note, context };
  const reporting = { ...(notTaught ? { onNotTaught: notTaught } : {}), ...(report ? { onReport: report } : {}) };

  let part: ReactNode;
  switch (ask.form) {
    case "tap": {
      const tq = ask.question;
      const reasonPart =
        tq.reason !== undefined && ask.stage === "answered" && ask.sent !== null ? (
          <ReasonFeedback
            reason={ask.sent}
            points={ask.typed ?? []}
            summary={ask.summary}
            pending={ask.pending}
            reading={ask.reading}
          />
        ) : null;
      part = (
        <TapAsk
          question={tq}
          layout={ask.layout}
          value={value}
          onChange={setValue}
          reason={reason}
          onReason={setReason}
          result={ask.tap}
          guessing={guessing}
          onGuessing={setGuessing}
          onSubmit={(picked) =>
            void study.answer.tap(
              answerOf(picked ?? value) ?? [],
              guessing,
              tq.reason === undefined ? undefined : reason,
            )
          }
          head={head}
          after={
            reasonPart || today ? (
              <>
                {reasonPart}
                {today}
              </>
            ) : null
          }
          next={next}
          leave={leave}
          quiet={quiet}
          {...reporting}
        />
      );
      break;
    }
    case "fill":
      part = (
        <FillAsk
          question={ask.question}
          value={entries}
          onChange={setEntries}
          result={ask.fill}
          guessing={guessing}
          onGuessing={setGuessing}
          onSubmit={() => void study.answer.fill(entries, guessing)}
          head={head}
          after={today}
          next={next}
          leave={leave}
          quiet={quiet}
          {...reporting}
        />
      );
      break;
    case "typed": {
      const tq = ask.question;
      const language = tq.language !== undefined ? { language: tq.language } : {};
      if (ask.stage === "asking") {
        part = (
          <TypedQuestion
            prompt={tq.prompt}
            maxLength={rules.answerMaxChars}
            value={ask.draft}
            onChange={(t) => study.answer.draft(t)}
            onSubmit={(a) => void study.answer.typed(a.text, a.guessing)}
            {...(hint ? { hint } : kind && KIND_HINT[kind] ? { hint: KIND_HINT[kind] } : {})}
            {...language}
            head={head}
            leave={leave}
            quiet={quiet}
          />
        );
      } else if (ask.stage === "marking") {
        part = (
          <SelfMark
            answer={ask.sent}
            reference={tq.reference}
            {...language}
            points={ask.markPoints}
            value={marks}
            onChange={setMarks}
            onDone={(g) => void study.answer.marked(g)}
            rules={rules}
            note={note}
            leave={leave}
            {...(quiet ? { quiet } : {})}
          />
        );
      } else {
        const attempt = ask.attempt ?? undefined;
        part = (
          <TypedFeedback
            points={ask.typed ?? []}
            summary={ask.summary}
            reading={ask.reading}
            {...(ask.sent !== null
              ? { compare: { prompt: tq.prompt, yours: ask.sent, reference: tq.reference, ...language } }
              : {})}
            onDispute={(k) => void study.answer.dispute(k, attempt)}
            {...reporting}
            note={note}
            after={today}
            next={next}
            leave={leave}
            {...(quiet ? { quiet } : {})}
          />
        );
      }
      break;
    }
  }

  return (
    <div
      aria-label="Question"
      role="group"
      data-testid="ask"
      data-answered={answered || undefined}
      {...askable(answered)}
      className="divide-y divide-line"
    >
      {part}
    </div>
  );
}
