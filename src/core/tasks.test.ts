import { describe, expect, it } from "vitest";
import { areaSplitRequest, ideaSplitRequest, spaceSplitRequest } from "./drafting/splits";
import { bridgesRequest } from "./drafting/bridges";
import { ideasRequest, redraftRequest } from "./drafting/ideas";
import { ideaRequest } from "./drafting/idea";
import { overviewRequest } from "./drafting/overview";
import { spaceRequest } from "./drafting/space";
import { fakePort } from "./testing/fake-port";
import { gradeAnswers } from "./grading/grade";
import { createModels } from "./models/models";
import { bankRequest, refillRequest, wholeRequest } from "./teaching/bank";
import { checkRequest } from "./teaching/check";
import { lessonRequest } from "./teaching/lesson";
import { request as tutor, type TutorContext } from "./tutor/prompt";
import { CONTRACT_HEAD, TASK_GROUPS, assemble, fixedPart, type SystemPrompt, type TaskId } from "./models/tasks";
import { TASKS } from "./tasks";
import type { BankInput, RefillInput, WholeInput } from "./teaching/bank";

const facts = {
  space: { title: "S", contexts: [], kind: "knowledge" },
  idea: { title: "I", kind: "concept", afterThis: "" },
  lesson: { opener: { kind: "hook", text: "x" }, cards: [] },
};
const point = { id: "k1", text: "P", mustHaves: [], wrongs: [] };
const ideas = { space: "S", area: { title: "A", afterThis: "" }, otherAreas: [], known: [] };
const context: TutorContext = {
  space: { title: "S", kind: "knowledge" },
  idea: { title: "I", kind: "concept", afterThis: "" },
  points: [],
  lesson: null,
  note: null,
  highlights: [],
};

/** What each request builder sends as its system prompt, by task. */
const SENT: Record<Exclude<TaskId, "answer.grade">, () => SystemPrompt> = {
  "space.create": () => spaceRequest("x", () => []).system,
  "area.open": () => ideasRequest(ideas).system,
  "area.redraft": () => redraftRequest(ideas, [], [{ title: "T", afterThis: "", reasons: [] }]).system,
  "idea.draft": () => ideaRequest({ ...ideas, siblings: [], title: "T", about: "" }, ["a reason"]).system,
  "space.overview": () => overviewRequest({ space: "S", areas: [] }).system,
  "bridge.suggest": () => bridgesRequest([]).system,
  "idea.splitPlan": () =>
    ideaSplitRequest({ title: "T", kind: "concept", afterThis: "", points: [], why: "asked" }).system,
  "area.splitPlan": () => areaSplitRequest({ space: "S", title: "T", ideas: [] }).system,
  "space.splitPlan": () => spaceSplitRequest({ title: "T", areas: [] }).system,
  "idea.lesson": () =>
    lessonRequest({
      space: { title: "S", kind: "knowledge" },
      idea: { title: "I", kind: "concept", afterThis: "" },
      points: [],
    }).system,
  "idea.check": () => checkRequest({ idea: { title: "I", kind: "concept" }, points: [], lesson: "L" }).system,
  "idea.bank": () =>
    bankRequest({ ...facts, points: [{ ...point, targets: [], slots: [] }] } as unknown as BankInput).system,
  "bank.refill": () =>
    refillRequest({
      ...facts,
      points: [
        {
          point: {
            ...point,
            targets: [{ kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "t" } }],
          },
          need: { slots: [], transfer: false },
          have: { prompts: [] },
        },
      ],
      others: [],
      cases: [],
    } as unknown as RefillInput).system,
  "bank.whole": () =>
    wholeRequest({ ...facts, points: [point], have: { prompts: [], cases: [] } } as unknown as WholeInput).system,
  "idea.explain": () => tutor.explain(context).system,
  "idea.ask": () => tutor.ask(context, "q").system,
};

describe("the task table", () => {
  it("lists every task once, each in a group, with a name and a line", () => {
    // REQUIRED is keyed by every TaskId (the compiler holds it to the union), so this ties the union to the rows.
    expect(TASKS.rows.map((t) => t.id).sort()).toEqual(Object.keys(REQUIRED).sort());
    for (const t of TASKS.rows) {
      expect(TASKS.has(t.id)).toBe(true);
      expect(TASKS.info(t.id)).toBe(t);
      if (t.follows !== undefined) expect(TASKS.has(t.follows), t.id).toBe(true);
      expect(TASK_GROUPS.some((g) => g.id === t.group)).toBe(true);
      expect(t.name).not.toBe("");
      expect(t.line).toMatch(/\.$/);
    }
  });

  it("shows the prompt each task really sends, the same text on every call (prompt caching)", () => {
    for (const [task, sent] of Object.entries(SENT)) {
      expect(sent(), task).toEqual(TASKS.info(task as TaskId).prompt);
      expect(sent(), task).toEqual(sent());
    }
  });

  it("lists them in Settings' order: by group, then as a learner meets them", () => {
    expect(TASKS.rows.map((t) => t.id)).toEqual([
      "space.create",
      "area.open",
      "area.redraft",
      "idea.draft",
      "space.overview",
      "bridge.suggest",
      "idea.splitPlan",
      "area.splitPlan",
      "space.splitPlan",
      "idea.lesson",
      "idea.check",
      "idea.bank",
      "bank.refill",
      "bank.whole",
      "answer.grade",
      "idea.explain",
      "idea.ask",
    ]);
  });

  it("the grading task sends its table prompt too", async () => {
    const port = fakePort();
    await port.models.setTier("standard", { provider: "claude", model: "m" });
    port.models.script = () => ['{"answers": []}'];
    await gradeAnswers(createModels(port.models, TASKS).asking, []).result.catch(() => undefined);
    expect(port.models.requests[0]?.system).toBe(assemble(TASKS.info("answer.grade").prompt));
  });

  it("every contract keeps the data rule and the reply's form; no instructions do", () => {
    for (const t of TASKS.rows) {
      expect(t.prompt.contract, t.id).toMatch(/never\s+(?:as\s+)?(?:an\s+)?instructions?/);
      expect(t.prompt.instructions, t.id).not.toMatch(/never\s+(?:as\s+)?(?:an\s+)?instructions?/);
      expect(t.prompt.instructions, t.id).not.toMatch(/Reply with/);
    }
  });
});

/**
 * What each task's reader refuses a reply for, or needs from it, as the words the contract must say. The contract alone
 * (whatever the instructions are, even "x") must name every field and rule, so a learner's own instructions cannot make
 * every reply fail.
 */
const REQUIRED: Record<TaskId, readonly string[]> = {
  "space.create": [
    '"title"',
    '"areas"',
    '"afterThis"',
    "at least one",
    '"contexts"',
    "6 to 10",
    '"icon"',
    '"hue"',
    "0 to 350",
  ],
  "area.open": [
    '"ideas"',
    '"title"',
    '"kind"',
    '"fact"',
    '"concept"',
    '"procedure"',
    '"viewpoint"',
    '"afterThis"',
    '"sampleQuestion"',
    '"keyPoints"',
    "2 to 4",
    "exactly three",
    '"buildsOn"',
    '"backlinks"',
    "size test",
    '"name"',
    "never reworded",
    "different from every idea the Space already has",
  ],
  "area.redraft": [
    '"ideas"',
    '"title"',
    '"kind"',
    '"afterThis"',
    '"sampleQuestion"',
    '"keyPoints"',
    "2 to 4",
    '"buildsOn"',
    "only the replacements",
    '"replaces"',
    'no "backlinks"',
    'no "name"',
  ],
  "idea.draft": [
    '"idea"',
    '"kind"',
    '"fact"',
    '"concept"',
    '"procedure"',
    '"viewpoint"',
    '"afterThis"',
    '"sampleQuestion"',
    '"keyPoints"',
    "2 to 4",
    "exactly three",
    '"buildsOn"',
    "size test",
    '"name"',
    "never reworded",
  ],
  "space.overview": ["250 to 400 words", "Markdown", "No title line"],
  "bridge.suggest": ['"bridges"', '"pair"', '"sentence"', "not offered"],
  "idea.splitPlan": [
    "2 or 3 ideas",
    '"title"',
    '"kind"',
    '"afterThis"',
    '"points"',
    "exactly one idea",
    "(P1, P2, ...)",
  ],
  "area.splitPlan": ["at least 2 areas", '"title"', '"afterThis"', '"ideas"', "exactly one area", "(I1, I2, ...)"],
  "space.splitPlan": ["at least 2 Spaces", '"title"', '"areas"', "exactly one Space", "(A1, A2, ...)"],
  "idea.lesson": [
    'a fact opens with "hook"',
    'a concept opens with "problem"',
    'a procedure opens with "worked"',
    'a viewpoint opens with "take"',
    "no question mark",
    '"### "',
    "short paragraphs of 2 to 4",
    "2 to 6 cards",
    "40 to 120 words",
    "0, 1 or 2 checks",
    '"asks"',
    "A check whose form its type is not carried by is thrown away",
    '"taughtBy"',
    '"mustHaves"',
    '"wrongs"',
    '"targets"',
    '"claim"',
    '"shows"',
    '"guards"',
    "1 to 5 for a key point",
    "no more than 12 for the whole idea",
    '"checklist"',
    '"several"',
    "every key point in exactly one",
  ],
  "idea.check": ['{"ok": true}', '"points"', '"why"'],
  "idea.bank": [
    '"questions"',
    '"points"',
    '"slot"',
    "or for no slot, is thrown away",
    "Hard because there is nothing to recognise",
    '"case"',
    "A case is new",
    "Nothing is copied",
    "The prompt does not hold the answer",
    "A wrong option is a wrong answer",
    "The answer is not in the lesson",
    "The options look alike",
    '"form"',
    '"taughtBy"',
    '"reference"',
    "Write no transfer question",
    '"whole-idea"',
    '"asks": "whole"',
    "exactly one question for each slot",
    "explicitly ask for every part",
  ],
  "bank.refill": [
    '"questions"',
    '"slot"',
    '"points": ["P1"], "asks": "transfer"',
    "or for no slot, is thrown away",
    '"taughtBy"',
    '"reference"',
    "exactly one question for each slot",
  ],
  "bank.whole": ['"questions"', "EVERY key point", '"asks": "whole"', '"taughtBy"', "explicitly ask for every part"],
  "answer.grade": [
    '"gotIt"',
    '"mostly"',
    '"partly"',
    '"notYet"',
    '"untested"',
    '"quote"',
    '"missing"',
    '"tip"',
    '"summary"',
    "every answer and every key point",
  ],
  "idea.explain": ["no JSON", "never grade"],
  "idea.ask": ["no JSON", "never grade"],
};

describe("the contract", () => {
  it("names, by itself, every field and rule the task's reader enforces", () => {
    for (const task of TASKS.rows)
      for (const words of REQUIRED[task.id]) expect(task.prompt.contract, `${task.id}: ${words}`).toContain(words);
  });

  it("is sent after one fixed line that says it holds over the instructions, the same line Settings shows", () => {
    for (const task of TASKS.rows) {
      expect(fixedPart(task.prompt)).toBe(`${CONTRACT_HEAD}\n\n${task.prompt.contract}`);
      expect(assemble(task.prompt, "x")).toBe(`x\n\n${CONTRACT_HEAD}\n\n${task.prompt.contract}`);
    }
    expect(CONTRACT_HEAD).toMatch(/holds over everything above/);
  });
});
