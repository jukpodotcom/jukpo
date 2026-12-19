import { describe, expect, it } from "vitest";
import { Style } from "@capacitor/status-bar";
import { statusBarStyleOver } from "./status-bar";

describe("statusBarStyleOver", () => {
  it("uses light text over dark theme backgrounds", () => {
    expect(statusBarStyleOver("rgb(26, 27, 38)")).toBe(Style.Dark);
    expect(statusBarStyleOver("rgb(0, 43, 54)")).toBe(Style.Dark);
  });

  it("uses dark text over light theme backgrounds", () => {
    expect(statusBarStyleOver("rgb(255, 252, 239)")).toBe(Style.Light);
    expect(statusBarStyleOver("rgba(225, 226, 231, 1)")).toBe(Style.Light);
  });

  it("leaves the choice to the system when the colour cannot be read", () => {
    expect(statusBarStyleOver("color(display-p3 0.1 0.1 0.1)")).toBe(Style.Default);
  });
});
