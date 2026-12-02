# 0001. The core, the interface and the desktop shell are separate parts

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

Jukpo runs on the desktop first and may reach other platforms later. What Jukpo knows and decides (the learning rules,
the record, what a model is asked) should not be written again for each one. It also has to be easy to test without a
window, a disk or a model.

## Decision

Three parts, each a folder under `src/`:

- **`src/core`**: what Jukpo knows and decides, in plain TypeScript. No platform code: no `node:*`, `electron`,
  `react`, DOM, `window`, `process` or `fetch`, and no `Date.now()`, `new Date()` or `Math.random()`. It reaches the
  outside only through the interfaces in `src/core/port.ts` (files, clock, models, shell).
- **`src/ui`**: the React interface. It sees the core only through its public face, `src/core/index.ts`.
- **`src/desktop`** (with `src/preload`): the Electron shell. It implements the port in the main process and hands it
  to the window over the bridge ([0002](0002-untrusted-window-one-bridge.md)).

Three checks keep this true, so a break fails `npm run verify` rather than waiting for review:

- ESLint (`eslint.config.mjs`): relative imports only in the core, no platform globals, time from the clock port, and
  the UI imports the core only from its index.
- A core-only TypeScript program (`tsconfig.core.json`: ES2023, no DOM, no Node types).
- `tests/purity/`: small probe files that each try to reach the platform one way and must be rejected, plus one clean
  probe that must pass, so the test cannot pass by rejecting everything.

## Consequences

- The core is tested on its own with Vitest, quickly, against a fake port.
- Another shell would implement the port and reuse the core and the interface as they are.
- A new capability starts as a port method. It touches the port, the bridge table, the desktop implementation and the
  fake used in tests.
- Time and randomness come in through the port, so replaying a test gives the same result.

## Alternatives considered

- **One Electron app with no boundary.** Faster to start, but nothing stops platform code from spreading into the
  rules, and a second shell would mean untangling it.
- **A folder per feature**, each with its own core, interface and shell code. Features would stay together, but the
  boundary would be drawn many times and checked less simply.
