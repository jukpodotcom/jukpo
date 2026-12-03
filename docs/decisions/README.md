# Decisions

The choices that shape Jukpo's structure, one file each: what was decided, why, and what it costs. Read the ones that
touch your change before making it.

| #                                             | Decision                                                                        | Status   |
| --------------------------------------------- | ------------------------------------------------------------------------------- | -------- |
| [0001](0001-core-interface-and-shell.md)      | The core, the interface and the desktop shell are separate parts                | Accepted |
| [0002](0002-untrusted-window-one-bridge.md)   | The window is untrusted and reaches the machine through one typed table         | Accepted |
| [0003](0003-the-learning-record.md)           | The learning record is a log of events per device, replayed to one state        | Accepted |
| [0004](0004-providers-through-own-apps.md)    | Models are reached through the person's own apps                                | Accepted |
| [0005](0005-intents-and-sessions.md)          | Changes and screens go through intents and one session object each              | Accepted |
| [0006](0006-ui-grouped-by-area.md)            | The interface is grouped by area of the app, not by kind of file                | Accepted |
| [0007](0007-questions-written-for-targets.md) | A question is written for a target, of a type code chooses, and checked by code | Accepted |

## Adding one

Copy the shape of an existing file and take the next number. Write one when a change picks a structure others will
build on (a boundary, a protocol, where data lives, how something is stored), and the reason would not be obvious from
the code. A decision is never edited to say something else: a later one replaces it, and its status says so
("Replaced by 0007").

Status is **Proposed** until the change that follows it is merged, then **Accepted**.
