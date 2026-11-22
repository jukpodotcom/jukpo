import { expect, it } from "vitest";
import { commandToOpen, createOpener } from "./openurl";

const url = "https://auth.example.com/oauth?client=a&state=b&redirect=http%3A%2F%2Flocalhost";

it("Windows opens the address with rundll32's FileProtocolHandler, as one argument, never through cmd", () => {
  expect(commandToOpen("win32", url)).toEqual({ program: "rundll32", args: ["url.dll,FileProtocolHandler", url] });
});

it("macOS uses open and everything else xdg-open", () => {
  expect(commandToOpen("darwin", url)).toEqual({ program: "open", args: [url] });
  expect(commandToOpen("linux", url)?.program).toBe("xdg-open");
});

it("only http(s) addresses are opened", () => {
  for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "calc.exe", "", "ftp://x"]) {
    expect(commandToOpen("win32", bad)).toBeNull();
  }
  const started: string[][] = [];
  createOpener("win32", (program, args) => started.push([program, ...args]))("file:///x");
  expect(started).toEqual([]);
  createOpener("win32", (program, args) => started.push([program, ...args]))(url);
  expect(started).toEqual([["rundll32", "url.dll,FileProtocolHandler", url]]);
});
