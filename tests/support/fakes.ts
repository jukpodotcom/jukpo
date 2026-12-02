/**
 * Fake CLIs for the e2e tests, found on a PATH of their own under a HOME of their own, so no test reaches the real
 * ones.
 */
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { SPACE_MARKER } from "../../src/core/drafting";
import { DRAFTING_REPLIES } from "./canned/drafting";
import { SPLIT_REPLIES } from "./canned/splits";
import { installFakeClaude } from "../../src/desktop/models/fake-claude";
import { LESSON_REPLIES } from "./canned/lessons";
import { GRADING_REPLIES } from "./canned/grading";
import { TUTOR_REPLIES } from "./canned/tutor";

const CODEX = (account: string, models: string, rateLimits = "{ rateLimits: {} }") => `#!/usr/bin/env node
if (process.argv[2] === "mcp") { console.log("[]"); process.exit(0); }
const rl = require("node:readline").createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const m = JSON.parse(line);
  const reply = (result) => console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
  if (m.method === "initialize") reply({ userAgent: "fake" });
  if (m.method === "account/read") reply({ account: ${account} });
  if (m.method === "model/list") reply({ data: ${models} });
  if (m.method === "account/rateLimits/read") reply(${rateLimits});
});
`;

/** An `agy` signed in, with one model, that answers anything else with an empty result: it reports no plan usage. */
const AGY_SIGNED_IN = `#!/usr/bin/env node
const rl = require("node:readline").createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  const models = { availableModels: [{ modelId: "gemini-pro", name: "Gemini Pro" }] };
  const session = { sessionId: "s", models };
  const result = m.method === "initialize" ? { authMethods: [] } : m.method === "session/new" ? session : {};
  console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
});
`;

/**
 * Plans for the usage screens beside the Spaces' fake `claude` in `bin`: a Codex signed in on Plus whose limits are
 * reported (a session 36% used, a week 12%), and an Antigravity signed in that reports none.
 */
export async function fakePlans(bin: string) {
  const at = (hours: number) => Math.floor(Date.now() / 1000 + hours * 3600);
  const limits = {
    rateLimits: {
      limitId: "codex",
      planType: "plus",
      primary: { usedPercent: 36, windowDurationMins: 300, resetsAt: at(1.6) },
      secondary: { usedPercent: 12, windowDurationMins: 10_080, resetsAt: at(80) },
      credits: { hasCredits: false, unlimited: false, balance: null },
    },
    rateLimitsByLimitId: null,
    rateLimitResetCredits: { availableCount: 1, credits: null },
  };
  await writeFile(
    join(bin, "codex"),
    CODEX('{ type: "chatgpt", email: "c@d.e", planType: "plus" }', LEVELLED, JSON.stringify(limits)),
  );
  await writeFile(join(bin, "agy"), AGY_SIGNED_IN);
  await chmod(join(bin, "codex"), 0o755);
  await chmod(join(bin, "agy"), 0o755);
}

/**
 * An `agy` that starts and greets, then answers a new session as an agent nobody is signed in to does; or, while a file
 * called `agy-error` is beside it, as one that cannot reach its service.
 */
const AGY_SIGNED_OUT = `#!/usr/bin/env node
const { existsSync } = require("node:fs");
const broken = () => existsSync(require("node:path").join(__dirname, "agy-error"));
const rl = require("node:readline").createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const m = JSON.parse(line);
  const reply = (body) => console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...body }));
  const unauthenticated = { code: -32000, message: "authentication required" };
  const broke = { code: -32603, message: "internal error: could not reach the Antigravity service" };
  if (m.method === "initialize") reply({ result: { authMethods: [{ id: "oauth-personal" }] } });
  else if (m.id !== undefined) reply({ error: broken() ? broke : unauthenticated });
});
`;

const effort = (e: string) => ({ reasoningEffort: e });
const LEVELLED = JSON.stringify([
  { model: "gpt-5.5", displayName: "GPT-5.5", supportedReasoningEfforts: ["low", "medium", "high"].map(effort) },
  { model: "gpt-mini", displayName: "GPT Mini", supportedReasoningEfforts: [] },
]);

/** Which of the providers' states a test wants to see. */
export type Scene =
  /** Claude signed in (3 models), Codex signed out, no Antigravity: the models diagnostics test's. */
  | "signed-in-claude"
  /** Claude signed out (and able to sign in), Codex signed in with models at levels, no Antigravity. */
  | "settings"
  /**
   * Claude whose status cannot be read (an error), no Codex, Antigravity there and signed out: the states a provider
   * card has besides working.
   */
  | "provider-states";

export async function fakeEnvironment(root: string, scene: Scene) {
  const bin = join(root, "fakebin");
  const codex = join(bin, "codex");
  if (scene === "signed-in-claude") {
    await installFakeClaude(bin, {
      auth: { loggedIn: true, email: "a@b.c", subscriptionType: "pro" },
      reply: ["Hi ", "there"],
    });
    await writeFile(codex, CODEX("null", "[]"));
  } else if (scene === "provider-states") {
    await installFakeClaude(bin, { auth: null, reply: ["ok"] });
    await writeFile(join(bin, "agy"), AGY_SIGNED_OUT);
    await chmod(join(bin, "agy"), 0o755);
  } else {
    await installFakeClaude(bin, { auth: { loggedIn: false }, login: "ok", reply: ["ok"] });
    await writeFile(codex, CODEX('{ type: "chatgpt", email: "c@d.e", planType: "plus" }', LEVELLED));
  }
  if (scene !== "provider-states") await chmod(codex, 0o755);
  const home = join(root, "fakehome");
  await mkdir(home, { recursive: true });
  return { PATH: `${bin}:${dirname(process.execPath)}`, HOME: home };
}

// ---- the Spaces' model: a fake claude that answers what the drafting module asks, with canned JSON
// -----------------------------

const json = (value: unknown) => JSON.stringify(value);
/** The reply cut into `n` pieces, as a stream: the pieces are what makes partial results show. */
export const pieces = (text: string, n = 6) =>
  Array.from({ length: n }, (_, i) =>
    text.slice(Math.floor((text.length * i) / n), Math.floor((text.length * (i + 1)) / n)),
  );

export const CANNED = {
  space: json({
    title: "Photosynthesis",
    // An icon the model picks: kept only when the learner's words (or the title) made it a candidate.
    icon: "leaf",
    // A hue the model picks for the subject (written as the Space's colour).
    hue: 150,
    areas: [
      { title: "Light reactions", afterThis: "Explain how light becomes chemical energy." },
      { title: "Calvin cycle", afterThis: "Trace how carbon dioxide becomes sugar." },
      { title: "Chloroplast structure", afterThis: "Say where each stage happens." },
      { title: "Limiting factors", afterThis: "Predict what slows photosynthesis." },
    ],
    // After the areas, so the areas are what streams first.
    contexts: [
      "a greenhouse",
      "a school lab",
      "a vegetable garden",
      "a rainforest",
      "a farm field",
      "a kitchen windowsill",
    ],
  }),
  /** A whole discipline asked about: which focused Space to start with. */
  ask: json({
    ask: {
      question: "Which part of chemistry do you want to start with?",
      choices: ["General chemistry", "Organic chemistry", "Physical chemistry", "Biochemistry"],
    },
  }),
  light: json({
    ideas: [
      {
        title: "Photosystem II",
        kind: "concept",
        afterThis: "Say how light starts the electron flow.",
        sampleQuestion: "How does light start the electron flow?",
        keyPoints: ["Chlorophyll absorbs light", "Water is split to replace electrons"],
        buildsOn: [],
      },
      {
        title: "Electron transport",
        kind: "procedure",
        afterThis: "Follow the electrons to NADPH.",
        sampleQuestion: "Where do the electrons end up?",
        keyPoints: ["Electrons pass down a chain", "They end on NADPH, while a proton gradient builds for ATP"],
        buildsOn: ["Photosystem II"],
      },
      {
        title: "Proton gradient",
        kind: "concept",
        afterThis: "Explain how protons store energy.",
        sampleQuestion: "How do protons store energy?",
        keyPoints: ["Protons are pumped into the thylakoid", "The gradient drives ATP synthase"],
        buildsOn: ["Electron transport"],
      },
      {
        title: "ATP synthase",
        kind: "fact",
        afterThis: "Name what makes ATP.",
        sampleQuestion: "What makes ATP?",
        keyPoints: ["Protons flow back through it", "It joins ADP and phosphate"],
        buildsOn: ["Proton gradient"],
      },
    ],
  }),
  calvin: json({
    ideas: [
      {
        title: "Carbon fixation",
        kind: "concept",
        afterThis: "Say how CO2 is captured.",
        sampleQuestion: "How is CO2 captured?",
        keyPoints: ["RuBisCO attaches CO2 to RuBP", "The product splits into two 3-PGA"],
        buildsOn: [],
      },
      {
        title: "Reduction phase",
        kind: "procedure",
        afterThis: "Show where ATP and NADPH are used.",
        sampleQuestion: "Where are ATP and NADPH used?",
        keyPoints: ["ATP and NADPH from the light reactions reduce 3-PGA", "G3P is the sugar that leaves"],
        buildsOn: ["Carbon fixation"],
      },
      {
        title: "Regeneration of RuBP",
        kind: "procedure",
        afterThis: "Explain how the cycle restarts.",
        sampleQuestion: "How does the cycle restart?",
        keyPoints: ["ATP rebuilds RuBP from G3P", "Five of every six G3P are recycled"],
        buildsOn: ["Reduction phase"],
      },
    ],
  }),
  bridges: json({
    bridges: [{ pair: "p1", sentence: "Both depend on the ATP and NADPH made when light is captured." }],
  }),
};

/** A Space the fake model makes for a line: its own title, and one area. */
const spaceTitled = (title: string) =>
  json({
    title,
    areas: [{ title: "First area", afterThis: "Say what it is." }],
    contexts: ["a lab", "a garden", "a classroom", "a farm", "a kitchen", "a hospital"],
  });

/** The replies the drafting module's three requests get, told apart by words in their own prompts. */
const SPACES_REPLIES = (delay: number, think = 0, thought?: string) => [
  // Narrowing at entry: "Chemistry" (asking allowed) is a question (a pick's request names "Chemistry" too, so the
  // picks come first); a pick, the words they said instead, and Keep (asking not allowed) are mapped.
  {
    when: 'JSON string: "Organic chemistry"\nThis is the part I picked',
    reply: pieces(spaceTitled("Organic chemistry"), 4),
    pieceDelayMs: delay,
  },
  {
    when: 'JSON string: "the periodic table"\nThis is the part I picked',
    reply: pieces(spaceTitled("The periodic table"), 4),
    pieceDelayMs: delay,
  },
  {
    when: 'JSON string: "Chemistry"\nAsking which part to start with is allowed.',
    reply: pieces(CANNED.ask, 4),
    pieceDelayMs: delay,
  },
  { when: 'JSON string: "Chemistry"\nAsking', reply: pieces(spaceTitled("Chemistry"), 4), pieceDelayMs: delay },
  { when: SPACE_MARKER, reply: pieces(CANNED.space, 8), pieceDelayMs: delay },
  { when: 'Area to open: "Light reactions"', reply: pieces(CANNED.light, 8), pieceDelayMs: delay },
  { when: 'Area to open: "Calvin cycle"', reply: pieces(CANNED.calvin, 6), pieceDelayMs: delay },
  ...DRAFTING_REPLIES(pieces, delay),
  ...SPLIT_REPLIES,
  { when: "look for real connections", reply: [CANNED.bridges] },
  // A lesson streams in pieces too, so a test that gives the pieces a delay sees the waiting screen while it is
  // written.
  ...LESSON_REPLIES().map((r) => ({
    ...r,
    reply: pieces(r.reply.join(""), 6),
    pieceDelayMs: delay,
    thinkMs: think,
    ...(thought !== undefined ? { thought } : {}),
  })),
  ...GRADING_REPLIES(),
  ...TUTOR_REPLIES(),
];

/**
 * A signed-in fake claude (aliases haiku and sonnet) that answers the Spaces' drafting, and the device-folder settings
 * that choose it for the Fast and Standard tiers. Its replies stream at once unless `delay` (ms between pieces) is
 * given: only a test that watches a reply arrive needs one, and one that looks at a reply under way holds it open
 * instead (`holdUntil`), however slow the machine. `think`: each lesson's reply thinks this long first.
 */
export async function fakeSpacesModel(root: string, delay = 0, think = 0, thought?: string) {
  const bin = join(root, "fakebin");
  const claude = await installFakeClaude(bin, {
    auth: { loggedIn: true, email: "a@b.c", subscriptionType: "pro" },
    replies: SPACES_REPLIES(delay, think, thought),
  });
  const codex = join(bin, "codex");
  await writeFile(codex, CODEX("null", "[]"));
  await chmod(codex, 0o755);
  const home = join(root, "fakehome");
  await mkdir(home, { recursive: true });
  return {
    env: { PATH: `${bin}:${dirname(process.execPath)}`, HOME: home },
    claude,
    /** Put in `launch({ before })`: the tiers' models, as Settings would keep them. */
    async choose(device: string, models: { showThinking?: boolean } = {}) {
      const file = join(device, "settings.json");
      const old = JSON.parse(await readFile(file, "utf8").catch(() => "{}"));
      await mkdir(device, { recursive: true });
      await writeFile(
        file,
        json({
          ...old,
          models: {
            tiers: { standard: { provider: "claude", model: "sonnet" }, fast: { provider: "claude", model: "haiku" } },
            ...models,
          },
        }),
      );
    },
    /** The replies it was made with, for a test that puts its own before them. */
    replies: () => SPACES_REPLIES(delay, think, thought),
  };
}
