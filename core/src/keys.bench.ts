import { test } from "vitest";
import { deriveLoginKeys, newSalt } from "./user-keys";

test("deriveLoginKeys", async ({ annotate, bench }) => {
  const salt = await newSalt();
  const { latency } = await bench("deriveLoginKeys", async () => {
    await deriveLoginKeys("correct horse battery staple", salt);
  }).run({ iterations: 10, warmupIterations: 2, throws: true });
  const ms = (value: number) => value.toFixed(0);
  await annotate(
    `Key derivation: median ${ms(latency.p50)} ms (${ms(latency.min)} to ${ms(latency.max)}) ` +
      `over ${latency.samplesCount} runs`,
  );
});
