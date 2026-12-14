// The Page search index: the only reader and writer of `note_search` and, where the engine has FTS5, `notes_fts`.
// Hides whether matching runs in FTS5 or in a scan; both match the same folded words, rank title matches first, and
// return the same highlighted parts.
import { emptyNoteState, NoteDoc } from "@jukpo/core/note-doc";
import { untitledPageTitle, type HighlightedText, type SearchResult } from "../../bridge";
import type { SqlConnection, SqlDriver, SqlRow } from "../ports";
import { nullableBytesCol, nullableStringCol, numberCol, stringCol } from "./schema";

export type SearchStore = {
  /**
   * The Space's Pages, neither deleted nor erased, that hold every word of `query` as a word prefix, title matches
   * first; a blank `query` gives the most recently updated ones. Any text is a valid query, though one longer than
   * 500 characters matches nothing.
   */
  query(spaceId: string, query: string, limit: number, folderId?: string): Promise<SearchResult[]>;
};

const maxQueryLength = 500;

/** Makes the Page's entry match `doc`; when its title changed, also refreshes the Pages that link to it. */
export async function indexPageTx(tx: SqlConnection, spaceId: string, noteId: string, doc: NoteDoc): Promise<void> {
  const before = await tx.query(`select title from note_search where space_id = ? and note_id = ?`, [spaceId, noteId]);
  await writeEntryTx(tx, spaceId, noteId, doc);
  if (before[0] === undefined || stringCol(before[0], "title") !== doc.title.normalize("NFC")) {
    await reindexLinksToPagesTx(tx, spaceId, [noteId]);
  }
}

/** Indexes a Page the Space tree lists before its title and body arrive, under the word a blank title shows. */
export async function indexBlankPageTx(tx: SqlConnection, spaceId: string, noteId: string): Promise<void> {
  const doc = new NoteDoc(emptyNoteState);
  try {
    await indexPageTx(tx, spaceId, noteId, doc);
  } finally {
    doc.destroy();
  }
}

/** Drops an erased Page's entry, and its title from the Pages that link to it. */
export async function forgetPageTx(tx: SqlConnection, spaceId: string, noteId: string): Promise<void> {
  const rows = await tx.query(`select id from note_search where space_id = ? and note_id = ?`, [spaceId, noteId]);
  const entry = rows[0];
  if (entry === undefined) return;
  await tx.execute(`delete from note_search where id = ?`, [numberCol(entry, "id")]);
  await reindexLinksToPagesTx(tx, spaceId, [noteId]);
}

/**
 * Rewrites the entries of the Pages that link to any of `noteIds`, whose titles count in those entries only while
 * they are out of the Trash; call it once those Pages were deleted or restored.
 */
export async function reindexLinksToPagesTx(
  tx: SqlConnection,
  spaceId: string,
  noteIds: readonly string[],
): Promise<void> {
  if (noteIds.length === 0) return;
  const rows = await tx.query(
    `select distinct n.id, n.state from note_links l
     join notes n on n.space_id = l.space_id and n.id = l.from_note_id
     where l.space_id = ? and l.to_note_id in (${noteIds.map(() => "?").join(", ")})
       and n.erased = 0 and n.state is not null`,
    [spaceId, ...noteIds],
  );
  for (const row of rows) await writeStoredEntryTx(tx, spaceId, row);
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
  const rows = await tx.query(`select space_id, id, state from notes where erased = 0`);
  for (const row of rows) await writeStoredEntryTx(tx, stringCol(row, "space_id"), row);
}

// An external-content table over the folded columns of `note_search`, kept in step by triggers, so SQLite alone keeps
// the two in sync, including rows removed by a cascade when a Space goes. The columns hold folded words joined by
// spaces, so the tokenizer's older Unicode tables never join a newer symbol, such as an emoji, to a word; the
// categories make marks part of a word, as `wordPattern` does.
const ftsStatements: readonly string[] = [
  `create virtual table if not exists notes_fts using fts5(
    title_folded, body_folded, content = 'note_search', content_rowid = 'id',
    tokenize = 'unicode61 remove_diacritics 0 categories ''L* N* Co M*'''
  )`,
  `create trigger if not exists note_search_after_insert after insert on note_search begin
    insert into notes_fts (rowid, title_folded, body_folded) values (new.id, new.title_folded, new.body_folded);
  end`,
  `create trigger if not exists note_search_after_delete after delete on note_search begin
    insert into notes_fts (notes_fts, rowid, title_folded, body_folded)
      values ('delete', old.id, old.title_folded, old.body_folded);
  end`,
  `create trigger if not exists note_search_after_update after update on note_search begin
    insert into notes_fts (notes_fts, rowid, title_folded, body_folded)
      values ('delete', old.id, old.title_folded, old.body_folded);
    insert into notes_fts (rowid, title_folded, body_folded) values (new.id, new.title_folded, new.body_folded);
  end`,
];

export function createSearchStore(driver: SqlDriver): SearchStore {
  let hasFts: Promise<boolean> | undefined;
  const ftsReady = (): Promise<boolean> => {
    hasFts ??= driver.query(`select 1 from sqlite_master where type = 'table' and name = 'notes_fts'`).then(
      (rows) => rows.length > 0,
      (error: unknown) => {
        hasFts = undefined;
        throw error;
      },
    );
    return hasFts;
  };

  return {
    async query(spaceId, query, limit, folderId) {
      if (query.trim() === "") return recentPages(driver, spaceId, limit, folderId);
      if (query.length > maxQueryLength) return [];
      const terms = queryTerms(query);
      if (terms.length === 0) return [];
      const find = (await ftsReady()) ? ftsMatches : scanMatches;
      const matches = await find(driver, spaceId, terms, limit, folderId);
      const folders = await folderPaths(driver, spaceId);
      return matches.map((row) => ({
        noteId: stringCol(row, "note_id"),
        title: highlight(shownTitle(stringCol(row, "title")), terms),
        icon: nullableStringCol(row, "icon"),
        folderPath: folders(nullableStringCol(row, "parent_id")),
        updatedAt: numberCol(row, "updated_at"),
        snippet: snippetOf(stringCol(row, "body"), terms),
      }));
    },
  };
}

const folderSubtreeCte = `with recursive subtree(id) as (
  select id from folders where space_id = ? and id = ? and deleted_at is null
  union
  select f.id from folders f join subtree s on f.parent_id = s.id where f.space_id = ? and f.deleted_at is null
)`;

// Each term is quoted, so FTS5 reads it as a plain word prefix and never as syntax such as NEAR, OR, or a column name.
// A Page with any term in its title sorts first, so a long title never loses to a body that repeats the term.
async function ftsMatches(
  driver: SqlDriver,
  spaceId: string,
  terms: readonly string[],
  limit: number,
  folderId?: string,
): Promise<SqlRow[]> {
  const phrases = terms.map((term) => `"${term}"*`);
  const prefix = folderId === undefined ? "" : `${folderSubtreeCte}\n`;
  const folderWhere = folderId === undefined ? "" : " and n.parent_id in (select id from subtree)";
  const folderParams = folderId === undefined ? [] : [spaceId, folderId, spaceId];
  return driver.query(
    `${prefix}select s.note_id, s.title, s.body, n.icon, n.parent_id, n.updated_at
     from notes_fts
     join note_search s on s.id = notes_fts.rowid
     join notes n on n.space_id = s.space_id and n.id = s.note_id
     where notes_fts match ? and s.space_id = ? and n.deleted_at is null and n.erased = 0${folderWhere}
     order by s.id not in (select rowid from notes_fts where notes_fts match ?),
       bm25(notes_fts, ${titleWeight}, 1.0), n.updated_at desc, s.note_id
     limit ?`,
    [...folderParams, phrases.join(" "), spaceId, `{title_folded} : (${phrases.join(" OR ")})`, limit],
  );
}

const titleWeight = 10;

// The constants FTS5's `bm25` uses.
const bm25K1 = 1.2;
const bm25B = 0.75;

// Scores as `bm25` does, with the same column weights, over the Space's Pages rather than every indexed Page, after
// putting Pages with any term in the title first; so a word repeated in a Page counts for more on both engines.
async function scanMatches(
  driver: SqlDriver,
  spaceId: string,
  terms: readonly string[],
  limit: number,
  folderId?: string,
): Promise<SqlRow[]> {
  const prefix = folderId === undefined ? "" : `${folderSubtreeCte}\n`;
  const folderWhere = folderId === undefined ? "" : " and n.parent_id in (select id from subtree)";
  const folderParams = folderId === undefined ? [] : [spaceId, folderId, spaceId];
  const rows = await driver.query(
    `${prefix}select s.note_id, s.title, s.body, s.title_folded, s.body_folded, n.icon, n.parent_id, n.updated_at
     from note_search s
     join notes n on n.space_id = s.space_id and n.id = s.note_id
     where s.space_id = ? and n.deleted_at is null and n.erased = 0${folderWhere}
     order by n.updated_at desc, s.note_id`,
    [...folderParams, spaceId],
  );
  const pages = rows.map((row) => {
    const title = stringCol(row, "title_folded").match(wordPattern) ?? [];
    const body = stringCol(row, "body_folded").match(wordPattern) ?? [];
    const hits = terms.map((term) => ({ title: prefixCount(title, term), body: prefixCount(body, term) }));
    return { row, length: title.length + body.length, hits };
  });
  const averageLength = pages.reduce((sum, page) => sum + page.length, 0) / Math.max(pages.length, 1);
  const weights = terms.map((_, index) => {
    const holding = pages.filter(({ hits }) => (hits[index]?.title ?? 0) + (hits[index]?.body ?? 0) > 0).length;
    return Math.max(Math.log((pages.length - holding + 0.5) / (holding + 0.5)), 1e-6);
  });
  const scored: { row: SqlRow; inTitle: boolean; score: number }[] = [];
  for (const { row, length, hits } of pages) {
    if (!hits.every((hit) => hit.title + hit.body > 0)) continue;
    const norm = bm25K1 * (1 - bm25B + (bm25B * length) / Math.max(averageLength, 1));
    let score = 0;
    hits.forEach((hit, index) => {
      const frequency = titleWeight * hit.title + hit.body;
      score += ((weights[index] ?? 0) * frequency * (bm25K1 + 1)) / (frequency + norm);
    });
    scored.push({ row, inTitle: hits.some((hit) => hit.title > 0), score });
  }
  return scored
    .sort((a, b) => Number(b.inTitle) - Number(a.inTitle) || b.score - a.score)
    .slice(0, limit)
    .map(({ row }) => row);
}

function prefixCount(words: readonly string[], term: string): number {
  return words.filter((word) => word.startsWith(term)).length;
}

async function recentPages(
  driver: SqlDriver,
  spaceId: string,
  limit: number,
  folderId?: string,
): Promise<SearchResult[]> {
  const prefix = folderId === undefined ? "" : `${folderSubtreeCte}\n`;
  const folderWhere = folderId === undefined ? "" : " and parent_id in (select id from subtree)";
  const folderParams = folderId === undefined ? [] : [spaceId, folderId, spaceId];
  const rows = await driver.query(
    `${prefix}select id, title, icon, parent_id, updated_at from notes
     where space_id = ? and deleted_at is null and erased = 0${folderWhere}
     order by updated_at desc, id
     limit ?`,
    [...folderParams, spaceId, limit],
  );
  const folders = await folderPaths(driver, spaceId);
  return rows.map((row) => ({
    noteId: stringCol(row, "id"),
    title: highlight(shownTitle(stringCol(row, "title").normalize("NFC")), []),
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

/** What a Page with `title` is listed as, so a blank title is found, and marked, by the word shown in its place. */
function shownTitle(title: string): string {
  return title.trim() === "" ? untitledPageTitle : title;
}

// Leaves an unchanged entry alone, so FTS5 rewrites nothing when a save touched neither title nor body text.
async function writeEntryTx(tx: SqlConnection, spaceId: string, noteId: string, doc: NoteDoc): Promise<void> {
  const title = doc.title.normalize("NFC");
  const body = await bodyTextTx(tx, spaceId, doc);
  await tx.execute(
    `insert into note_search (space_id, note_id, title, body, title_folded, body_folded) values (?, ?, ?, ?, ?, ?)
     on conflict (space_id, note_id) do update set
       title = excluded.title, body = excluded.body,
       title_folded = excluded.title_folded, body_folded = excluded.body_folded
     where note_search.title <> excluded.title or note_search.body <> excluded.body`,
    [spaceId, noteId, title, body, foldedWords(shownTitle(title)).join(" "), foldedWords(body).join(" ")],
  );
}

/** Indexes a Page from its stored `id` and `state` columns, a missing state being a Page with nothing in it yet. */
async function writeStoredEntryTx(tx: SqlConnection, spaceId: string, row: SqlRow): Promise<void> {
  const doc = new NoteDoc(nullableBytesCol(row, "state") ?? emptyNoteState);
  try {
    await writeEntryTx(tx, spaceId, stringCol(row, "id"), doc);
  } finally {
    doc.destroy();
  }
}

// Only the titles of linked Pages out of the Trash count, as only those Pages can be found themselves; a blank one
// counts as the word it is shown as.
async function bodyTextTx(tx: SqlConnection, spaceId: string, doc: NoteDoc): Promise<string> {
  const linked = [...doc.linkedNotes];
  if (linked.length === 0) return doc.searchText(() => undefined);
  const rows = await tx.query(
    `select id, title from notes
     where space_id = ? and erased = 0 and deleted_at is null and id in (${linked.map(() => "?").join(", ")})`,
    [spaceId, ...linked],
  );
  const titles = new Map(rows.map((row) => [stringCol(row, "id"), shownTitle(stringCol(row, "title"))]));
  return doc.searchText((id) => titles.get(id));
}

// A word is a run of letters, marks, digits, and private-use characters, as the FTS5 tokenizer above splits text.
const wordPattern = /[\p{L}\p{M}\p{N}\p{Co}]+/gu;

function queryTerms(query: string): string[] {
  return [...new Set(foldedWords(query))];
}

function foldedWords(text: string): string[] {
  return foldText(text).match(wordPattern) ?? [];
}

// Marks on Latin, Greek, and Cyrillic letters are accents; elsewhere, as on Hangul, kana, or Devanagari, a mark
// changes the letter, so it stays.
const accented = /([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])\p{M}+/gu;

// Lower-case letters that FTS5's tokenizer folds to another letter, as Unicode case folding does, and the final sigma.
// The long s with a dot above loses its dot as an accent first, so the long s covers it.
const caseFolds = new Map([
  ["µ", "μ"],
  ["ſ", "s"],
  ["ς", "σ"],
  ["ϐ", "β"],
  ["ϑ", "θ"],
  ["ϕ", "φ"],
  ["ϖ", "π"],
  ["ϰ", "κ"],
  ["ϱ", "ρ"],
  ["ϵ", "ε"],
]);
const caseFolded = new RegExp(`[${[...caseFolds.keys()].join("")}]`, "gu");

/**
 * The form every search comparison uses, for the index, the scan, and highlighting alike: case-folded, without accents
 * on Latin, Greek, or Cyrillic letters, and composed.
 */
function foldText(text: string): string {
  return text
    .normalize("NFD")
    .toLowerCase()
    .replace(accented, "$1")
    .replace(caseFolded, (letter) => caseFolds.get(letter) ?? letter)
    .normalize("NFC");
}

type Span = { from: number; to: number };

/** Where `text` holds a word that starts with one of `terms`, in order. */
function matchSpans(text: string, terms: readonly string[]): Span[] {
  const spans: Span[] = [];
  if (terms.length === 0) return spans;
  for (const word of text.matchAll(wordPattern)) {
    const folded = foldText(word[0]);
    if (terms.some((term) => folded.startsWith(term)))
      spans.push({ from: word.index, to: word.index + word[0].length });
  }
  return spans;
}

/** Splits `text` from `from` to `to` into parts, marking what falls inside `spans`. */
function partsOf(text: string, spans: readonly Span[], from: number, to: number): { text: string; match: boolean }[] {
  const parts: { text: string; match: boolean }[] = [];
  const push = (piece: string, match: boolean) => {
    if (piece.length === 0) return;
    const last = parts.at(-1);
    if (last !== undefined && last.match === match) last.text += piece;
    else parts.push({ text: piece, match });
  };
  let at = from;
  for (const span of spans) {
    const start = Math.max(span.from, from);
    const end = Math.min(span.to, to);
    if (start >= end) continue;
    push(text.slice(at, start), false);
    push(text.slice(start, end), true);
    at = end;
  }
  push(text.slice(at, to), false);
  return parts;
}

function highlight(text: string, terms: readonly string[]): HighlightedText {
  return partsOf(text, matchSpans(text, terms), 0, text.length);
}

const snippetLead = 48;
const snippetLength = 180;

/**
 * A stretch of `body` around its first matching word, or its opening when only the title matched. Words are matched
 * in the whole body before it is cut, so a cut word is marked only when the whole word matched.
 */
function snippetOf(body: string, terms: readonly string[]): HighlightedText {
  const flat = body.replace(/\n/g, " · ");
  const spans = matchSpans(flat, terms);
  const first = spans[0]?.from ?? 0;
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
  // Never cuts a character outside the Basic Multilingual Plane, such as an emoji, in half.
  if (start > 0 && isLowSurrogate(flat, start)) start -= 1;
  if (isLowSurrogate(flat, end)) end += 1;
  return [
    ...(start > 0 ? [{ text: "…", match: false }] : []),
    ...partsOf(flat, spans, start, end),
    ...(end < flat.length ? [{ text: "…", match: false }] : []),
  ];
}

function isLowSurrogate(text: string, index: number): boolean {
  const code = text.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff;
}
