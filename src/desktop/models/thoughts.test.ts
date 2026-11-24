import { describe, expect, it } from "vitest";
import { THOUGHTS_CAP } from "../../core/port";
import { TASKS } from "../../core/tasks";
import { createThoughts } from "./thoughts";

const THINKING_TASKS = TASKS.rows.filter((t) => t.thoughts).map((t) => t.id);

describe("which tasks may show their thoughts", () => {
  it("are the lesson, the tutor, the drafting and splits, grading and the lesson check", () => {
    expect([...THINKING_TASKS].sort()).toEqual(["answer.grade", "area.open", "area.redraft", "area.splitPlan", "idea.ask", "idea.check", "idea.compare", "idea.explain", "idea.lesson", "idea.splitPlan", "space.create", "space.overview", "space.splitPlan"]);
  });
  it("never the question tasks (their thoughts hold questions and answers), nor bridges, nor a task that is not in the table", () => {
    for (const task of ["idea.bank", "bank.refill", "bank.whole", "bridge.suggest", "diagnostics", "", "idea.lesson ", "IDEA.LESSON"]) {
      const t = createThoughts(task, true);
      expect(t.add("a question and its answer")).toBe(false);
      expect(t.text()).toBe("");
    }
    // every listed task is a real one, and may show them
    for (const task of THINKING_TASKS) expect(TASKS.has(task) && TASKS.mayShowThoughts(task)).toBe(true);
  });
});

describe("thoughts held for one call", () => {
  it("collect pieces as plain text, exactly as sent", () => {
    const t = createThoughts("idea.lesson", true);
    expect(t.add("Let me <b>think</b> ")).toBe(true);
    t.add("# about it");
    expect(t.text()).toBe("Let me <b>think</b> # about it");
  });
  it("when the learner has turned them off are nothing at all", () => {
    const t = createThoughts("idea.lesson", false);
    expect(t.add("secret")).toBe(false);
    expect(t.text()).toBe("");
  });
  it("keep only the last THOUGHTS_CAP characters, however much is thought", () => {
    const t = createThoughts("idea.explain", true);
    for (let i = 0; i < 50; i++) t.add("x".repeat(1000));
    t.add("END");
    expect(t.text()).toHaveLength(THOUGHTS_CAP);
    expect(t.text().endsWith("xEND")).toBe(true);
  });
  it("never begin with half of a surrogate pair", () => {
    const t = createThoughts("idea.explain", true);
    t.add("a" + "😀".repeat(THOUGHTS_CAP / 2));
    const first = t.text().charCodeAt(0);
    expect(first >= 0xdc00 && first <= 0xdfff).toBe(false);
  });
  it("are forgotten on clear", () => {
    const t = createThoughts("idea.lesson", true);
    t.add("x");
    t.clear();
    expect(t.text()).toBe("");
  });
});
