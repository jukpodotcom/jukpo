/**
 * What a learner reads when Delete forever is refused because another Space
 * still shows ideas kept in the going Space's logs.
 *
 * Hides: that the record's refusal names those Spaces by id (`RecordError`'s
 * `readers`). The words are made here, with the titles, as the error's own
 * words, so `learnerMessage` shows them like any other.
 */
import { RecordError } from "../record/context";

/**
 * `e` unchanged unless it is that refusal; then the same refusal with the sentence. `titleOf` is undefined for a Space
 * not listed.
 */
export function stillReadWords(e: unknown, going: string, titleOf: (id: string) => string | undefined): unknown {
  if (!(e instanceof RecordError) || e.readers.length === 0) return e;
  const name = (id: string) => `“${titleOf(id) || "another Space"}”`;
  return new RecordError(
    e.code,
    `${name(going)} can't be deleted yet: ${e.readers.map(name).join(", ")} still shows ideas kept here.`,
    e.readers,
  );
}
