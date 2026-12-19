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
  {
    name: "0003_spaces_and_records",
    sql: `
      create table spaces (
        id uuid primary key,
        latest bigint not null default 0 check (latest >= 0),
        key integer not null default 1 check (key >= 1),
        created_at timestamptz not null
      );

      create table members (
        space_id uuid not null references spaces (id) on delete cascade,
        user_id uuid not null references users (id) on delete cascade,
        role text not null check (role in ('owner', 'editor', 'reader')),
        primary key (space_id, user_id)
      );

      create index members_user_id_idx on members (user_id);

      create table membership (
        space_id uuid not null references spaces (id) on delete cascade,
        number bigint not null check (number > 0),
        entry bytea not null,
        signature bytea not null check (octet_length(signature) = 64),
        at timestamptz not null,
        primary key (space_id, number)
      );

      create table records (
        space_id uuid not null references spaces (id) on delete cascade,
        number bigint not null check (number > 0),
        id uuid not null unique,
        kind text not null check (kind in ('change', 'checkpoint')),
        document text not null,
        key integer not null check (key >= 1),
        author uuid not null,
        read bigint not null check (read >= 0),
        sealed bytea not null,
        signature bytea not null check (octet_length(signature) = 64),
        at timestamptz not null,
        check (read < number),
        primary key (space_id, number)
      );

      create index records_space_document_number_idx on records (space_id, document, number);
    `,
  },
  {
    name: "0004_attachments",
    sql: `
      alter table records drop constraint records_kind_check;
      alter table records add constraint records_kind_check check (kind in ('change', 'checkpoint', 'attachment'));

      create table attachments (
        space_id uuid not null references spaces (id) on delete cascade,
        attachment_id uuid not null,
        record_id uuid not null unique,
        number bigint not null check (number > 0),
        size bigint not null check (size > 0),
        content_hash bytea not null check (octet_length(content_hash) = 32),
        created_at timestamptz not null,
        primary key (space_id, attachment_id),
        foreign key (space_id, number) references records (space_id, number) on delete cascade
      );
    `,
  },
  {
    name: "0005_erased_notes",
    sql: `
      create table erased_notes (
        space_id uuid not null references spaces (id) on delete cascade,
        note_id uuid not null,
        erased_at timestamptz not null,
        primary key (space_id, note_id)
      );
    `,
  },
  {
    name: "0006_membership_heads",
    sql: `
      -- Membership entry format 2 dropped the successor, so no format 1 log can be replayed into a head.
      do $$ begin
        if exists (select from membership) then
          raise exception 'Membership entries of format 1 cannot be migrated; start from an empty database';
        end if;
      end $$;

      alter table spaces
        add column head text,
        add column rekey_owed boolean not null default false,
        add column held_for uuid references users (id) on delete set null,
        add column held_until timestamptz;

      create unique index members_one_owner_idx on members (space_id) where role = 'owner';

      create index spaces_held_for_idx on spaces (held_for) where held_for is not null;
      create index spaces_held_until_idx on spaces (held_until) where held_until is not null;

      alter table membership add column hash text not null;
      create unique index membership_space_hash_idx on membership (space_id, hash);

      create table log_members (
        space_id uuid not null references spaces (id) on delete cascade,
        user_id uuid not null,
        username text not null,
        signing_key bytea not null check (octet_length(signing_key) = 32),
        encryption_key bytea not null check (octet_length(encryption_key) = 32),
        role text not null check (role in ('owner', 'editor', 'reader')),
        position integer not null check (position >= 0),
        primary key (space_id, user_id)
      );

      create table lost_spaces (
        user_id uuid not null references users (id) on delete cascade,
        space_id uuid not null references spaces (id) on delete cascade,
        reason text not null check (reason in ('removed', 'left', 'handed-over', 'deleted', 'owner-deleted')),
        primary key (user_id, space_id)
      );
      create index lost_spaces_space_id_idx on lost_spaces (space_id);
    `,
  },
  {
    name: "0007_comments",
    sql: `
      alter table records drop constraint records_kind_check;
      alter table records add constraint records_kind_check
        check (kind in ('change', 'checkpoint', 'attachment', 'comment'));
    `,
  },
  {
    name: "0008_comment_erasure",
    sql: `
      alter table records add column thread uuid;
      alter table records add column erases text;
      alter table records add column origin bigint;
      alter table records add column created_at timestamptz;
      delete from records where kind = 'comment' and thread is null;
      alter table records add constraint records_comment_thread_check
        check ((kind = 'comment') = (thread is not null));
      alter table records add constraint records_comment_erases_check
        check (kind = 'comment' or erases is null);
      alter table records add constraint records_comment_origin_check
        check ((origin is null) = (created_at is null) and (origin is null or kind = 'comment'));
      create index records_comment_thread_idx
        on records (space_id, document, thread, number) where kind = 'comment';

      create table comment_threads (
        space_id uuid not null references spaces (id) on delete cascade,
        document text not null,
        thread_id uuid not null,
        creator_id uuid not null,
        deleted boolean not null default false,
        primary key (space_id, thread_id)
      );
      create index comment_threads_space_doc_idx on comment_threads (space_id, document);

      create table comment_authors (
        space_id uuid not null references spaces (id) on delete cascade,
        document text not null,
        thread_id uuid not null,
        comment_id uuid not null,
        author_id uuid not null,
        origin bigint not null check (origin > 0),
        created_at timestamptz not null,
        deleted boolean not null default false,
        primary key (space_id, comment_id)
      );
      create index comment_authors_space_doc_idx on comment_authors (space_id, document);

      -- Global uniqueness on id preserves N14 across all filing paths and erased comment records.
      create table record_ids (
        id uuid primary key,
        space_id uuid not null references spaces (id) on delete cascade,
        document text not null,
        number bigint not null check (number > 0),
        kind text not null
      );
      create index record_ids_space_doc_idx on record_ids (space_id, document);
      insert into record_ids (id, space_id, document, number, kind)
      select id, space_id, document, number, kind from records;
    `,
  },
  {
    name: "0009_versions",
    sql: `
      alter table records drop constraint records_kind_check;
      alter table records add constraint records_kind_check
        check (kind in ('change', 'checkpoint', 'attachment', 'comment', 'version'));
      alter table records add column saved bigint check (saved >= 0);
      alter table records add constraint records_version_saved_check check ((saved is not null) = (kind = 'version'));
      create index records_version_doc_idx on records (space_id, document, saved desc, id desc) where kind = 'version';
    `,
  },
];
