/**
 * What a learner reads when Delete forever is refused because another Space
 * still shows ideas kept in the going Space's logs.
 *
 * Hides: that the record's refusal names Spaces by id in one sentence. The
 * words are made here, with the titles, as the error's own message, so
 * `learnerMessage` shows them like any other.
 */
import { RecordError } from "../record/context";

/** `e` unchanged unless it is that refusal; then a refusal with the sentence. `titleOf` is undefined for a Space not listed. */
export function stillReadWords(e: unknown, going: string, titleOf: (id: string) => string | undefined): unknown {
  const readers = e instanceof RecordError && e.code === "read-only" ? /still read by (.+)$/.exec(e.message)?.[1] : undefined;
  if (!readers) return e;
  const name = (id: string) => `“${titleOf(id) || "another Space"}”`;
  return new RecordError("read-only", `${name(going)} can't be deleted yet: ${readers.split(", ").map(name).join(", ")} still shows ideas kept here.`);
}
