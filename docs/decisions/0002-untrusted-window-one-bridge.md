# 0002. The window is untrusted and reaches the machine through one typed table

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

The window shows Markdown and diagrams a model wrote, and text from files the person's sync tool brought in. Any of
that could carry script. If the window could run a command, open a path or follow a URL of its choosing, a bad lesson
could act on the person's computer.

## Decision

The window runs sandboxed with context isolation and no Node. It is given one object, `window.jukpo`, which is the port
itself. Every method that crosses is listed, with its argument types, in one table in `src/desktop/bridge.ts`:

- The preload builds `window.jukpo` from the table and nothing else (`src/preload`).
- The main process answers a call only if it is in the table, comes from the top frame of the app's own page, and
  passes `checkArgs` (`src/desktop/serve.ts`).
- Each section of the table must match its port interface, so a method added to the port without validation is a
  compile error.
- Operations are fixed. A link is chosen by provider id from the core's table, never taken from the window. Record
  paths have one spelling (`record-path.ts`) so the erasure rule and the file system read a name alike. The record
  side of the port has no remove and no unconditional write.
- Errors that cross carry a code and a relative path, never an absolute one.
- The one address a person may type, an OpenAI-compatible base URL, is validated in the main process on every path
  (save, load, use) and only used to talk to that server.
- Model text is drawn by React from a parsed tree, never as HTML. The one exception, Mermaid's SVG, passes a strict
  allow-list (`ui/content/prose/svg.ts`): scripts, `foreignObject`, images, links, animation, event handlers, any
  `href` that leaves the picture, anything in an attribute or CSS value that could fetch, and CSS escapes are removed.

## Consequences

- Adding a method means adding a row, with its validation, to the table. It is a small cost for one place to read
  everything the window can do.
- The core cannot overwrite or delete a record file by mistake, because the port offers no way to.
- The bridge file is pure (no Node, no Electron), so the sandboxed preload can import it.

## Alternatives considered

- **A generic "run this" channel** with checks inside the handler. Shorter, but nothing says what the window may do,
  and each handler would need its own care.
- **Turning on Node in the window** and trusting the page. Rejected: the page shows model output.
