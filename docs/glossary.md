# Jukpo glossary

Jukpo is a local-first, end-to-end encrypted collaborative notes app synced through a self-hosted **Server**. New terms are added here in the slice that introduces them so every definition reflects active code.

## Core terms

**Note**:
A titled document made of structured content blocks inside a **Space**.
_Avoid_: page, document, file

**Space**:
A top-level, named container of **Notes** that is the single unit of sharing, permissions, and encryption.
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
A self-hosted Jukpo server that orders changes, keeps history, and holds **User** identities without reading **Notes**.
_Avoid_: backend, host, instance

## Auth and keys

**Admin**:
A **User** who can invite, disable, and delete other **Users** and manage the **Server**, without reading other **Users**' **Notes**.
_Avoid_: superuser, root, owner

**Display name**:
The optional name a **User** goes by on their **Server**, shown in place of their username when set.
_Avoid_: nickname, full name

**Invite**:
A single-use, expiring link that lets one person create a **User** on a **Server**.
_Avoid_: signup link, referral

**Log in**:
Sign a **Device** in as a **User** on a **Server**.

**Log out**:
Sign a **Device** out of a **User** while keeping their local **Spaces** hidden on the **Device**.

**Password**:
The secret a **User** chooses to **Log in** and lock their keys.
_Avoid_: passphrase, PIN

**Recovery key**:
A 12-word secret shown once on a **Device** that unlocks a **User**'s **Notes** if they forget their **Password**.
_Avoid_: backup code, reset code

**Server name**:
The name an **Admin** gives a **Server**, shown in **Invites** and in the **App**.

**Setup code**:
A one-time code a fresh **Server** prints to create its first **Admin**.
_Avoid_: default password
