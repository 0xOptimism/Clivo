import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { z } from 'zod';
import { MarkdownManager } from '@tiptap/markdown';
import { noteExtensions, validateNote } from './noteDocument';
import { relatedCaptures } from './related';
import {
  archiveDeletionSchema,
  captureSchema,
  desktopCaptureSchema,
  NOTE_LIMIT,
  deliveryFlag,
  notionConfigSchema,
  webUrl,
  updateSchema,
  captureQuerySchema,
  socialIdentity,
  type ArchiveSnapshot,
  type CaptureQuery,
  type CaptureSummary,
  type CaptureDetail,
  type Page,
  type ExportSummary,
  type Capture,
  type Collection,
  type ExportJob,
  type NotionConfig,
} from './shared';

export function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export const LIBRARY_VERSION = 4;
const storedCapture = desktopCaptureSchema.extend({
  origin: z.enum(['manual', 'browser']).default('manual'),
  domain: z.string().optional(),
  revision: z.number().int().positive(),
  createdAt: z.string().datetime(),
  starred: z.boolean().default(false),
  archived: z.boolean().default(false),
});
const snapshotSchema = z.object({
  capture: storedCapture,
  collection: z.string().max(80),
  config: notionConfigSchema,
});
const librarySchema = z.object({
  format: z.enum(['melie-library', 'clivo-library']),
  version: z.literal(1),
  collections: z
    .array(z.object({ id: z.string().uuid(), name: z.string().trim().min(1).max(80) }))
    .max(1000),
  captures: z.array(storedCapture).max(1000),
  exports: z
    .array(
      z.object({
        id: z.string().uuid(),
        captureId: z.string().uuid(),
        revision: z.number().int().positive(),
        title: z.string().min(1).max(500),
        state: z.enum(['queued', 'sending', 'verifying', 'sent', 'needs_attention']),
        createdAt: z.string().datetime(),
        error: z.string().nullable(),
        remoteId: z.string().uuid().nullable(),
        remoteUrl: webUrl.nullable(),
        destination: z.string(),
        snapshot: z.string().max(524288),
      }),
    )
    .default([]),
});

type CaptureRow = Omit<Capture, 'source' | 'starred' | 'archived'> & {
  source: string | null;
  starred: number;
  archived: number;
  inputHash: string;
  sourceKind: string;
  socialKey: string | null;
};
type SummaryRow = Omit<CaptureSummary, 'starred' | 'archived'> & {
  starred: number;
  archived: number;
};

export class Store {
  readonly db: Database.Database;
  constructor(file: string) {
    this.db = new Database(file);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = FULL');
    this.db.pragma('foreign_keys = ON');
    this.db.function('social_key_hash', { deterministic: true }, digest);
    const version = this.db.pragma('user_version', { simple: true }) as number;
    if (version > LIBRARY_VERSION) throw new Error('This library needs a newer Melie version.');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS collections (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS captures (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL, domain TEXT NOT NULL,
        excerpt TEXT NOT NULL, note TEXT NOT NULL, collectionId TEXT REFERENCES collections(id),
        createdAt TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
        starred INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
        origin TEXT NOT NULL, inputHash TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS captures_fts USING fts5(id UNINDEXED, title, domain, excerpt, note, tokenize='unicode61 remove_diacritics 2');
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS exports (
        id TEXT PRIMARY KEY, captureId TEXT NOT NULL, revision INTEGER NOT NULL, title TEXT NOT NULL,
        state TEXT NOT NULL, createdAt TEXT NOT NULL, error TEXT, remoteId TEXT, remoteUrl TEXT,
        destination TEXT NOT NULL, snapshot TEXT NOT NULL,
        UNIQUE(captureId, revision, destination)
      );
      CREATE INDEX IF NOT EXISTS captures_recent ON captures(archived,createdAt DESC,id DESC);
      CREATE INDEX IF NOT EXISTS captures_collection_recent ON captures(collectionId,archived,createdAt DESC,id DESC);
      CREATE INDEX IF NOT EXISTS captures_star_recent ON captures(starred,archived,createdAt DESC,id DESC);
      CREATE INDEX IF NOT EXISTS exports_queue ON exports(state,createdAt,id);
      CREATE INDEX IF NOT EXISTS exports_recent ON exports(createdAt DESC,id DESC);
    `);
    if (version < 2)
      this.db.transaction(() => {
        this.db.exec(
          'DELETE FROM captures_fts; INSERT INTO captures_fts(rowid,id,title,domain,excerpt,note) SELECT rowid,id,title,domain,excerpt,note FROM captures; PRAGMA user_version=2;',
        );
      })();
    if (version < 3)
      this.db.transaction(() => {
        const columns = new Set(
          (this.db.prepare('PRAGMA table_info(captures)').all() as { name: string }[]).map(
            (c) => c.name,
          ),
        );
        if (!columns.has('source')) this.db.exec('ALTER TABLE captures ADD COLUMN source TEXT');
        if (!columns.has('sourceKind'))
          this.db.exec("ALTER TABLE captures ADD COLUMN sourceKind TEXT NOT NULL DEFAULT 'web'");
        if (!columns.has('socialKey'))
          this.db.exec('ALTER TABLE captures ADD COLUMN socialKey TEXT');
        this.db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS captures_social_identity ON captures(socialKey) WHERE socialKey IS NOT NULL;
        CREATE INDEX IF NOT EXISTS captures_kind_recent ON captures(sourceKind,archived,createdAt DESC,id DESC);
        CREATE TABLE IF NOT EXISTS browser_receipts (id TEXT PRIMARY KEY,captureId TEXT NOT NULL REFERENCES captures(id),tokenHash TEXT NOT NULL);
        PRAGMA user_version=3;`);
      })();
    if (version < 4)
      this.db.transaction(() => {
        if (
          !this.db.prepare("SELECT 1 FROM pragma_table_info('captures') WHERE name='noteDoc'").get()
        )
          this.db.exec('ALTER TABLE captures ADD COLUMN noteDoc TEXT');
        this.db.pragma('user_version = 4');
      })();
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS receipts_capture ON browser_receipts(captureId);
      CREATE TABLE IF NOT EXISTS browser_duplicates (
        id TEXT PRIMARY KEY, captureId TEXT NOT NULL REFERENCES captures(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS duplicates_capture ON browser_duplicates(captureId);
      CREATE TABLE IF NOT EXISTS deleted_browser_captures (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS deleted_social_posts (keyHash TEXT PRIMARY KEY, deletedAt INTEGER NOT NULL);
    `);
    // An interrupted delivery may already have reached Notion: verify it before any further creation.
    this.db
      .prepare(
        "UPDATE exports SET state='needs_attention', error='Melie stopped during delivery. Check delivery before trying again.' WHERE state IN ('sending','verifying')",
      )
      .run();
  }
  get<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value FROM settings WHERE key=?').get(key) as
      | { value: string }
      | undefined;
    return row ? JSON.parse(row.value) : fallback;
  }
  set(key: string, value: unknown) {
    this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(key, JSON.stringify(value));
  }
  capture(id: string): Capture {
    const row = this.db.prepare('SELECT * FROM captures WHERE id=?').get(id) as
      | CaptureRow
      | undefined;
    if (!row) throw new Error('Capture not found.');
    const { inputHash, source, sourceKind, socialKey, ...capture } = row;
    return {
      ...capture,
      url: sourceKind === 'note' ? null : capture.url,
      source: source ? JSON.parse(source) : null,
      starred: !!row.starred,
      archived: !!row.archived,
    };
  }
  private index(c: Capture) {
    const { rowid } = this.db.prepare('SELECT rowid FROM captures WHERE id=?').get(c.id) as {
      rowid: number;
    };
    this.db.prepare('DELETE FROM captures_fts WHERE rowid=?').run(rowid);
    this.db
      .prepare('INSERT INTO captures_fts(rowid,id,title,domain,excerpt,note) VALUES (?,?,?,?,?,?)')
      .run(rowid, c.id, c.title, c.domain, c.excerpt, c.note);
  }
  create(input: unknown, origin: 'manual' | 'browser' = 'manual') {
    const value = desktopCaptureSchema.parse(input);
    if (!value.url && (origin !== 'manual' || value.excerpt || value.source))
      throw new Error('A standalone note cannot have a browser source or excerpt.');
    validateNote(value);
    return this.db.transaction(() => {
      const old = this.db.prepare('SELECT inputHash FROM captures WHERE id=?').get(value.id) as
        | { inputHash: string }
        | undefined;
      const { source, noteDoc, ...legacy } = value;
      const identity = source && value.url ? socialIdentity(value.url, source) : null;
      // Preserve hashes of pre-social capture IDs, including retries from an old outbox.
      const hash = digest({
        ...legacy,
        ...(source && { source }),
        ...(noteDoc && { noteDoc }),
        origin,
      });
      if (old) {
        if (old.inputHash !== hash)
          throw new Error('This capture ID already belongs to different content.');
        return { capture: this.capture(value.id), deduplicated: true };
      }
      if (identity) {
        const duplicate = this.db
          .prepare('SELECT id FROM captures WHERE socialKey=?')
          .get(identity.key) as { id: string } | undefined;
        if (duplicate) return { capture: this.capture(duplicate.id), deduplicated: true };
      }
      const c = {
        ...value,
        // The existing SQLite column is NOT NULL. Only sourceKind 'note' uses an empty URL.
        url: identity?.url ?? value.url ?? '',
        domain: value.url ? new URL(identity?.url ?? value.url).hostname : '',
        createdAt: new Date().toISOString(),
        origin,
      };
      this.db
        .prepare(`INSERT INTO captures (id,title,url,domain,excerpt,note,collectionId,createdAt,origin,inputHash,source,sourceKind,socialKey,noteDoc)
        VALUES (@id,@title,@url,@domain,@excerpt,@note,@collectionId,@createdAt,@origin,@hash,@source,@sourceKind,@socialKey,@noteDoc)`)
        .run({
          ...c,
          hash,
          source: source ? JSON.stringify(source) : null,
          sourceKind: value.url ? source?.kind || 'web' : 'note',
          socialKey: identity?.key || null,
        });
      const saved = this.capture(c.id);
      this.index(saved);
      return { capture: saved, deduplicated: false };
    })();
  }
  browserCreate(input: unknown, token?: string, queuedAt?: string | null) {
    if (token !== undefined) z.string().uuid().parse(token);
    if (queuedAt != null) z.string().datetime().parse(queuedAt);
    return this.db.transaction(() => {
      const value = captureSchema.parse(input);
      const deleted = this.db
        .prepare('SELECT 1 FROM deleted_browser_captures WHERE id=?')
        .get(value.id);
      // Older libraries never recorded duplicate attempt IDs. Only a new save on this
      // Mac may pass the deletion time, even if an old outbox retries after a restart.
      const deletedAt = value.source
        ? this.db
            .prepare('SELECT deletedAt FROM deleted_social_posts WHERE keyHash=?')
            .pluck()
            .get(digest(socialIdentity(value.url, value.source).key))
        : undefined;
      if (!deleted && deletedAt !== undefined && queuedAt === undefined)
        throw new Error('Reload the updated Melie extension to finish this post safely.');
      const stale =
        typeof deletedAt === 'number' && (!queuedAt || Date.parse(queuedAt) <= deletedAt);
      if (stale && !deleted) {
        // Never retire an ID that belongs to a different live save.
        if (
          this.db
            .prepare(
              'SELECT 1 FROM captures WHERE id=? UNION ALL SELECT 1 FROM browser_duplicates WHERE id=?',
            )
            .get(value.id, value.id)
        )
          throw new Error('This capture ID already belongs to different content.');
        this.db.prepare('INSERT INTO deleted_browser_captures VALUES (?)').run(value.id);
      }
      if (deleted || stale) {
        return {
          capture: { id: value.id, title: 'Deleted capture' },
          deduplicated: true,
          editable: false,
          deleted: true,
        };
      }
      const result = this.create(value, 'browser');
      // Remember duplicate outbox IDs without granting an edit receipt, even for tokenless retries.
      const previous = this.db
        .prepare('SELECT captureId FROM browser_duplicates WHERE id=?')
        .pluck()
        .get(value.id);
      if (previous && previous !== result.capture.id)
        throw new Error('This capture ID already belongs to different content.');
      if (!previous && value.id !== result.capture.id)
        this.db
          .prepare('INSERT INTO browser_duplicates (id, captureId) VALUES (?,?)')
          .run(value.id, result.capture.id);
      let editable = false;
      if (token) {
        const { id } = value;
        const old = this.db.prepare('SELECT tokenHash FROM browser_receipts WHERE id=?').get(id) as
          | { tokenHash: string }
          | undefined;
        if (old && old.tokenHash !== digest(token))
          throw new Error('This browser receipt belongs to another capture attempt.');
        editable = !result.deduplicated || !!old;
        // A new attempt that matches another browser's post cannot claim its notes.
        if (!result.deduplicated)
          this.db
            .prepare('INSERT INTO browser_receipts VALUES (?,?,?)')
            .run(id, result.capture.id, digest(token));
      }
      const { id, title } = result.capture;
      return { capture: { id, title }, deduplicated: result.deduplicated, editable };
    })();
  }
  browserContext(input: unknown) {
    const p = z
      .object({ receiptId: z.string().uuid(), token: z.string().uuid() })
      .strict()
      .parse(input);
    const receipt = this.db
      .prepare('SELECT captureId FROM browser_receipts WHERE id=? AND tokenHash=?')
      .get(p.receiptId, digest(p.token)) as { captureId: string } | undefined;
    if (!receipt) throw new Error('This browser receipt is not authorized to edit the capture.');
    const c = this.capture(receipt.captureId);
    return { id: c.id, revision: c.revision, note: c.note, collectionId: c.collectionId };
  }
  browserAnnotate(input: unknown) {
    const p = z
      .object({
        receiptId: z.string().uuid(),
        token: z.string().uuid(),
        revision: z.number().int().positive(),
        note: z.string().max(NOTE_LIMIT),
        collectionId: z.string().uuid().nullable(),
      })
      .strict()
      .parse(input);
    const current = this.browserContext({ receiptId: p.receiptId, token: p.token });
    const c = this.update({
      id: current.id,
      revision: p.revision,
      note: p.note,
      collectionId: p.collectionId,
    });
    return { id: c.id, revision: c.revision, note: c.note, collectionId: c.collectionId };
  }
  update(input: unknown) {
    const value = updateSchema.parse(input);
    return this.db.transaction(() => {
      const old = this.capture(value.id);
      if (old.revision !== value.revision)
        throw new Error('This capture changed. Reload it before saving your note.');
      if (value.title !== undefined && old.url) throw new Error('A source title cannot be edited.');
      const title = value.title ?? old.title;
      // A receipt-based browser edit may move a formatted capture, but cannot
      // silently flatten its formatting when replacing the text.
      if (old.noteDoc && value.noteDoc === undefined && old.note !== value.note)
        throw new Error('Edit this formatted note in Melie on your Mac.');
      const noteDoc = value.noteDoc === undefined ? old.noteDoc : value.noteDoc;
      validateNote({ note: value.note, noteDoc });
      if (
        title === old.title &&
        old.note === value.note &&
        old.noteDoc === noteDoc &&
        old.collectionId === value.collectionId
      )
        return old;
      this.db
        .prepare(
          'UPDATE captures SET title=?, note=?, noteDoc=?, collectionId=?, revision=revision+1 WHERE id=?',
        )
        .run(title, value.note, noteDoc, value.collectionId, value.id);
      const saved = this.capture(value.id);
      this.index(saved);
      return saved;
    })();
  }
  flag(id: string, field: 'starred' | 'archived', value: boolean) {
    this.db.prepare(`UPDATE captures SET ${field}=? WHERE id=?`).run(value ? 1 : 0, id);
    return this.capture(id);
  }
  archiveSnapshot(): ArchiveSnapshot {
    // Bind confirmation to every archived revision without sending the list to the renderer.
    const hash = createHash('sha256');
    let count = 0;
    const rows = this.db.prepare(
      'SELECT id, revision FROM captures WHERE archived=1 ORDER BY createdAt DESC, id DESC',
    );
    for (const row of rows.iterate()) {
      hash.update(JSON.stringify(row));
      count++;
    }
    return { count, fingerprint: hash.digest('hex') };
  }
  deleteArchived(input: unknown) {
    const target = archiveDeletionSchema.parse(input);
    return this.db.transaction(() => {
      if (target.scope === 'all') {
        const current = this.archiveSnapshot();
        if (current.count !== target.count || current.fingerprint !== target.fingerprint)
          throw new Error('The archive changed. Review it before deleting.');
      }
      const where = target.scope === 'one' ? 'archived=1 AND id=? AND revision=?' : 'archived=1';
      const params = target.scope === 'one' ? [target.id, target.revision] : [];
      const ids = `SELECT id FROM captures WHERE ${where}`;
      const jobs = `SELECT id FROM exports WHERE captureId IN (${ids})`;
      if (this.db.prepare(`${jobs} AND state <> 'sent' LIMIT 1`).get(...params))
        throw new Error(
          'A Notion export is unfinished. Check delivery in Exports before deleting.',
        );
      this.db
        .prepare(`DELETE FROM settings WHERE key IN (SELECT ? || id FROM (${jobs}))`)
        .run(deliveryFlag(''), ...params);
      this.db.prepare(`DELETE FROM exports WHERE captureId IN (${ids})`).run(...params);
      this.db
        .prepare(
          `INSERT OR REPLACE INTO deleted_social_posts (keyHash, deletedAt)
           SELECT social_key_hash(socialKey), ? FROM captures WHERE ${where} AND socialKey IS NOT NULL`,
        )
        .run(Date.now(), ...params);
      this.db
        .prepare(`INSERT OR IGNORE INTO deleted_browser_captures ${ids} AND origin='browser'`)
        .run(...params);
      this.db
        .prepare(
          `INSERT OR IGNORE INTO deleted_browser_captures SELECT id FROM browser_duplicates WHERE captureId IN (${ids})`,
        )
        .run(...params);
      this.db.prepare(`DELETE FROM browser_receipts WHERE captureId IN (${ids})`).run(...params);
      this.db
        .prepare(
          `DELETE FROM captures_fts WHERE rowid IN (SELECT rowid FROM captures WHERE ${where})`,
        )
        .run(...params);
      const { changes } = this.db.prepare(`DELETE FROM captures WHERE ${where}`).run(...params);
      if (!changes)
        throw new Error(
          'This capture changed or is no longer archived. Review it before deleting.',
        );
      return changes;
    })();
  }
  metadata() {
    const counters = this.db
      .prepare(`SELECT count(CASE WHEN archived=0 THEN 1 END) AS 'all',
      count(CASE WHEN archived=0 AND collectionId IS NULL THEN 1 END) AS inbox,
      count(CASE WHEN archived=0 AND starred=1 THEN 1 END) AS starred,
      count(CASE WHEN archived=1 THEN 1 END) AS archive FROM captures`)
      .get() as { all: number; inbox: number; starred: number; archive: number };
    return {
      collections: this.collections(),
      counters,
      config: this.get<NotionConfig | null>('notionConfig', null),
      hasToken: !!this.get('notionSecret', ''),
      theme: this.get('theme', 'system'),
    };
  }
  capturePage(input: CaptureQuery = {}): Page<CaptureSummary> {
    const q = captureQuerySchema.parse(input);
    const scope = digest({
      query: q.query,
      view: q.view,
      collectionId: q.collectionId,
      kind: q.kind,
    });
    const clauses = ['c.archived=?'];
    const args: unknown[] = [q.view === 'archive' ? 1 : 0];
    if (q.view === 'inbox') clauses.push('c.collectionId IS NULL');
    if (q.view === 'starred') clauses.push('c.starred=1');
    if (q.collectionId) {
      clauses.push('c.collectionId=?');
      args.push(q.collectionId);
    }
    if (q.kind !== 'all') {
      clauses.push('c.sourceKind=?');
      args.push(q.kind);
    }
    const words = q.query.trim().split(/\s+/).filter(Boolean).slice(0, 12);
    const from = 'captures c';
    // Materialize matching row IDs, then seek in capture order. A direct FTS join
    // makes SQLite build a temporary sort and compute previews for every match.
    if (words.length) {
      clauses.push('c.rowid IN (SELECT rowid FROM captures_fts WHERE captures_fts MATCH ?)');
      args.push(words.map((w) => '"' + w.replaceAll('"', '""') + '"*').join(' AND '));
    }
    const where = clauses.join(' AND ');
    const { total } = this.db
      .prepare(`SELECT count(*) AS total FROM ${from} WHERE ${where}`)
      .get(...args) as { total: number };
    if (q.cursor) {
      const cursor = this.decodeCursor(q.cursor, scope);
      clauses.push('(c.createdAt,c.id)<(?,?)');
      args.push(cursor.createdAt, cursor.id);
    }
    const items = this.db
      .prepare(`SELECT c.id,c.title,c.domain,c.collectionId,c.createdAt,c.revision,c.starred,c.archived,c.sourceKind AS kind,
      substr(CASE WHEN length(c.excerpt)>0 THEN c.excerpt ELSE c.note END,1,240) AS preview,
      (SELECT state FROM exports e WHERE e.captureId=c.id AND e.revision=c.revision ORDER BY e.createdAt DESC,e.id DESC LIMIT 1) AS exportState
      FROM ${from} WHERE ${clauses.join(' AND ')} ORDER BY c.createdAt DESC,c.id DESC LIMIT ?`)
      .all(...args, q.limit + 1) as SummaryRow[];
    const more = items.length > q.limit;
    if (more) items.pop();
    const last = items.at(-1);
    return {
      items: items.map((c) => ({
        ...c,
        starred: !!c.starred,
        archived: !!c.archived,
      })),
      total,
      nextCursor: more && last ? this.encodeCursor(last, scope) : null,
    };
  }
  private encodeCursor(row: { createdAt: string; id: string }, scope: string) {
    return Buffer.from(JSON.stringify({ createdAt: row.createdAt, id: row.id, scope })).toString(
      'base64url',
    );
  }
  private decodeCursor(value: string, scope: string) {
    try {
      const cursor = z
        .object({
          createdAt: z.string().datetime(),
          id: z.string().uuid(),
          scope: z.literal(scope),
        })
        .strict()
        .parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
      return cursor;
    } catch {
      throw new Error('The page cursor is invalid. Reload the list.');
    }
  }
  captureDetail(id: string): CaptureDetail {
    const capture = this.capture(z.string().uuid().parse(id));
    const job = this.db
      .prepare(
        'SELECT id,captureId,revision,title,state,createdAt,error,remoteId,remoteUrl FROM exports WHERE captureId=? AND revision=? ORDER BY createdAt DESC,id DESC LIMIT 1',
      )
      .get(id, capture.revision) as ExportSummary | undefined;
    return { capture, export: job || null };
  }
  relatedCaptures(id: string) {
    return relatedCaptures(this.db, this.capture(z.string().uuid().parse(id)));
  }
  exportPage(input: { cursor?: string | null; limit?: number } = {}): Page<ExportSummary> {
    const q = z
      .object({
        cursor: z.string().max(1500).nullable().default(null),
        limit: z.number().int().min(1).max(100).default(40),
      })
      .strict()
      .parse(input);
    const args: unknown[] = [];
    let where = '';
    if (q.cursor) {
      const cursor = this.decodeCursor(q.cursor, 'exports');
      where = 'WHERE (createdAt,id)<(?,?)';
      args.push(cursor.createdAt, cursor.id);
    }
    const items = this.db
      .prepare(
        `SELECT id,captureId,revision,title,state,createdAt,error,remoteId,remoteUrl FROM exports ${where} ORDER BY createdAt DESC,id DESC LIMIT ?`,
      )
      .all(...args, q.limit + 1) as ExportSummary[];
    const more = items.length > q.limit;
    if (more) items.pop();
    const { total } = this.db.prepare('SELECT count(*) AS total FROM exports').get() as {
      total: number;
    };
    return { items, total, nextCursor: more ? this.encodeCursor(items.at(-1)!, 'exports') : null };
  }
  nextQueued() {
    return this.db
      .prepare("SELECT id FROM exports WHERE state='queued' ORDER BY createdAt,id LIMIT 1")
      .get() as { id: string } | undefined;
  }
  async backup(file: string) {
    await this.db.backup(file);
    return true;
  }
  async exportFile(file: string) {
    const data = this.portable();
    await writeFile(file, JSON.stringify(data, null, 2), { mode: 0o600 });
    const markdown = new MarkdownManager({ extensions: noteExtensions });
    const md = data.captures
      .map((c) => {
        const note = c.noteDoc ? markdown.serialize(JSON.parse(c.noteDoc)) : c.note;
        if (!c.url) return `# ${c.title}\n\n${note}\n`;
        const quote = c.excerpt
          .split('\n')
          .map((line) => '> ' + line)
          .join('\n');
        return `# ${c.title}\n\nSource: ${c.url}\nCaptured: ${c.createdAt}\n\n${quote}\n\n## Your note\n\n${note}\n`;
      })
      .join('\n---\n\n');
    await writeFile(file.replace(/\.json$/i, '') + '.md', md, { mode: 0o600 });
    return true;
  }
  async restoreFile(file: string) {
    if ((await stat(file)).size > 32 * 1024 * 1024)
      throw new Error('Choose a Melie JSON export of 32 MiB or less.');
    this.restore(JSON.parse(await readFile(file, 'utf8')));
    return true;
  }
  collections(): Collection[] {
    return this.db
      .prepare(`SELECT col.id,col.name,count(c.id) AS count FROM collections col
      LEFT JOIN captures c ON c.collectionId=col.id AND c.archived=0 GROUP BY col.id ORDER BY col.name COLLATE NOCASE`)
      .all() as Collection[];
  }
  addCollection(name: string) {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 80)
      throw new Error('Collection names must be 1–80 characters.');
    const id = randomUUID();
    this.db.prepare('INSERT INTO collections VALUES (?,?)').run(id, trimmed);
    return id;
  }
  job(id: string): ExportJob {
    const row = this.db.prepare('SELECT * FROM exports WHERE id=?').get(id) as
      | ExportJob
      | undefined;
    if (!row) throw new Error('Export not found.');
    return row;
  }
  enqueue(captureId: string, revision: number, config: NotionConfig) {
    return this.db.transaction(() => {
      const c = this.capture(captureId);
      if (c.revision !== revision)
        throw new Error('The capture changed. Review the current version before sending.');
      const destination = digest(config);
      const existing = this.db
        .prepare('SELECT * FROM exports WHERE captureId=? AND revision=? AND destination=?')
        .get(captureId, revision, destination) as ExportJob | undefined;
      if (existing) return existing;
      const id = randomUUID();
      const row = this.db.prepare('SELECT name FROM collections WHERE id=?').get(c.collectionId) as
        | { name: string }
        | undefined;
      const collection = row?.name ?? '';
      const snapshot = JSON.stringify({ capture: c, collection, config });
      this.db
        .prepare(`INSERT INTO exports (id,captureId,revision,title,state,createdAt,destination,snapshot)
        VALUES (?,?,?,?,'queued',?,?,?)`)
        .run(id, c.id, c.revision, c.title, new Date().toISOString(), destination, snapshot);
      return this.job(id);
    })();
  }
  jobState(
    id: string,
    state: ExportJob['state'],
    error: string | null = null,
    remoteId?: string,
    remoteUrl?: string,
  ) {
    this.db
      .prepare(
        'UPDATE exports SET state=?,error=?,remoteId=COALESCE(?,remoteId),remoteUrl=COALESCE(?,remoteUrl) WHERE id=?',
      )
      .run(state, error, remoteId ?? null, remoteUrl ?? null, id);
  }
  portable() {
    return {
      format: 'melie-library',
      version: 1,
      exportedAt: new Date().toISOString(),
      captures: (
        this.db.prepare('SELECT id FROM captures ORDER BY createdAt DESC').all() as { id: string }[]
      ).map((c) => this.capture(c.id)),
      collections: this.collections(),
      exports: this.db
        .prepare('SELECT * FROM exports ORDER BY createdAt DESC,id DESC')
        .all() as ExportJob[],
    };
  }
  restore(input: unknown) {
    const data = librarySchema.parse(input);
    if (this.db.prepare('SELECT 1 FROM captures UNION ALL SELECT 1 FROM collections LIMIT 1').get())
      throw new Error(
        'Restore requires an empty library. Your current library has not been changed.',
      );

    this.db.transaction(() => {
      const insertCollection = this.db.prepare('INSERT INTO collections VALUES (?,?)');
      for (const collection of data.collections)
        insertCollection.run(collection.id, collection.name);

      const history = this.db.prepare(
        'UPDATE captures SET createdAt=?,revision=?,starred=?,archived=? WHERE id=?',
      );
      for (const row of data.captures) {
        const { origin, createdAt, revision, starred, archived, domain, ...capture } = row;
        const saved = this.create(capture, origin);
        if (saved.deduplicated)
          throw new Error('The import contains duplicate capture IDs or post identities.');
        history.run(createdAt, revision, Number(starred), Number(archived), capture.id);
      }

      const insertExport = this.db.prepare(
        'INSERT INTO exports (id,captureId,revision,title,state,createdAt,error,remoteId,remoteUrl,destination,snapshot) VALUES (@id,@captureId,@revision,@title,@state,@createdAt,@error,@remoteId,@remoteUrl,@destination,@snapshot)',
      );
      for (const job of data.exports) {
        const snapshot = snapshotSchema.parse(JSON.parse(job.snapshot));
        if (
          snapshot.capture.id !== job.captureId ||
          snapshot.capture.revision !== job.revision ||
          this.capture(job.captureId).revision < job.revision ||
          digest(snapshot.config) !== job.destination
        )
          throw new Error('The export history does not match the saved snapshot.');
        const sent = job.state === 'sent';
        insertExport.run({ ...job, state: sent ? 'sent' : 'needs_attention' });
        // Portable files omit settings. An absent delivery marker cannot prove a POST never ran.
        if (!sent) this.set(deliveryFlag(job.id), true);
      }
    })();
  }
  close() {
    this.db.close();
  }
}
