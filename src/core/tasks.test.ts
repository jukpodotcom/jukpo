import { describe, expect, it } from "vitest";
import { areaSplitRequest, ideaSplitRequest, spaceSplitRequest } from "./drafting/splits";
import { bridgesRequest } from "./drafting/bridges";
import { ideasRequest, redraftRequest } from "./drafting/ideas";
import { overviewRequest } from "./drafting/overview";
import { spaceRequest } from "./drafting/space";
import { fakePort } from "./fake-port";
import { gradeAnswers } from "./grading/grade";
import { createModels } from "./models";
import { bankRequest, refillRequest, wholeRequest } from "./teaching/bank";
import { checkRequest } from "./teaching/check";
import { lessonRequest } from "./teaching/lesson";
import { request as tutor, type TutorContext } from "./tutor/prompt";
import { TASK_GROUPS, TASK_IDS, TASKS, assemble, taskInfo, type SystemPrompt, type TaskId } from "./tasks";
import type { BankInput, RefillInput, WholeInput } from "./teaching/bank";

const facts = { space: { title: "S", contexts: [], kind: "knowledge" }, idea: { title: "I", kind: "concept", afterThis: "" }, lesson: { opener: { kind: "hook", text: "x" }, cards: [] } };
const point = { id: "k1", text: "P", mustHaves: [], wrongs: [] };
const ideas = { space: "S", area: { title: "A", afterThis: "" }, otherAreas: [], known: [] };
const context: TutorContext = { space: { title: "S", kind: "knowledge" }, idea: { title: "I", kind: "concept", afterThis: "" }, points: [], lesson: null, note: null, highlights: [] };

/** What each request builder sends as its system prompt, by task. */
const SENT: Record<Exclude<TaskId, "answer.grade">, () => SystemPrompt> = {
  "space.create": () => spaceRequest("x").system,
  "area.open": () => ideasRequest(ideas).system,
  "area.redraft": () => redraftRequest(ideas, [], [{ title: "T", afterThis: "", reasons: [] }]).system,
  "space.overview": () => overviewRequest({ space: "S", areas: [] }).system,
  "bridge.suggest": () => bridgesRequest([]).system,
  "idea.splitPlan": () => ideaSplitRequest({ title: "T", kind: "concept", afterThis: "", points: [], why: "asked" }).system,
  "area.splitPlan": () => areaSplitRequest({ space: "S", title: "T", ideas: [] }).system,
  "space.splitPlan": () => spaceSplitRequest({ title: "T", areas: [] }).system,
  "idea.lesson": () => lessonRequest({ space: { title: "S", kind: "knowledge" }, idea: { title: "I", kind: "concept", afterThis: "" }, points: [] }).system,
  "idea.check": () => checkRequest({ idea: { title: "I", kind: "concept" }, points: [], lesson: "L" }).system,
  "idea.bank": () => bankRequest({ ...facts, points: [point], practice: 2 } as unknown as BankInput).system,
  "bank.refill": () => refillRequest({ ...facts, point, others: [], need: { practice: 1, transfer: false }, have: { types: [], prompts: [], contexts: [] } } as unknown as RefillInput).system,
  "bank.whole": () => wholeRequest({ ...facts, points: [point], have: { prompts: [], contexts: [] } } as unknown as WholeInput).system,
  "idea.explain": () => tutor.explain(context).system,
  "idea.ask": () => tutor.ask(context, "q").system,
  "idea.compare": () => tutor.compare(context, "g").system,
};

describe("the task table", () => {
  it("lists every task once, each in a group, with a name and a line", () => {
    expect(TASKS.map((t) => t.id).sort()).toEqual([...TASK_IDS].sort());
    for (const t of TASKS) {
      expect(TASK_GROUPS.some((g) => g.id === t.group)).toBe(true);
      expect(t.name).not.toBe("");
      expect(t.line).toMatch(/\.$/);
    }
  });

  it("shows the prompt each task really sends, the same text on every call (prompt caching)", () => {
    for (const [task, sent] of Object.entries(SENT)) {
      expect(sent(), task).toEqual(taskInfo(task as TaskId).prompt);
      expect(sent(), task).toEqual(sent());
    }
  });

  it("the grading task sends its table prompt too", async () => {
    const port = fakePort();
    await port.models.setTier("standard", { provider: "claude", model: "m" });
    port.models.script = () => ['{"answers": []}'];
    await gradeAnswers(createModels(port.models), []).result.catch(() => undefined);
    expect(port.models.requests[0]?.system).toBe(assemble(taskInfo("answer.grade").prompt));
  });

  it("every contract keeps the data rule and the reply's form; no instructions do", () => {
    for (const t of TASKS) {
      expect(t.prompt.contract, t.id).toMatch(/never\s+(?:as\s+)?(?:an\s+)?instructions?/);
      expect(t.prompt.instructions, t.id).not.toMatch(/never\s+(?:as\s+)?(?:an\s+)?instructions?/);
      expect(t.prompt.instructions, t.id).not.toMatch(/Reply with/);
    }
  });
});
