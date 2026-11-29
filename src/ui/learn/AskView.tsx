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
 * rule is the study session's, which hands in the stage and the feedback.
 *
 * The reports ("This wasn't taught", "Report an error") are the host's to give, and act on the question drawn here (and its
 * answer), named to the session; a host that does not want them offered on a question gives none.
 *
 * The practice note (whether this answer counts, and why) is said once, in the
 * head of whatever stage is showing. The host gives the way on (`next`, shown
 * once answered) and the way out (`leave`, always); the foot holds them.
 *
 * Once answered, and not before, its words may be selected and asked about
 * (content/selection.ts): asking about a question still open would answer it.
 */
import { useState, type ReactNode } from "react";
import { answerOf, kindOf, overallWord, startingAnswer, VERDICT, type Ask, type DraftAnswer, type IdeaSession, type Study } from "../../core";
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
  /** Say whether the answer counts (practice and a sitting's questions). */
  showTag: boolean;
  /** The head's title; null for none (a card's check, under the card). */
  activity: ActivityKind | null;
  /** The line over a typed answer's box, in place of its kind's ("Two or three sentences, in your own words."). */
  hint?: string;
  /** After the title: "1 of 2". */
  detail?: string;
  /** A line under the head (what was said before, "In a new form"). */
  context?: ReactNode;
  /** The way on, once answered. */
  next?: ReactNode;
  /** The way out, always. */
  leave?: ReactNode;
  /** More quiet actions at the foot's right. */
  quiet?: ReactNode;
  /** What "This wasn't taught" and "Report an error" do, once answered; none for a question the host is not reporting on (a past check above the one being asked). */
  reports?: Reports;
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
    notTaught: (note, about) => void study.report("notTaught", "question", note, about),
    error: (note, about) => void study.report("error", "question", note, about),
  };
}

export function AskView(props: AskProps) {
  // Keyed by question: the next question starts fresh.
  return <Body key={props.ask.question.id} {...props} />;
}

function Body({ ask, rules, showTag, activity: given, hint, detail: givenDetail, context, next, leave, quiet, reports }: AskProps) {
  const { study } = useWorkspace();
  const q = ask.question;
  // A question of a kind with a name of its own is headed by it; the activity it is asked in follows.
  const kind = kindOf(q);
  const activity: ActivityKind | null = kind ?? given;
  const detail = kind && given ? [ACTIVITIES[given].title, givenDetail].filter(Boolean).join(" \u00b7 ") : givenDetail;
  const [value, setValue] = useState<DraftAnswer>(() => (ask.layout ? startingAnswer(ask.layout) : []));
  const [entries, setEntries] = useState<string[]>(() => (q.form === "fill" ? q.gaps.map(() => "") : []));
  const [reason, setReason] = useState("");
  const [guessing, setGuessing] = useState(false);
  const [marks, setMarks] = useState<SelfMarkValue>({ ticked: [], chosen: {} });
  // When the question was shown: the tag's minutes count from then, so "From 15:40" is read against it.
  const [shownAt] = useState(() => Date.now());
  const answered = ask.stage === "answered";
  const word = ask.word ?? (ask.typed ? overallWord(ask.typed.map((p) => p.mark ?? p.learner ?? "untested")) : null);
  const right = ask.tap ? ask.tap.right : ask.fill ? ask.fill.right : word !== null && VERDICT[word] === "right";
  const counted = ask.counted ? { ...ask.tag, counts: ask.counted.counts, why: ask.counted.why } : ask.tag;
  const noteText = !showTag ? null : answered ? practiceNote(counted, right, shownAt) : practiceNote(ask.tag, null, shownAt);
  const note = noteText && <span data-testid={answered ? "practice-note" : "practice-tag"}>{noteText}</span>;
  const today = answered && ask.thatsToday ? <p data-testid="thats-today" className="text-body text-soft">{PRACTICE.today}</p> : null;
  const reasonPart = q.form === "tap" && q.reason !== undefined && ask.tap && ask.sent !== null ? <ReasonFeedback reason={ask.sent} points={ask.typed ?? []} summary={ask.summary} pending={ask.pending} reading={ask.reading} /> : null;
  const about: About = ask.attempt ? { question: q.id, attempt: ask.attempt } : { question: q.id };
  const notTaught = reports ? (note: string) => reports.notTaught(note, about) : undefined;
  const report = reports ? (note: string) => reports.error(note, about) : undefined;

  return (
    <div aria-label="Question" role="group" data-testid="ask" data-answered={answered || undefined} {...askable(answered)} className="divide-y divide-line">
      {q.form === "tap" && ask.layout && (
        <TapAsk
          question={q}
          layout={ask.layout}
          value={value}
          onChange={setValue}
          reason={reason}
          onReason={setReason}
          result={ask.tap}
          guessing={guessing}
          onGuessing={setGuessing}
          onSubmit={(picked) => void study.answerTap(answerOf(picked ?? value) ?? [], guessing, q.reason === undefined ? undefined : reason)}
          head={{ kind: activity, ...(detail ? { detail } : {}), note, context }}
          after={reasonPart || today ? <>{reasonPart}{today}</> : null}
          next={next}
          leave={leave}
          quiet={quiet}
          {...(notTaught ? { onNotTaught: notTaught } : {})}
          {...(report ? { onReport: report } : {})}
        />
      )}
      {q.form === "fill" && (
        <FillAsk
          question={q}
          value={entries}
          onChange={setEntries}
          result={ask.fill}
          guessing={guessing}
          onGuessing={setGuessing}
          onSubmit={() => void study.answerFill(entries, guessing)}
          head={{ kind: activity, ...(detail ? { detail } : {}), note, context }}
          after={today}
          next={next}
          leave={leave}
          quiet={quiet}
          {...(notTaught ? { onNotTaught: notTaught } : {})}
          {...(report ? { onReport: report } : {})}
        />
      )}
      {q.form === "typed" && ask.stage === "asking" && (
        <TypedQuestion prompt={q.prompt} maxLength={rules.answerMaxChars} value={ask.draft} onChange={(t) => study.draft(t)} onSubmit={(a) => void study.sendTyped(a.text, a.guessing)} {...(hint ? { hint } : kind && KIND_HINT[kind] ? { hint: KIND_HINT[kind] } : {})} {...(q.language !== undefined ? { language: q.language } : {})} head={{ kind: activity, ...(detail ? { detail } : {}), note, context }} leave={leave} quiet={quiet} />
      )}
      {q.form === "typed" && ask.stage === "marking" && (
        <SelfMark answer={ask.sent} reference={q.reference} {...(q.language !== undefined ? { language: q.language } : {})} points={ask.markPoints} value={marks} onChange={setMarks} onDone={(g) => void study.marked(g)} rules={rules} note={note} leave={leave} {...(quiet ? { quiet } : {})} />
      )}
      {q.form === "typed" && answered && ask.typed && (
        <TypedFeedback points={ask.typed} summary={ask.summary} reading={ask.reading} {...(ask.sent !== null ? { compare: { prompt: q.prompt, yours: ask.sent, reference: q.reference, ...(q.language !== undefined ? { language: q.language } : {}) } } : {})} onDispute={(k) => void study.dispute(k, ask.attempt ?? undefined)} {...(notTaught ? { onNotTaught: notTaught } : {})} {...(report ? { onReport: report } : {})} note={note} after={today} next={next} leave={leave} {...(quiet ? { quiet } : {})} />
      )}
    </div>
  );
}
