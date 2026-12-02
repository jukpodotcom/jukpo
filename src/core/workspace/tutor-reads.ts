/**
 * A tutor's reply on screen is the idea's material on screen: it counts as read until it goes, like the lesson's cards.
 *
 * Owns: which reply this device counts as on screen (notes/reads, `tutorKey`). Hides: when a reply is on screen. A
 * reply asked for finishes and is kept when the learner leaves its idea's page (they find it there when they come
 * back), so it is on screen only while that page is, and only while its session offers the tutor (`IdeaSession.tutor`,
 * what the page draws it by: Explain it, for one, hides it). A caller may rely on: the tutor's and the study's changes
 * are watched here; `check` is for a route change, `beat` keeps a reply on screen counted as read now.
 */
import type { IdeaId } from "../ids";
import type { NotesDevice } from "../notes/notes-device";
import { setShown, tutorKey } from "../notes/reads";
import type { Study } from "../study/study";
import type { Tutor } from "../tutor";
import type { Route } from "./route";

export interface TutorReads {
  /** The route changed: a reply off screen stops being read, one back on screen is read again. */
  check(): void;
  /** The window's heartbeat: the reply on screen is still being read. */
  beat(): void;
}

export interface TutorReadsDeps {
  readonly tutor: Tutor;
  readonly study: Study;
  readonly route: () => Route;
  readonly device: NotesDevice;
  readonly now: () => number;
}

export function watchTutorReads({ tutor, study, route, device, now }: TutorReadsDeps): TutorReads {
  let shown: IdeaId | null = null;
  const read = (idea: IdeaId, on: boolean) =>
    device.update((d) => ({ ...d, reads: setShown(d.reads, tutorKey(idea), on, now()) }));
  const check = () => {
    const reply = tutor.state();
    const here = route();
    const session = study.state();
    const idea =
      reply &&
      reply.text !== "" &&
      here.page === "idea" &&
      here.idea === reply.idea &&
      session?.idea === reply.idea &&
      session.tutor
        ? reply.idea
        : null;
    if (idea === shown) return;
    if (shown) read(shown, false);
    shown = idea;
    if (idea) read(idea, true);
    void study.outside.readsChanged();
  };
  tutor.subscribe(check);
  study.subscribe(check);
  return {
    check,
    beat() {
      if (shown) read(shown, true);
    },
  };
}
