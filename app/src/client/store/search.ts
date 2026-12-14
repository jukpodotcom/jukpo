// The Page search index: the only reader and writer of `note_search` and, where the engine has FTS5, `notes_fts`.
// Hides whether matching runs in FTS5 or in a scan; both give the same matches, rank title matches first, and return
// the same highlighted parts.
import { NoteDoc } from "@jukpo/core/note-doc";
import type { HighlightedText, SearchResult } from "../../bridge";
import type { SqlConnection, SqlDriver, SqlRow } from "../ports";
import { bytesCol, nullableStringCol, numberCol, stringCol } from "./schema";

export type SearchStore = {
  /**
   * The Space's Pages, neither deleted nor erased, that hold every word of `query` as a word prefix, best first; a
   * blank `query` gives the most recently updated ones. Any text is a valid query.
   */
  query(spaceId: string, query: string, limit: number): Promise<SearchResult[]>;
};

/** Makes the Page's entry match `doc`; when its title changed, also refreshes the Pages that link to it. */
export async function indexPageTx(tx: SqlConnection, spaceId: string, noteId: string, doc: NoteDoc): Promise<void> {
  const before = await tx.query(`select title from note_search where space_id = ? and note_id = ?`, [spaceId, noteId]);
  await writeEntryTx(tx, spaceId, noteId, doc);
  if (before[0] === undefined || stringCol(before[0], "title") !== doc.title.normalize("NFC")) {
    await refreshLinkingPagesTx(tx, spaceId, noteId);
  }
}

/** Drops an erased Page's entry, and its title from the Pages that link to it. */
export async function forgetPageTx(tx: SqlConnection, spaceId: string, noteId: string): Promise<void> {
  const rows = await tx.query(`select id from note_search where space_id = ? and note_id = ?`, [spaceId, noteId]);
  const entry = rows[0];
  if (entry === undefined) return;
  await tx.execute(`delete from note_search where id = ?`, [numberCol(entry, "id")]);
  await refreshLinkingPagesTx(tx, spaceId, noteId);
}

/**
 * Builds `notes_fts` over `note_search` when the engine has FTS5, then indexes every stored Page; Pages saved before
 * search existed are read once here, as every later save keeps them.
 */
export async function createSearchIndexTx(tx: SqlConnection): Promise<void> {
  const [option] = await tx.query(`select sqlite_compileoption_used('ENABLE_FTS5') as fts5`);
  if (option !== undefined && numberCol(option, "fts5") === 1) {
    for (const statement of ftsStatements) await tx.execute(statement);
  }
  const rows = await tx.query(`select space_id, id, state from notes where erased = 0 and state is not null`);
  for (const row of rows) await writeStoredEntryTx(tx, stringCol(row, "space_id"), row);
}

// An external-content table over `note_search`, kept in step by triggers, so SQLite alone keeps the two in sync,
// including rows removed by a cascade when a Space goes.
const ftsStatements: readonly string[] = [
  `create virtual table if not exists notes_fts using fts5(
    title, body, content = 'note_search', content_rowid = 'id', tokenize = 'unicode61 remove_diacritics 2'
  )`,
  `create trigger if not exists note_search_after_insert after insert on note_search begin
    insert into notes_fts (rowid, title, body) values (new.id, new.title, new.body);
  end`,
  `create trigger if not exists note_search_after_delete after delete on note_search begin
    insert into notes_fts (notes_fts, rowid, title, body) values ('delete', old.id, old.title, old.body);
  end`,
  `create trigger if not exists note_search_after_update after update on note_search begin
    insert into notes_fts (notes_fts, rowid, title, body) values ('delete', old.id, old.title, old.body);
    insert into notes_fts (rowid, title, body) values (new.id, new.title, new.body);
  end`,
];

export function createSearchStore(driver: SqlDriver): SearchStore {
  let hasFts: Promise<boolean> | undefined;
  const ftsReady = (): Promise<boolean> => {
    hasFts ??= driver
      .query(`select 1 from sqlite_master where type = 'table' and name = 'notes_fts'`)
      .then((rows) => rows.length > 0);
    return hasFts;
  };

  return {
    async query(spaceId, query, limit) {
      if (query.trim() === "") return recentPages(driver, spaceId, limit);
      const terms = queryTerms(query);
      if (terms.length === 0) return [];
      const find = (await ftsReady()) ? ftsMatches : scanMatches;
      const matches = await find(driver, spaceId, terms, limit);
      const folders = await folderPaths(driver, spaceId);
      return matches.map((row) => ({
        noteId: stringCol(row, "note_id"),
        title: highlight(stringCol(row, "title"), terms),
        icon: nullableStringCol(row, "icon"),
        folderPath: folders(nullableStringCol(row, "parent_id")),
        updatedAt: numberCol(row, "updated_at"),
        snippet: snippetOf(stringCol(row, "body"), terms),
      }));
    },
  };
}

// Each term is quoted, so FTS5 reads it as a plain word prefix and never as syntax such as NEAR, OR, or a column name.
async function ftsMatches(
  driver: SqlDriver,
  spaceId: string,
  terms: readonly string[],
  limit: number,
): Promise<SqlRow[]> {
  return driver.query(
    `select s.note_id, s.title, s.body, n.icon, n.parent_id, n.updated_at
     from notes_fts
     join note_search s on s.id = notes_fts.rowid
     join notes n on n.space_id = s.space_id and n.id = s.note_id
     where notes_fts match ? and s.space_id = ? and n.deleted_at is null and n.erased = 0
     order by bm25(notes_fts, ${titleWeight}, 1.0), n.updated_at desc, s.note_id
     limit ?`,
    [terms.map((term) => `"${term}"*`).join(" "), spaceId, limit],
  );
}

const titleWeight = 10;

// Scores as `bm25` weighs columns: a term found in the title counts ten times one found only in the body.
async function scanMatches(
  driver: SqlDriver,
  spaceId: string,
  terms: readonly string[],
  limit: number,
): Promise<SqlRow[]> {
  const rows = await driver.query(
    `select s.note_id, s.title, s.body, n.icon, n.parent_id, n.updated_at
     from note_search s
     join notes n on n.space_id = s.space_id and n.id = s.note_id
     where s.space_id = ? and n.deleted_at is null and n.erased = 0
     order by n.updated_at desc, s.note_id`,
    [spaceId],
  );
  const scored: { row: SqlRow; score: number }[] = [];
  for (const row of rows) {
    const title = wordsOf(stringCol(row, "title"));
    const body = wordsOf(stringCol(row, "body"));
    let score = 0;
    for (const term of terms) {
      const folded = fold(term);
      const inTitle = title.some((word) => word.startsWith(folded));
      const inBody = body.some((word) => word.startsWith(folded));
      if (!inTitle && !inBody) {
        score = -1;
        break;
      }
      score += (inTitle ? titleWeight : 0) + (inBody ? 1 : 0);
    }
    if (score >= 0) scored.push({ row, score });
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ row }) => row);
}

async function recentPages(driver: SqlDriver, spaceId: string, limit: number): Promise<SearchResult[]> {
  const rows = await driver.query(
    `select id, title, icon, parent_id, updated_at from notes
     where space_id = ? and deleted_at is null and erased = 0
     order by updated_at desc, id
     limit ?`,
    [spaceId, limit],
  );
  const folders = await folderPaths(driver, spaceId);
  return rows.map((row) => ({
    noteId: stringCol(row, "id"),
    title: highlight(stringCol(row, "title"), []),
    icon: nullableStringCol(row, "icon"),
    folderPath: folders(nullableStringCol(row, "parent_id")),
    updatedAt: numberCol(row, "updated_at"),
    snippet: [],
  }));
}

/** Resolves a Folder ID to the names of it and its ancestors, outermost first. */
async function folderPaths(driver: SqlDriver, spaceId: string): Promise<(folderId: string | null) => string[]> {
  const rows = await driver.query(`select id, parent_id, name from folders where space_id = ?`, [spaceId]);
  const byId = new Map(
    rows.map((row) => [
      stringCol(row, "id"),
      { parent: nullableStringCol(row, "parent_id"), name: stringCol(row, "name") },
    ]),
  );
  return (folderId) => {
    const path: string[] = [];
    const seen = new Set<string>();
    for (let id = folderId; id !== null && !seen.has(id);) {
      seen.add(id);
      const folder = byId.get(id);
      if (folder === undefined) break;
      path.unshift(folder.name);
      id = folder.parent;
    }
    return path;
  };
}

// Leaves an unchanged entry alone, so FTS5 rewrites nothing when a save touched neither title nor body text.
async function writeEntryTx(tx: SqlConnection, spaceId: string, noteId: string, doc: NoteDoc): Promise<void> {
  const title = doc.title.normalize("NFC");
  const body = await bodyTextTx(tx, spaceId, doc);
  await tx.execute(
    `insert into note_search (space_id, note_id, title, body) values (?, ?, ?, ?)
     on conflict (space_id, note_id) do update set title = excluded.title, body = excluded.body
     where note_search.title <> excluded.title or note_search.body <> excluded.body`,
    [spaceId, noteId, title, body],
  );
}

/** Indexes a Page from its stored `id` and `state` columns. */
async function writeStoredEntryTx(tx: SqlConnection, spaceId: string, row: SqlRow): Promise<void> {
  const doc = new NoteDoc(bytesCol(row, "state"));
  try {
    await writeEntryTx(tx, spaceId, stringCol(row, "id"), doc);
  } finally {
    doc.destroy();
  }
}

async function bodyTextTx(tx: SqlConnection, spaceId: string, doc: NoteDoc): Promise<string> {
  const linked = [...doc.linkedNotes];
  if (linked.length === 0) return doc.searchText(() => undefined);
  const rows = await tx.query(
    `select id, title from notes where space_id = ? and erased = 0 and id in (${linked.map(() => "?").join(", ")})`,
    [spaceId, ...linked],
  );
  const titles = new Map(rows.map((row) => [stringCol(row, "id"), stringCol(row, "title")]));
  return doc.searchText((id) => titles.get(id));
}

async function refreshLinkingPagesTx(tx: SqlConnection, spaceId: string, noteId: string): Promise<void> {
  const rows = await tx.query(
    `select n.id, n.state from note_links l
     join notes n on n.space_id = l.space_id and n.id = l.from_note_id
     where l.space_id = ? and l.to_note_id = ? and n.erased = 0 and n.state is not null`,
    [spaceId, noteId],
  );
  for (const row of rows) await writeStoredEntryTx(tx, spaceId, row);
}

// A word is a run of letters, marks, and digits, as FTS5's unicode61 tokenizer splits text.
const wordPattern = /[\p{L}\p{M}\p{N}]+/gu;
const maxTerms = 16;

function queryTerms(query: string): string[] {
  const words = query.normalize("NFC").match(wordPattern) ?? [];
  const terms = words.map((word) => word.toLowerCase()).filter((word) => fold(word).length > 0);
  return [...new Set(terms)].slice(0, maxTerms);
}

/** Case- and accent-free form, matching unicode61 with `remove_diacritics 2`. */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function wordsOf(text: string): string[] {
  return (text.match(wordPattern) ?? []).map(fold);
}

/** Splits `text` into parts, marking each word that starts with one of `terms`. */
function highlight(text: string, terms: readonly string[]): HighlightedText {
  const folded = terms.map(fold);
  const parts: { text: string; match: boolean }[] = [];
  const push = (piece: string, match: boolean) => {
    if (piece.length === 0) return;
    const last = parts.at(-1);
    if (last !== undefined && last.match === match) last.text += piece;
    else parts.push({ text: piece, match });
  };
  let at = 0;
  for (const word of text.matchAll(wordPattern)) {
    const match = folded.some((term) => fold(word[0]).startsWith(term));
    push(text.slice(at, word.index), false);
    push(word[0], match);
    at = word.index + word[0].length;
  }
  push(text.slice(at), false);
  return parts;
}

const snippetLead = 48;
const snippetLength = 180;

/** A stretch of `body` around its first matching word, or its opening when only the title matched. */
function snippetOf(body: string, terms: readonly string[]): HighlightedText {
  const flat = body.replace(/\n/g, " · ");
  const folded = terms.map(fold);
  let first = 0;
  for (const word of flat.matchAll(wordPattern)) {
    if (folded.some((term) => fold(word[0]).startsWith(term))) {
      first = word.index;
      break;
    }
  }
  let start = Math.max(0, first - snippetLead);
  if (start > 0) {
    const space = flat.indexOf(" ", start);
    start = space >= 0 && space < first ? space + 1 : start;
  }
  let end = Math.min(flat.length, start + snippetLength);
  if (end < flat.length) {
    const space = flat.lastIndexOf(" ", end);
    end = space > first ? space : end;
  }
  const parts = highlight(flat.slice(start, end), terms);
  return [
    ...(start > 0 ? [{ text: "…", match: false }] : []),
    ...parts,
    ...(end < flat.length ? [{ text: "…", match: false }] : []),
  ];
}
