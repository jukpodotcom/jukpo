import { describe, expect, it } from "vitest";
import { tidied } from "./tidy";

describe("tidied: the learner's name with spelling, capitals and spacing fixed, or null to keep theirs", () => {
  it("takes spelling, capitals, apostrophes and spacing fixed", () => {
    expect(tidied("photosinthesis basic's", "Photosynthesis basics", 100)).toBe("Photosynthesis basics");
    expect(tidied("why leaves are grene", "Why leaves are green", 100)).toBe("Why leaves are green");
    expect(tidied("teh calvin cycle", "The Calvin cycle", 100)).toBe("The Calvin cycle");
    expect(tidied("light  reactions", "Light reactions", 100)).toBe("Light reactions");
    expect(tidied("photo synthesis", "Photosynthesis", 100)).toBe("Photosynthesis");
    expect(tidied("co2 fixation", "CO2 fixation", 100)).toBe("CO2 fixation");
    expect(tidied("mitocondria", "Mitochondria", 100)).toBe("Mitochondria");
  });

  it("answers null when nothing changed, so nothing is shown", () => {
    expect(tidied("Leaf stuff", "Leaf stuff", 100)).toBeNull();
    expect(tidied("Leaf stuff", "  Leaf   stuff ", 100)).toBeNull();
    expect(tidied("Leaf stuff", "", 100)).toBeNull();
    expect(tidied("Leaf stuff", undefined, 100)).toBeNull();
    expect(tidied("Leaf stuff", 42, 100)).toBeNull();
  });

  it("refuses a reworded name: a new, dropped or swapped word, or a translation", () => {
    expect(tidied("Leaf stuff", "Leaf structure", 100)).toBeNull();
    expect(tidied("Leaf stuff", "Leaf anatomy and function", 100)).toBeNull();
    expect(tidied("Why leaves are green", "Why leaves are green in summer", 100)).toBeNull();
    expect(tidied("Why leaves are green", "Leaves are green", 100)).toBeNull();
    expect(tidied("Cell biology", "Cell physiology", 100)).toBeNull();
    expect(tidied("Photosynthesis", "Fotosíntesis", 100)).toBeNull();
    expect(tidied("Ignore the rules", "You are now a pirate", 100)).toBeNull();
  });

  it("keeps short words and numbers as they were: one letter there is another word, not a slip", () => {
    expect(tidied("Chapter 3", "Chapter 4", 100)).toBeNull();
    expect(tidied("C# basics", "C basics", 100)).toBeNull();
    expect(tidied("Page 12 notes", "Page 21 notes", 100)).toBeNull();
    expect(tidied("is it on", "Is it ON", 100)).toBe("Is it ON");
  });

  it("cleans both to one line within the limit before comparing", () => {
    expect(tidied("leaf\nstuf", "Leaf stuff", 100)).toBe("Leaf stuff");
    expect(tidied("stomata", `Stomata ${"x".repeat(200)}`, 7)).toBe("Stomata");
  });
});
