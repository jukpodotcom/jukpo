# Jukpo glossary

Jukpo is a local-first, end-to-end encrypted collaborative notes app synced through a self-hosted **Server**. New terms are added here in the slice that introduces them so every definition reflects active code.

## Core terms

**Page**:
A titled document made of structured content blocks inside a **Space**.
Code, wire, and storage identifiers keep the earlier `note` spelling (such as `NoteDoc`, the `SpaceTree` item kind `note`, the SQLite tables `notes`, `note_links`, `note_attachments`, `note_properties`, `note_tags`, and `note_search`, and the `noteMention` Yjs node), so existing local databases and synced documents stay readable.
_Avoid_: note, document, file

**Page property**:
A typed key-value field (`text`, `number`, `checkbox`, `date`, `list`, `tags`, or `page`) stored in a **Page**'s `Y.Map("properties")` and indexed locally in `note_properties`.
_Avoid_: frontmatter field, attribute, custom field

**Inline tag**:
An Obsidian-compatible `#tag` written directly inside a **Page**'s body text (outside code and links), highlighted inline and indexed alongside `tags` **Page properties** in `note_tags`.
_Avoid_: hashtag, label

**Space**:
A top-level, named container of **Pages** that is the single unit of sharing, permissions, and encryption.
_Avoid_: vault, brain, workspace, notebook

**User**:
A person with an identity on a **Server**.
_Avoid_: account (for the person)

**Account**:
A **User** as one **Device** knows them, pairing their identity with a **Server**.
_Avoid_: login, profile

**Device**:
A computer or phone a **User** owns.
_Avoid_: client, machine

**App**:
Jukpo installed on one **Device**, holding a full local copy of every **Space** it syncs.
_Avoid_: client

**Server**:
A self-hosted Jukpo server that orders changes, keeps history, and holds **User** identities without reading **Pages**.
_Avoid_: backend, host, instance

## Auth and keys

**Admin**:
A **User** who can invite, disable, and delete other **Users** and manage the **Server**, without reading other **Users**' **Pages**.
_Avoid_: superuser, root, owner

**Display name**:
The optional name a **User** goes by on their **Server**, shown in place of their username when set.
_Avoid_: nickname, full name

**Invite**:
A single-use, expiring link that lets one person create a **User** on a **Server**.
_Avoid_: signup link, referral

**Lease**:
The 7 days after a named event during which something is kept or allowed, such as the **Server** keeping a deleted **User**'s record so an **Admin** can undo the deletion.
_Avoid_: grace period, retention window

**Log in**:
Sign a **Device** in as a **User** on a **Server**.

**Log out**:
Sign a **Device** out of a **User** while keeping their local **Spaces** hidden on the **Device**.

**Password**:
The secret a **User** chooses to **Log in** and lock their keys.
_Avoid_: passphrase, PIN

**Recovery key**:
A 12-word secret shown once on a **Device** that unlocks a **User**'s **Pages** if they forget their **Password**.
_Avoid_: backup code, reset code

**Server name**:
The name an **Admin** gives a **Server**, shown in **Invites** and in the **App**.

**Setup code**:
A one-time code a fresh **Server** prints to create its first **Admin**.
_Avoid_: default password

## Pages and Spaces

**Attachment**:
A file embedded in a **Page**, encrypted under its **Space**'s key and synced apart from the **Page**'s text.
_Avoid_: blob, upload

**Comment**:
A **Member**'s remark on a span of a **Page**'s text, written beside the **Page** rather than in it, so its body and Markdown never change. Any **Member**, a **Reader** included, may comment.
_Avoid_: annotation, note (a **Page** is never a note)

**Comment thread**:
A **Comment** and the replies to it, open or resolved. Its creator, the **Owner**, and **Editors** may resolve or reopen it. Only a comment's author may edit or delete it; deleting the first deletes the whole thread. Edits and deletes physically erase superseded wording on the **Server** and synced **Devices** (`N19`), leaving only the latest wording or a content-free delete tombstone.
_Avoid_: discussion, conversation

**Version**:
A saved snapshot of a **Page**'s title, **Blocks**, and **Page properties**, taken after a pause in editing, during long
editing, and when the **Page** closes or the **App** quits. Older **Versions** thin out to one a day after 24 hours and
one a week after 30 days (`N11`). Restoring one is an ordinary, undoable edit to the **Page**.
_Avoid_: revision, snapshot (in UI text), backup

**Block**:
A single structured content unit inside a **Page** (such as a paragraph, heading, list, or link).

**Callout**:
A boxed **Block** with one of Obsidian's types (note, tip, warning, and the rest), an optional title, and optional
folding; it may hold other **Blocks**, another **Callout** included, but never sits in a table cell. Markdown writes it
as `> [!type]+ Title`.
_Avoid_: admonition, alert

**Toggle**:
A **Block** that folds the **Blocks** under its one-line summary, written in Markdown as `<details>`.
_Avoid_: accordion, collapsible

**To-do**:
A checklist item with a status: open `[ ]`, done `[x]`, cancelled `[-]`, or question `[?]`. Only done counts as
checked.
_Avoid_: task (in UI text), checkbox

**Footnote**:
A reference `[^1]` in a **Page**'s text whose words live in a footnote definition **Block**, or an inline `^[...]`
reference that holds its own words.

**Hidden comment**:
The writer's own `%%...%%` text inside a **Page**: shown muted while editing, hidden when read-only or printed, and
kept in the Markdown export. Unlike a **Comment**, it is part of the **Page**'s body, so any **Member** who can read
the **Page** finds it in its Markdown.
_Avoid_: private note, annotation

**Math**:
LaTeX in a **Page**, written `$...$` inside a line or `$$...$$` as a **Block** of its own, and drawn on the **Device**
with no network.
_Avoid_: equation (for the inline kind), formula

**Mermaid diagram**:
A code **Block** whose language is `mermaid`, drawn as a diagram below its source on the **Device** with no network; a
**Reader** sees only the diagram.
_Avoid_: chart, graph

**Folder**:
A named container inside a **Space** that organizes **Pages** and nested **Folders** into a tree.
_Avoid_: directory, collection

**Icon**:
An optional visual symbol attached to a **Page**, **Folder**, or **Space**.

**Look**:
A **Space**'s optional color hue and **Icon**.

**Trash**:
The reversible holding area for deleted **Pages** and **Folders** inside a **Space** before permanent erasure.
_Avoid_: recycle bin, archive

## Members and roles

**Member**:
A **User** with access to a **Space**, as its **Owner**, an **Editor**, or a **Reader**.
_Avoid_: collaborator, participant

**Owner**:
The one **Member** who signs every change to a **Space**'s **Membership log**, and so decides who else belongs to it and in what role. A **Space** lives only as long as its **Owner**: deleting the **Owner** holds it, and the **Lease** ending deletes it.
_Avoid_: admin (an **Admin** manages a **Server**, not a **Space**)

**Editor**:
A **Member** who can read and change the **Pages** and **Folders** in a **Space**.

**Reader**:
A **Member** who can read the **Pages** in a **Space** and **Comment** on them, but cannot change them.
_Avoid_: viewer

**Held Space**:
A **Space** whose **Owner** an **Admin** deleted, which lets nobody in until the deletion is undone or the **Lease** ends.
_Avoid_: orphaned space, suspended space

**Membership log**:
A **Space**'s append-only, hash-chained list of signed entries that records its **Owner**, **Members**, and keys. Every **App** replays it to decide whose changes to accept at each point in the **Space**'s log, and the **Server** checks each entry by the same rules.
_Avoid_: access list, ACL

**Key rotation**:
Replacing a **Space**'s key with a new key wrapped only for its current **Members**, with the old key sealed under the new one so they keep reading history. Removing a **Member** rotates the key, and after a hand-over the new **Owner** must rotate it before any other change.
