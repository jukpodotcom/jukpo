/** Fake CLIs for the e2e tests, found on a PATH of their own under a HOME of their own, so no test reaches the real ones. */
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { OVERVIEW_MARKER, SPACE_MARKER } from "../../src/core";
import { installFakeClaude } from "../../src/desktop/models/fake-claude";

const CODEX = (account: string, models: string) => `#!/usr/bin/env node
if (process.argv[2] === "mcp") { console.log("[]"); process.exit(0); }
const rl = require("node:readline").createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const m = JSON.parse(line);
  const reply = (result) => console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
  if (m.method === "initialize") reply({ userAgent: "fake" });
  if (m.method === "account/read") reply({ account: ${account} });
  if (m.method === "model/list") reply({ data: ${models} });
});
`;

/** An `agy` that starts and greets, then answers a new session as an agent nobody is signed in to does; or, while a file called `agy-error` is beside it, as one that cannot reach its service. */
const AGY_SIGNED_OUT = `#!/usr/bin/env node
const { existsSync } = require("node:fs");
const broken = () => existsSync(require("node:path").join(__dirname, "agy-error"));
const rl = require("node:readline").createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const m = JSON.parse(line);
  if (m.method === "initialize") console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { authMethods: [{ id: "oauth-personal" }] } }));
  else if (m.id !== undefined) console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: broken() ? { code: -32603, message: "internal error: could not reach the Antigravity service" } : { code: -32000, message: "authentication required" } }));
});
`;

const effort = (e: string) => ({ reasoningEffort: e });
const LEVELLED = JSON.stringify([{ model: "gpt-5.5", displayName: "GPT-5.5", supportedReasoningEfforts: ["low", "medium", "high"].map(effort) }, { model: "gpt-mini", displayName: "GPT Mini", supportedReasoningEfforts: [] }]);

/** Which of the providers' states a test wants to see. */
export type Scene =
  /** Claude signed in (3 models), Codex signed out, no Antigravity: the models diagnostics test's. */
  | "signed-in-claude"
  /** Claude signed out (and able to sign in), Codex signed in with models at levels, no Antigravity. */
  | "settings"
  /** Claude whose status cannot be read (an error), no Codex, Antigravity there and signed out: the states a provider card has besides working. */
  | "provider-states";

export async function fakeEnvironment(root: string, scene: Scene) {
  const bin = join(root, "fakebin");
  const codex = join(bin, "codex");
  if (scene === "signed-in-claude") {
    await installFakeClaude(bin, { auth: { loggedIn: true, email: "a@b.c", subscriptionType: "pro" }, reply: ["Hi ", "there"] });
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

// ---- the Spaces' model: a fake claude that answers what the drafting module asks, with canned JSON -----------------------------

const json = (value: unknown) => JSON.stringify(value);
/** The reply cut into pieces, as a stream: the pieces are what makes partial results show. */
const pieces = (text: string, n = 6) => Array.from({ length: n }, (_, i) => text.slice(Math.floor((text.length * i) / n), Math.floor((text.length * (i + 1)) / n)));

export const CANNED = {
  space: json({
    title: "Photosynthesis",
    // An icon the model picks: kept only when the learner's words (or the title) made it a candidate.
    icon: "leaf",
    areas: [
      { title: "Light reactions", afterThis: "Explain how light becomes chemical energy." },
      { title: "Calvin cycle", afterThis: "Trace how carbon dioxide becomes sugar." },
      { title: "Chloroplast structure", afterThis: "Say where each stage happens." },
      { title: "Limiting factors", afterThis: "Predict what slows photosynthesis." },
    ],
    // After the areas, so the areas are what streams first.
    contexts: ["a greenhouse", "a school lab", "a vegetable garden", "a rainforest", "a farm field", "a kitchen windowsill"],
  }),
  light: json({
    ideas: [
      { title: "Photosystem II", kind: "concept", afterThis: "Say how light starts the electron flow.", sampleQuestion: "How does light start the electron flow?", keyPoints: ["Chlorophyll absorbs light", "Water is split to replace electrons"], buildsOn: [] },
      { title: "Electron transport", kind: "procedure", afterThis: "Follow the electrons to NADPH.", sampleQuestion: "Where do the electrons end up?", keyPoints: ["Electrons pass down a chain", "They end on NADPH, while a proton gradient builds for ATP"], buildsOn: ["Photosystem II"] },
      { title: "Proton gradient", kind: "concept", afterThis: "Explain how protons store energy.", sampleQuestion: "How do protons store energy?", keyPoints: ["Protons are pumped into the thylakoid", "The gradient drives ATP synthase"], buildsOn: ["Electron transport"] },
      { title: "ATP synthase", kind: "fact", afterThis: "Name what makes ATP.", sampleQuestion: "What makes ATP?", keyPoints: ["Protons flow back through it", "It joins ADP and phosphate"], buildsOn: ["Proton gradient"] },
    ],
  }),
  calvin: json({
    ideas: [
      { title: "Carbon fixation", kind: "concept", afterThis: "Say how CO2 is captured.", sampleQuestion: "How is CO2 captured?", keyPoints: ["RuBisCO attaches CO2 to RuBP", "The product splits into two 3-PGA"], buildsOn: [] },
      { title: "Reduction phase", kind: "procedure", afterThis: "Show where ATP and NADPH are used.", sampleQuestion: "Where are ATP and NADPH used?", keyPoints: ["ATP and NADPH from the light reactions reduce 3-PGA", "G3P is the sugar that leaves"], buildsOn: ["Carbon fixation"] },
      { title: "Regeneration of RuBP", kind: "procedure", afterThis: "Explain how the cycle restarts.", sampleQuestion: "How does the cycle restart?", keyPoints: ["ATP rebuilds RuBP from G3P", "Five of every six G3P are recycled"], buildsOn: ["Reduction phase"] },
    ],
  }),
  /** An area too big for one: the model answers with two sibling areas of five ideas each, ten in all. */
  big: json({
    areas: [
      { title: "Membranes", afterThis: "Say what the membranes do.", ideas: ["Outer membrane", "Inner membrane", "Thylakoid membrane", "Lumen", "Stroma"].map((title, i) => ({ title, kind: "fact", afterThis: `Name what ${title.toLowerCase()} holds.`, sampleQuestion: `What does the ${title.toLowerCase()} hold?`, keyPoints: [`${title} is one place`, `It has its own job`], buildsOn: i > 0 ? [["Outer membrane", "Inner membrane", "Thylakoid membrane", "Lumen"][i - 1]] : [] })) },
      { title: "Stages", afterThis: "Say where each stage happens.", ideas: ["Light capture site", "Electron chain site", "ATP making site", "Carbon fixing site", "Sugar exit"].map((title) => ({ title, kind: "concept", afterThis: `Explain why ${title.toLowerCase()} is where it is.`, sampleQuestion: `Why is the ${title.toLowerCase()} there?`, keyPoints: [`The ${title.toLowerCase()} needs its place`, "The place suits the job"], buildsOn: [] })) },
    ],
  }),
  /** The big picture: about 300 words. */
  overview: Array.from({ length: 15 }, (_, i) => `Plants turn light into food, and part ${i + 1} of the map shows how the stages hand over to each other.`).join(" "),
  bridges: json({ bridges: [{ pair: "p1", sentence: "Both depend on the ATP and NADPH made when light is captured." }] }),
};

/** The replies the drafting module's three requests get, told apart by words in their own prompts. */
const SPACES_REPLIES = (delay: number) => [
  { when: SPACE_MARKER, reply: pieces(CANNED.space, 8), pieceDelayMs: delay },
  { when: 'Area to open: "Light reactions"', reply: pieces(CANNED.light, 8), pieceDelayMs: delay },
  { when: 'Area to open: "Calvin cycle"', reply: pieces(CANNED.calvin, 6), pieceDelayMs: delay },
  { when: 'Area to open: "Chloroplast structure"', reply: pieces(CANNED.big, 8), pieceDelayMs: delay },
  { when: OVERVIEW_MARKER, reply: [CANNED.overview] },
  { when: "look for real connections", reply: [CANNED.bridges] },
];

/** A signed-in fake claude (aliases haiku and sonnet) that answers the Spaces' drafting, and the device-folder settings that choose it for the Fast and Standard tiers. */
export async function fakeSpacesModel(root: string, delay = 70) {
  const bin = join(root, "fakebin");
  const claude = await installFakeClaude(bin, { auth: { loggedIn: true, email: "a@b.c", subscriptionType: "pro" }, replies: SPACES_REPLIES(delay) });
  const codex = join(bin, "codex");
  await writeFile(codex, CODEX("null", "[]"));
  await chmod(codex, 0o755);
  const home = join(root, "fakehome");
  await mkdir(home, { recursive: true });
  return {
    env: { PATH: `${bin}:${dirname(process.execPath)}`, HOME: home },
    claude,
    /** Put in `launch({ before })`: the tiers' models, as Settings would keep them. */
    async choose(device: string) {
      const file = join(device, "settings.json");
      const old = JSON.parse(await readFile(file, "utf8").catch(() => "{}"));
      await mkdir(device, { recursive: true });
      await writeFile(file, json({ ...old, models: { tiers: { standard: { provider: "claude", model: "sonnet" }, fast: { provider: "claude", model: "haiku" } } } }));
    },
    replies: SPACES_REPLIES,
  };
}
