# Jukpo glossary

Jukpo is a local-first, end-to-end encrypted collaborative notes app synced through a self-hosted **Server**. Capitalized terms across the docs carry the definitions below.

## Notes

**Note**:
A titled document made of **Blocks**, with optional properties.
_Avoid_: page, document, file

**Block**:
One paragraph, heading, list item, or other structural unit of a **Note**.
_Avoid_: element, node

**Folder**:
A named group of **Notes** and other **Folders** inside a **Space** that every **Member** sees.
_Avoid_: directory

**Icon**:
A line drawing or single emoji shown beside a **Note** or **Folder** name, or on a **Space** tile.
_Avoid_: symbol, glyph

**Trash**:
The holding area inside a **Space** for deleted **Notes** and **Folders** until a **Member** restores or permanently erases them.
_Avoid_: bin, archive, recycle bin

**Space**:
A top-level, named set of **Notes** and **Folders** that is the single unit of sharing, permissions, and encryption.
_Avoid_: vault, brain, workspace, notebook

**Look**:
The accent color and **Icon** of a **Space** tile, controlled only by its **Owner**.
_Avoid_: theme, skin, avatar

**Attachment**:
A file kept for a **Space**'s **Notes**, stored under its original name until the **Space** is deleted or every referencing **Note** is permanently erased. Internal term, never shown in the UI.
_Avoid_: upload, asset, blob

**Version**:
A saved point-in-time state of a **Note** that can be restored, retained and thinned with age on the **Server**.
_Avoid_: revision, rev, snapshot

**Side**:
One half of the note area when two **Notes** appear side by side, each with its own tab row.
_Avoid_: pane, split, group, column

## Sharing

**Leave**:
Stop being a **Member** of a **Space**, which deletes the **Space** from that **User**'s **Devices**.

**User**:
A person with an identity on a **Server**.
_Avoid_: account (for the person)

**Display name**:
The optional name a **User** goes by on their **Server**, shown in place of their username when set.
_Avoid_: nickname, full name

**Member**:
A **User** who belongs to a **Space** as its **Owner**, an **Editor**, or a **Reader**.
_Avoid_: collaborator, participant, shared space

**Owner**:
The single **Member** of a **Space** who manages its **Members**, renames it, changes its **Look**, and can delete it.

**Editor**:
A **Member** who can read and change the **Notes**, **Folders**, and **Trash** in a **Space**.

**Reader**:
A **Member** who can open, search, export, and print **Notes** in a **Space**, but cannot change its **Notes**, **Folders**, or **Trash**.
_Avoid_: viewer

**Membership log**:
A **Space**'s append-only, hash-chained record of who belongs to it and in what role, signed by its **Owner**.
_Avoid_: access list, ACL, permissions

**Lease**:
A fixed 7-day period governing deleted **User** username holds, solo **Space** export windows, and offline shared **Space** locking.
_Avoid_: grace period, timeout

## Infrastructure

**Device**:
A computer or phone a **User** owns.
_Avoid_: client, machine

**App**:
Jukpo installed on one **Device**, holding a full local copy of every **Space** it syncs.
_Avoid_: client

**Server**:
A self-hosted Jukpo server that orders changes, keeps history, and holds **User** identities without reading **Notes**.
_Avoid_: backend, host, instance

**Server name**:
The name an **Admin** gives a **Server**, shown in **Invites** and in the **App**.

**Admin**:
A **User** who can invite, disable, and delete other **Users** and manage the **Server**, without reading other **Users**' **Notes**.
_Avoid_: superuser, root, owner

**Setup code**:
A one-time code a fresh **Server** prints to create its first **Admin**.
_Avoid_: default password

**Password**:
The secret a **User** chooses to **Log in** and lock their keys.
_Avoid_: passphrase, PIN

**Recovery key**:
A 12-word secret shown once on a **Device** that unlocks a **User**'s **Notes** if they forget their **Password**.
_Avoid_: backup code, reset code

**Invite**:
A single-use, expiring link that lets one person create a **User** on a **Server**.
_Avoid_: signup link, referral

**Account**:
A **User** as one **Device** knows them, pairing their identity with a **Server**.
_Avoid_: login, profile

**Log in**:
Sign a **Device** in as a **User** on a **Server**.

**Log out**:
Sign a **Device** out of a **User** while keeping their local **Spaces** hidden on the **Device**.
