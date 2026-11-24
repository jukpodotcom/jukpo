import { describe, expect, it } from "vitest";
import { learnerMessage } from "./learner-message";
import { ModelError } from "./models/model-error";
import { RecordError } from "./record/context";

describe("learnerMessage", () => {
  it("drops the leading code and keeps the words", () => {
    expect(learnerMessage(new Error("SIGNED_OUT: Claude is not signed in."))).toBe("Claude is not signed in.");
    expect(learnerMessage(new ModelError("TIMEOUT", "It took too long."))).toBe("It took too long.");
    expect(learnerMessage(new RecordError("read-only", "This Space was made by a newer Jukpo."))).toBe("This Space was made by a newer Jukpo.");
  });
  it("drops a transport's prefix before the code", () => {
    expect(learnerMessage(new Error("Error invoking remote method 'x': Error: NOT_INSTALLED: Claude is not installed."))).toBe("Claude is not installed.");
  });
  it("keeps a plain message as it is, with no stack", () => {
    const e = new Error("The folder is full.");
    expect(learnerMessage(e)).toBe("The folder is full.");
  });
  it("reads values that are not errors", () => {
    expect(learnerMessage("disk gone")).toBe("disk gone");
    expect(learnerMessage(undefined)).toBe("Something went wrong.");
    expect(learnerMessage(null)).toBe("Something went wrong.");
  });
  it("falls back when there are no words", () => {
    expect(learnerMessage(new Error(""))).toBe("Something went wrong.");
    expect(learnerMessage(new Error("FAILED: "))).toBe("Something went wrong.");
    expect(learnerMessage(new RecordError("invalid", ""))).toBe("Something went wrong.");
  });
});
