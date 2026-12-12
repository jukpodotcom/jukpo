// Append-only Postgres schema migrations for the Server.
import type { Migration } from "./migrate";

export const migrations: readonly Migration[] = [
  {
    name: "0001_auth_and_setup",
    sql: `
      create table server (
        id boolean primary key default true check (id),
        name text check (name is null or btrim(name) <> ''),
        setup_code text,
        history uuid not null default gen_random_uuid(),
        check ((setup_code is not null) <> (name is not null))
      );

      create table users (
        id uuid primary key default gen_random_uuid(),
        username text not null unique,
        display_name text not null,
        role text not null check (role in ('admin', 'user')),
        disabled boolean not null default false,
        deleted_at timestamptz,
        salt bytea not null check (octet_length(salt) = 16),
        proof_hash bytea not null check (octet_length(proof_hash) = 32),
        wrapped_keys bytea not null check (octet_length(wrapped_keys) > 0),
        recovery_proof_hash bytea not null check (octet_length(recovery_proof_hash) = 32),
        recovery_wrapped_keys bytea not null check (octet_length(recovery_wrapped_keys) > 0),
        recovery_key_made_at timestamptz not null,
        encryption_key bytea not null check (octet_length(encryption_key) = 32),
        signing_key bytea not null check (octet_length(signing_key) = 32),
        created_at timestamptz not null
      );

      create table sessions (
        token_hash bytea primary key check (octet_length(token_hash) = 32),
        user_id uuid not null references users (id) on delete cascade,
        created_at timestamptz not null
      );

      create index sessions_user_id_idx on sessions (user_id);

      create table failed_tries (
        user_id uuid not null references users (id) on delete cascade,
        at timestamptz not null
      );

      create index failed_tries_user_at_idx on failed_tries (user_id, at);

      create table network_tries (
        network text not null,
        at timestamptz not null
      );

      create index network_tries_network_at_idx on network_tries (network, at);
      create index network_tries_at_idx on network_tries (at);
    `,
  },
  {
    name: "0002_invites",
    sql: `
      create table invites (
        token text primary key,
        role text not null check (role in ('admin', 'user')),
        made_by uuid references users (id) on delete set null,
        closed text check (closed in ('used', 'revoked')),
        created_at timestamptz not null,
        expires_at timestamptz not null
      );

      create index invites_made_by_idx on invites (made_by);
      create index failed_tries_at_idx on failed_tries (at);
    `,
  },
];
