// Append-only Postgres schema migrations for the Server.
import type { Migration } from "./migrate";

export const migrations: readonly Migration[] = [
  {
    name: "0001_auth_and_setup",
    sql: `
      create table server (
        id boolean primary key default true check (id),
        name text,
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
        salt bytea not null,
        proof_hash bytea not null,
        wrapped_keys bytea not null,
        recovery_proof_hash bytea not null,
        recovery_wrapped_keys bytea not null,
        recovery_key_made_at timestamptz not null,
        encryption_key bytea not null,
        signing_key bytea not null,
        created_at timestamptz not null
      );

      create table sessions (
        token_hash bytea primary key,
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
    `,
  },
];
