import { test } from 'node:test';
import './nativeBridge.test';
import { z } from 'zod';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, mkdtempSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { libraryPath } from '../src/libraryPath';
import { Store, digest } from '../src/store';
import { deliver, exportPayload, notionId, NotionError } from '../src/notion';
import { captureSchema, deliveryFlag, socialIdentity, type NotionConfig } from '../src/shared';
import { createDatabaseService } from '../src/db-client';

const quoteBlock = z.object({
  quote: z.object({ rich_text: z.array(z.object({ text: z.object({ content: z.string() }) })) }),
});

const sample = () => ({
  id: randomUUID(),
  title: 'Building useful local tools',
  url: 'https://example.com/source',
  excerpt: 'An exact passage from a café.',
  note: 'Keep the source close to the work.',
  collectionId: null,
});
const config: NotionConfig = {
  dataSourceId: randomUUID(),
  label: 'Test library',
  mapping: { title: 'title', exportId: 'export' },
};
async function fixture(fn: (s: Store, file: string) => Promise<void> | void) {
  const dir = mkdtempSync(join(tmpdir(), 'melie-unit-'));
  const file = join(dir, 'library.sqlite');
  let s: Store | undefined;
  try {
    s = new Store(file);
    await fn(s, file);
  } finally {
    if (s?.db.open) s.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
test('profile selection reuses existing databases and never escapes a test directory', () => {
  const root = mkdtempSync(join(tmpdir(), 'melie-profile-'));
  try {
    const current = join(root, 'Melie', 'melie.sqlite');
    const previous = join(root, 'Clivo', 'clivo.sqlite');
    assert.equal(libraryPath(root), current);
    mkdirSync(join(root, 'Clivo'));
    writeFileSync(previous, '');
    assert.equal(libraryPath(root), previous);
    const isolated = join(root, 'scratch');
    assert.equal(libraryPath(root, isolated), join(isolated, 'melie.sqlite'));
    mkdirSync(isolated);
    writeFileSync(join(isolated, 'clivo.sqlite'), '');
    assert.equal(libraryPath(root, isolated), join(isolated, 'clivo.sqlite'));
    mkdirSync(join(root, 'Melie'));
    writeFileSync(current, '');
    assert.equal(libraryPath(root), current);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test('a legacy portable library can be restored and exported as Melie', () =>
  fixture((s) => {
    const data = s.portable();
    assert.equal(data.format, 'melie-library');
    s.restore({ ...data, format: 'clivo-library' });
    assert.equal(s.portable().format, 'melie-library');
  }));
test('captures survive reopening; a repeated ID is durable and a conflicting payload is rejected', () =>
  fixture((s, file) => {
    const c = sample();
    s.create(c);
    s.close();
    const reopened = new Store(file);
    try {
      assert.equal(reopened.capture(c.id).excerpt, c.excerpt);
      assert.equal(reopened.create(c).deduplicated, true);
      assert.equal(reopened.capturePage().total, 1);
      assert.throws(() => reopened.create({ ...c, note: 'Different' }), /different content/);
    } finally {
      reopened.close();
    }
  }));
test('standalone notes retain formatting, searchable text and title across export and restore', () =>
  fixture(async (s, file) => {
    const noteDoc = JSON.stringify({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Research' }] },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Résumé', marks: [{ type: 'bold' }] }],
        },
      ],
    });
    const note = 'Research\nRésumé';
    const input = {
      id: randomUUID(),
      url: null,
      title: 'Draft',
      note,
      noteDoc,
      collectionId: null,
    };
    const c = s.create(input).capture;
    assert.equal(c.url, null);
    assert.equal(s.capturePage({ kind: 'web' }).total, 0);
    const page = s.capturePage({ query: 'resume', kind: 'note' });
    assert.equal(page.items[0].preview, note);
    assert(!('noteDoc' in page.items[0]));
    assert.throws(() => s.browserCreate(input, randomUUID()));
    assert.throws(() => s.create({ ...input, id: randomUUID(), excerpt: 'fake' }));
    assert.throws(
      () => s.create({ ...input, id: randomUUID(), note: 'different' }),
      /does not match/,
    );
    const { id, revision } = c;
    const updated = s.update({
      id,
      revision,
      title: 'Field journal',
      note,
      noteDoc,
      collectionId: null,
    });
    assert.equal(updated.revision, 2);
    assert.equal(s.capturePage({ query: 'journal' }).total, 1);
    const payload = exportPayload(randomUUID(), updated, '', {
      ...config,
      mapping: { ...config.mapping, url: 'URL' },
    });
    assert(!('URL' in payload.properties));
    assert(!JSON.stringify(payload.children).includes('Link only'));
    const output = file + '.json';
    await s.exportFile(output);
    const markdown = readFileSync(file + '.md', 'utf8');
    assert.match(markdown, /# Field journal\n\n## Research\n\n\*\*Résumé\*\*/);
    assert(!markdown.includes('Source:'));
    const copy = new Store(':memory:');
    try {
      await copy.restoreFile(output);
      assert.deepEqual(copy.capture(id), updated);
    } finally {
      copy.close();
    }
  }));

test('an invalid block in a JSON backup cannot make a partially restored library', () =>
  fixture((s) => {
    const data = s.portable();
    const [valid, invalid] = [sample(), sample()].map((item) => s.create(item).capture);
    const copy = new Store(':memory:');
    try {
      for (const block of [
        { type: 'heading', attrs: { level: 4 } },
        { type: 'codeBlock', attrs: { language: ['js'] } },
        {
          type: 'orderedList',
          attrs: { start: 'one' },
          content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }],
        },
      ]) {
        const noteDoc = JSON.stringify({ type: 'doc', content: [block] });
        assert.throws(
          () => copy.restore({ ...data, captures: [valid, { ...invalid, note: '', noteDoc }] }),
          /heading level|code block language|numbered list/,
        );
        assert.equal(copy.capturePage().total, 0);
      }
    } finally {
      copy.close();
    }
  }));

test('formatting alone creates a revision and a browser edit cannot flatten it or change the source', () =>
  fixture((s) => {
    const token = randomUUID();
    const input = { ...sample(), note: 'One line' };
    const { id } = input;
    s.browserCreate(input, token);
    const noteDoc = JSON.stringify({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: input.note }] },
      ],
    });
    const update = { id, revision: 1, note: input.note, collectionId: null };
    assert.throws(() => s.update({ ...update, title: 'Fake title' }), /source title/);
    assert.throws(() => s.update({ ...update, noteDoc: '{"type":"script"}' }));
    const result = s.update({ ...update, noteDoc });
    assert.equal(result.revision, 2);
    assert.equal(result.excerpt, input.excerpt);
    const receipt = { receiptId: id, token };
    assert(!('noteDoc' in s.browserContext(receipt)));
    const edit = {
      ...receipt,
      revision: 2,
      collectionId: s.addCollection('Research'),
      note: input.note,
    };
    assert.throws(() => s.browserAnnotate({ ...edit, note: 'Replacement' }), /formatted note/);
    s.browserAnnotate(edit);
    assert.equal(s.capture(id).noteDoc, noteDoc);
    assert.equal(s.capture(id).collectionId, edit.collectionId);
    assert.equal(s.update({ ...update, revision: 3, noteDoc: null }).noteDoc, null);
  }));

test('a v3 desktop library is backed up before enabling formatting and leaves literal notes intact', () =>
  fixture(async (s, file) => {
    const original = { ...sample(), note: '# untouched\n**literal** <b>HTML</b>' };
    const c = s.create(original).capture;
    s.db.exec('ALTER TABLE captures DROP COLUMN noteDoc; PRAGMA user_version=3;');
    s.close();
    const db = createDatabaseService(file, join(__dirname, '../dist/db-worker.cjs'));
    try {
      await db.ready;
      assert.deepEqual((await db.captureDetail(c.id)).capture, c);
      assert.equal((await db.create(original)).deduplicated, true);
      assert(readdirSync(join(file, '..')).some((name) => name.includes('.before-v4-')));
    } finally {
      await db.close();
    }
  }));

test('a note update preserves immutable source and rejects a stale revision', () =>
  fixture((s) => {
    const c = s.create(sample()).capture;
    const next = s.update({ id: c.id, revision: 1, note: 'My new note', collectionId: null });
    assert.equal(next.revision, 2);
    assert.equal(next.excerpt, c.excerpt);
    assert.equal(next.url, c.url);
    assert.throws(
      () => s.update({ id: c.id, revision: 1, note: 'Stale', collectionId: null }),
      /changed/,
    );
  }));
test('full text search supports accents, note updates and punctuation without SQL injection', () =>
  fixture((s) => {
    const c = s.create(sample()).capture;
    assert.equal(s.capturePage({ query: 'cafe' }).total, 1);
    s.update({ id: c.id, revision: 1, note: 'Résumé of the discussion', collectionId: null });
    assert.equal(s.capturePage({ query: 'resume' }).total, 1);
    assert.doesNotThrow(() => s.capturePage({ query: '" OR 1=1 --' }));
    assert.equal(s.capturePage({ query: 'nonexistent' }).total, 0);
  }));
test('related captures rank shared words across collections and return only short explanations', () =>
  fixture((s) => {
    const save = (title: string, excerpt = '', note = '', collectionId: string | null = null) =>
      s.create({ ...sample(), title, excerpt, note, collectionId }).capture;
    const current = save(
      'Wildflower survey',
      'Butterflies visit the meadow.',
      'Pollen near the café',
    );
    const best = save(
      'Habitat',
      'Meadow pollen at a cafe.',
      'Butterflies',
      s.addCollection('Travel'),
    );
    save('Butterflies');
    save('Fieldwork', 'A meadow');
    save('Routes', '', 'Pollen');
    const related = s.relatedCaptures(current.id);
    assert.equal(related.length, 3);
    assert(!related.some((match) => match.id === current.id));
    assert.deepEqual(related[0], {
      id: best.id,
      title: best.title,
      domain: best.domain,
      createdAt: best.createdAt,
      terms: ['café', 'Pollen', 'Butterflies'],
    });
    assert.deepEqual(s.relatedCaptures(current.id), related);
    assert(!('related' in s.capturePage().items[0]));
    assert(!('related' in s.portable().captures[0]));
  }));
test('a shared phrase outranks scattered words and appears only once in the explanation', () =>
  fixture((s) => {
    const save = (title: string) => s.create({ ...sample(), title, excerpt: '', note: '' }).capture;
    const current = save('Coral reefs');
    const exact = save('Mapping coral reefs');
    const loose = save('Reefs formed by coral');
    const related = s.relatedCaptures(current.id);
    assert.deepEqual(
      related.map((item) => item.id),
      [exact.id, loose.id],
    );
    assert.deepEqual(related[0].terms, ['Coral reefs']);
  }));
test('related captures follow saved note revisions and archive changes without matching domains', () =>
  fixture((s) => {
    const c = s.create({
      ...sample(),
      title: 'Example',
      excerpt: 'This is about 2026',
      note: '',
    }).capture;
    const other = s.create({
      ...sample(),
      title: 'Garden',
      excerpt: 'About this 2026',
      note: 'Résumé',
    }).capture;
    const related = () => s.relatedCaptures(c.id);
    assert.deepEqual(related(), []);
    s.update({ id: c.id, revision: 1, note: '"resume" OR *', collectionId: null });
    assert.deepEqual(
      related().map((match) => match.id),
      [other.id],
    );
    s.flag(other.id, 'archived', true);
    assert.deepEqual(related(), []);
    s.flag(other.id, 'archived', false);
    assert.equal(related().length, 1);
    s.update({ id: other.id, revision: 1, note: '', collectionId: null });
    assert.deepEqual(related(), []);
  }));
test('common boilerplate cannot drown out a distinctive connection in a long passage', () =>
  fixture((s) => {
    const c = s.create({
      ...sample(),
      excerpt: 'Newsletter subscription '.repeat(800),
      note: 'Glaciers',
    }).capture;
    for (let i = 0; i < 20; i++) s.create({ ...sample(), excerpt: 'Newsletter subscription' });
    const match = s.create({ ...sample(), title: 'Glaciers' }).capture;
    const related = s.relatedCaptures(c.id);
    assert.deepEqual(
      related.map((item) => item.id),
      [match.id],
    );
    assert.deepEqual(related[0].terms, ['Glaciers']);
  }));
test('related captures break ties by library order and filter archived rows before limiting', () =>
  fixture((s) => {
    const save = () => s.create({ ...sample(), title: 'Albatross', excerpt: '', note: '' }).capture;
    const current = save();
    const matches = Array.from({ length: 5 }, save);
    s.db.prepare('UPDATE captures SET createdAt=?').run('2026-01-01T00:00:00.000Z');
    const ids = matches
      .map((c) => c.id)
      .sort()
      .reverse();
    s.flag(ids[0], 'archived', true);
    s.flag(ids[1], 'archived', true);
    const results = () => s.relatedCaptures(current.id).map((match) => match.id);
    assert.deepEqual(results(), ids.slice(2));
    s.flag(ids[0], 'archived', false);
    assert.deepEqual(results(), [ids[0], ids[2], ids[3]]);
  }));
test('archived boilerplate stays out of explanations and browser responses', () =>
  fixture((s) => {
    const c = s.create({ ...sample(), title: 'Expedition', note: 'Kestrels' }).capture;
    for (let i = 0; i < 80; i++) {
      const old = s.create({ ...sample(), title: 'Expedition' }).capture;
      s.flag(old.id, 'archived', true);
    }
    const token = randomUUID();
    const receipt = s.browserCreate({ ...sample(), title: 'Expedition', note: 'Kestrels' }, token);
    const [match] = s.relatedCaptures(c.id);
    assert.equal(match.id, receipt.capture.id);
    assert.deepEqual(match.terms, ['Kestrels']);
    assert(!('related' in receipt.capture));
    assert(!('related' in s.browserContext({ receiptId: match.id, token })));
    assert.throws(() => s.relatedCaptures('invalid'));
    assert.throws(() => s.relatedCaptures(randomUUID()), /not found/);
  }));
test('double export requests share an ID; the queued snapshot is immutable', () =>
  fixture((s) => {
    const c = s.create(sample()).capture;
    const j = s.enqueue(c.id, 1, config);
    assert.equal(s.enqueue(c.id, 1, config).id, j.id);
    s.update({ id: c.id, revision: 1, note: 'Later', collectionId: null });
    assert.equal(JSON.parse(s.job(j.id).snapshot).capture.note, c.note);
    assert.notEqual(s.enqueue(c.id, 2, config).id, j.id);
    assert.throws(() => s.enqueue(c.id, 1, config), /changed/);
  }));
test('portable restore retains IDs, history and FTS; malformed restore rolls back', () =>
  fixture((s) => {
    const c = s.create(sample()).capture;
    s.flag(c.id, 'starred', true);
    s.enqueue(c.id, 1, config);
    const data = s.portable();
    const dir = mkdtempSync(join(tmpdir(), 'melie-restore-'));
    const restored = new Store(join(dir, 'restore.sqlite'));
    try {
      restored.restore(data);
      assert.equal(restored.capture(c.id).starred, true);
      assert.equal(restored.capturePage({ query: 'cafe' }).total, 1);
      assert.equal(restored.exportPage().items[0].state, 'needs_attention');
      assert.throws(() => restored.restore(data), /empty library/);
    } finally {
      restored.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }));
test('oversized excerpts, nonweb URLs and unsupported properties are rejected', () => {
  assert.equal(captureSchema.safeParse({ ...sample(), url: 'javascript:alert(1)' }).success, false);
  assert.equal(
    captureSchema.safeParse({ ...sample(), url: 'https://user@example.com' }).success,
    false,
  );
  assert.equal(captureSchema.safeParse({ ...sample(), excerpt: 'x'.repeat(20001) }).success, false);
  assert.equal(captureSchema.safeParse({ ...sample(), approved: true }).success, false);
});
test('Notion IDs and rich text use bounded chunks without truncation', () =>
  fixture((s) => {
    assert.equal(
      notionId('https://notion.so/Test-0123456789abcdef0123456789abcdef?v=abc'),
      '01234567-89ab-cdef-0123-456789abcdef',
    );
    const c = s.create({ ...sample(), excerpt: 'é'.repeat(20000) }).capture;
    const p = exportPayload(randomUUID(), c, '', config);
    const quote = quoteBlock.parse(p.children[1]).quote.rich_text;
    assert.equal(quote.length, 10);
    assert.equal(quote.map((x) => x.text.content).join(''), c.excerpt);
  }));
test('a timeout after page creation never causes a second create', () =>
  fixture(async (s) => {
    const c = s.create(sample()).capture;
    const j = s.enqueue(c.id, 1, config);
    let posts = 0;
    const request = async (path: string) => {
      if (path.includes('/query')) return { results: [] };
      if (path === '/pages') {
        posts++;
        throw new TypeError('network lost');
      }
      throw new Error('unexpected request');
    };
    await deliver(s, j.id, request);
    assert.equal(s.job(j.id).state, 'needs_attention');
    await deliver(s, j.id, request);
    assert.equal(posts, 1);
    assert.match(s.job(j.id).error!, /uncertain/);
  }));
test('a known Notion rejection can be retried, and error states survive a restart', () =>
  fixture(async (s, file) => {
    const c = s.create(sample()).capture;
    const j = s.enqueue(c.id, 1, config);
    let posts = 0;
    const request = async (path: string) => {
      if (path.includes('/query')) return { results: [] };
      posts++;
      throw new NotionError(429, '2');
    };
    await deliver(s, j.id, request);
    await deliver(s, j.id, request);
    assert.equal(posts, 2);
    assert.match(s.job(j.id).error!, /Wait 2/);
    s.jobState(j.id, 'sending');
    s.close();
    const reopened = new Store(file);
    try {
      assert.equal(reopened.job(j.id).state, 'needs_attention');
    } finally {
      reopened.close();
    }
  }));
test('Sent requires the expected page properties and full block content', () =>
  fixture(async (s) => {
    const c = s.create(sample()).capture;
    const j = s.enqueue(c.id, 1, config);
    const payload = exportPayload(j.id, c, '', config);
    let posts = 0;
    const page = {
      id: randomUUID(),
      url: 'https://www.notion.so/test',
      properties: payload.properties,
    };
    const request = async (path: string) => {
      if (path.includes('/query')) return { results: [] };
      if (path === '/pages') {
        posts++;
        return page;
      }
      if (path.startsWith('/pages/')) return page;
      if (path.includes('/children')) return { results: payload.children, has_more: false };
      throw new Error('unexpected request');
    };
    await deliver(s, j.id, request);
    assert.equal(posts, 1);
    assert.equal(s.job(j.id).state, 'sent');
    await deliver(s, j.id, request);
    assert.equal(posts, 1);
  }));
test('a changed remote passage is never silently overwritten', () =>
  fixture(async (s) => {
    const c = s.create(sample()).capture;
    const j = s.enqueue(c.id, 1, config);
    const p = exportPayload(j.id, c, '', config);
    const page = { id: randomUUID(), properties: p.properties };
    let posts = 0;
    const request = async (path: string) => {
      if (path.includes('/query')) return { results: [page] };
      if (path.startsWith('/pages/')) return page;
      if (path.includes('/children')) return { results: [], has_more: false };
      posts++;
      throw new Error('must not create');
    };
    await deliver(s, j.id, request);
    assert.equal(s.job(j.id).state, 'needs_attention');
    assert.equal(posts, 0);
  }));
test('a malformed restore rolls back all imported captures', () =>
  fixture((s) => {
    const c = sample();
    const data = {
      format: 'melie-library',
      version: 1,
      collections: [],
      captures: [
        { ...c, revision: 1, createdAt: new Date().toISOString() },
        { ...sample(), revision: 0, createdAt: 'invalid' },
      ],
    };
    assert.throws(() => s.restore(data));
    assert.equal(s.capturePage().total, 0);
  }));
test('Notion chunking preserves emoji at a 2,000-character boundary', () =>
  fixture((s) => {
    const text = 'a'.repeat(1999) + '😀' + 'b'.repeat(2000);
    const c = s.create({ ...sample(), excerpt: text }).capture;
    const chunks = quoteBlock
      .parse(exportPayload(randomUUID(), c, '', config).children[1])
      .quote.rich_text.map((x) => x.text.content);
    assert(chunks.every((s: string) => s.length <= 2000 && Buffer.from(s).toString('utf8') === s));
    assert.equal(chunks.join(''), text);
  }));
test('a live SQLite backup reopens with the same source and note', () =>
  fixture(async (s) => {
    const c = s.create(sample()).capture;
    const dir = mkdtempSync(join(tmpdir(), 'melie-backup-'));
    const target = join(dir, 'backup.sqlite');
    try {
      await s.db.backup(target);
      const copy = new Store(target);
      try {
        assert.equal(copy.capture(c.id).excerpt, c.excerpt);
        assert.equal(copy.capture(c.id).note, c.note);
      } finally {
        copy.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }));
test('capture pages contain bounded summaries, not full source or export snapshots', () =>
  fixture((s) => {
    const c = s.create({
      ...sample(),
      excerpt: 'full-source-marker '.repeat(900),
      note: 'private-note-marker '.repeat(100),
    }).capture;
    s.enqueue(c.id, c.revision, config);
    const page = s.capturePage({ limit: 40 });
    assert.equal(page.items.length, 1);
    assert(page.items[0].preview.length <= 240);
    assert(!('excerpt' in page.items[0]));
    assert(!('note' in page.items[0]));
    assert(!JSON.stringify(page).includes('private-note-marker'));
    assert.equal(s.captureDetail(c.id).capture.excerpt, c.excerpt);
    assert(!('snapshot' in s.captureDetail(c.id).export!));
    assert(!('captures' in s.metadata()));
    assert(!('exports' in s.metadata()));
  }));
test('keyset pagination handles identical timestamps without duplicates or omissions', () =>
  fixture((s) => {
    const ids: string[] = [];
    s.db.transaction(() => {
      for (let i = 0; i < 105; i++) {
        const c = s.create({ ...sample(), title: 'Shared title ' + i }).capture;
        ids.push(c.id);
        s.db
          .prepare('UPDATE captures SET createdAt=? WHERE id=?')
          .run('2026-01-01T00:00:00.000Z', c.id);
      }
    })();
    const actual: string[] = [];
    let cursor: string | null = null;
    do {
      const p = s.capturePage({ limit: 17, cursor });
      assert.equal(p.total, 105);
      actual.push(...p.items.map((c) => c.id));
      cursor = p.nextCursor;
    } while (cursor);
    assert.deepEqual(actual, [...ids].sort().reverse());
    assert.equal(new Set(actual).size, 105);
  }));
test('filters run before pagination and cursors cannot cross search scopes', () =>
  fixture((s) => {
    const collection = s.addCollection('Evidence');
    s.db.transaction(() => {
      for (let i = 0; i < 70; i++) {
        const c = s.create({
          ...sample(),
          title: 'Evidence source ' + i,
          collectionId: i < 35 ? collection : null,
        }).capture;
        if (i % 3 === 0) s.flag(c.id, 'starred', true);
        if (i % 7 === 0) s.flag(c.id, 'archived', true);
      }
    })();
    const filtered = s.capturePage({
      view: 'starred',
      collectionId: collection,
      limit: 4,
      query: 'Evidence',
    });
    assert(filtered.items.every((c) => c.starred && !c.archived && c.collectionId === collection));
    assert(filtered.total > filtered.items.length);
    assert.throws(() => s.capturePage({ view: 'archive', cursor: filtered.nextCursor! }), /cursor/);
    assert.throws(() => s.capturePage({ cursor: 'not-a-cursor' }), /cursor/);
    const inbox = s.capturePage({ view: 'inbox', limit: 100 });
    assert(inbox.items.every((c) => !c.archived && c.collectionId === null));
    assert.equal(s.capturePage({ view: 'archive', limit: 100 }).total, 10);
  }));
test('export history is paged and never exposes immutable snapshot bodies', () =>
  fixture((s) => {
    s.db.transaction(() => {
      for (let i = 0; i < 53; i++) {
        const c = s.create(sample()).capture;
        s.enqueue(c.id, 1, config);
      }
    })();
    const first = s.exportPage({ limit: 20 });
    const second = s.exportPage({ limit: 20, cursor: first.nextCursor });
    assert.equal(first.total, 53);
    assert.equal(first.items.length, 20);
    assert.equal(second.items.length, 20);
    assert(!first.items.some((j) => 'snapshot' in j || 'destination' in j));
    assert.equal(new Set([...first.items, ...second.items].map((j) => j.id)).size, 40);
    assert(s.nextQueued());
  }));
test('the worker owns SQLite, commits mutations and drains accepted requests on close', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'melie-worker-'));
  const file = join(dir, 'library.sqlite');
  const workerFile = join(__dirname, '../dist/db-worker.cjs');
  const database = createDatabaseService(file, workerFile);
  try {
    await database.ready;
    const input = sample();
    const first = await database.create(input);
    assert.equal(first.capture.id, input.id);
    assert.equal((await database.create(input)).deduplicated, true);
    const page = await database.capturePage({ limit: 1 });
    assert.equal(page.items[0].id, input.id);
    assert.equal((await database.captureDetail(input.id)).capture.note, input.note);
    const pending = database.update({
      id: input.id,
      revision: 1,
      note: 'Worker commit',
      collectionId: null,
    });
    const closing = database.close();
    await pending;
    await closing;
    const reopened = new Store(file);
    try {
      assert.equal(reopened.capture(input.id).note, 'Worker commit');
    } finally {
      reopened.close();
    }
  } finally {
    await database.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('worker migration backs up legacy libraries and rebuilds mismatched FTS row IDs without changing sources', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'melie-migration-'));
  const file = join(dir, 'library.sqlite');
  const legacy = new Store(file);
  const first = legacy.create(sample()).capture;
  const second = legacy.create({ ...sample(), title: 'Other evidence' }).capture;
  const job = legacy.enqueue(first.id, 1, config);
  legacy.db.exec('DELETE FROM captures_fts; PRAGMA user_version=0;');
  legacy.db
    .prepare('INSERT INTO captures_fts(rowid,id,title,domain,excerpt,note) VALUES (?,?,?,?,?,?)')
    .run(99, first.id, first.title, first.domain, first.excerpt, first.note);
  legacy.close();
  const database = createDatabaseService(file, join(__dirname, '../dist/db-worker.cjs'));
  try {
    await database.ready;
    assert.equal((await database.capturePage({ query: 'Other' })).items[0].id, second.id);
    assert.deepEqual((await database.captureDetail(first.id)).capture, first);
    assert.equal((await database.job(job.id)).snapshot, job.snapshot);
    const backup = readdirSync(dir).find((name) => name.includes('.before-v4-'));
    assert(backup);
    const copy = new Store(join(dir, backup));
    try {
      assert.equal(copy.capture(first.id).excerpt, first.excerpt);
      assert.equal(copy.job(job.id).snapshot, job.snapshot);
    } finally {
      copy.close();
    }
  } finally {
    await database.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
const tweet = () => ({
  ...sample(),
  title: '@builder · Useful local tools',
  url: 'https://twitter.com/builder/status/123456789?ref=timeline',
  source: {
    kind: 'tweet' as const,
    postId: '123456789',
    author: '@builder',
    publishedAt: '2026-10-23T09:00:00.000Z',
    community: null,
    contentScope: 'visible' as const,
  },
});
test('social identities canonicalize permalinks and reject a different post, domain or comment', () => {
  const input = tweet();
  assert.equal(socialIdentity(input.url, input.source).key, 'tweet:123456789');
  assert.equal(
    socialIdentity(input.url, input.source).url,
    'https://x.com/builder/status/123456789',
  );
  assert.throws(() =>
    socialIdentity('https://evil.example/builder/status/123456789', input.source),
  );
  assert.throws(() => socialIdentity('https://x.com/builder/status/999', input.source));
  const reddit = {
    ...input.source,
    kind: 'reddit' as const,
    postId: 'abc12',
    community: 'r/programming',
  };
  assert.equal(
    socialIdentity('https://old.reddit.com/r/programming/comments/abc12/title/?context=3', reddit)
      .key,
    'reddit:abc12',
  );
  assert.throws(() =>
    socialIdentity('https://www.reddit.com/r/programming/comments/abc12/title/comment123/', reddit),
  );
});
test('a repeated social post uses one immutable capture even with a fresh browser ID', () =>
  fixture((s) => {
    const input = tweet();
    const token = randomUUID();
    const first = s.browserCreate(input, token);
    assert.equal(s.browserCreate(input, token).editable, true);
    const otherId = randomUUID();
    const otherToken = randomUUID();
    const second = s.browserCreate(
      {
        ...input,
        id: otherId,
        excerpt: 'Changed remote text',
        note: 'Must not overwrite the first note',
      },
      otherToken,
    );
    assert.equal(first.editable, true);
    assert.equal(second.editable, false);
    assert.equal(second.deduplicated, true);
    assert.equal(second.capture.id, first.capture.id);
    assert.deepEqual(Object.keys(second.capture).sort(), ['id', 'title']);
    assert.throws(
      () => s.browserCreate({ ...sample(), id: otherId }, otherToken),
      /different content/,
    );
    assert.throws(
      () => s.browserContext({ receiptId: otherId, token: otherToken }),
      /not authorized/,
    );
    assert.equal(s.capture(input.id).excerpt, input.excerpt);
    assert.equal(s.capture(input.id).note, input.note);
    assert.equal(s.capturePage().total, 1);
  }));
test('permanent deletion requires a current archived capture and never accepts a missing scope', () =>
  fixture((s) => {
    const { id } = s.create(sample()).capture;
    const target = { scope: 'one', id, revision: 1 };
    assert.throws(() => s.deleteArchived(target), /no longer archived/);
    s.flag(id, 'archived', true);
    assert.throws(() => s.deleteArchived({}), z.ZodError);
    assert.throws(() => s.deleteArchived({ scope: 'all' }), z.ZodError);
    s.update({ id, revision: 1, collectionId: null, note: 'New revision' });
    assert.throws(() => s.deleteArchived(target), /changed/);
    s.flag(id, 'archived', false);
    assert.throws(() => s.deleteArchived({ ...target, revision: 2 }), /no longer archived/);
    assert.equal(s.capture(id).note, 'New revision');
  }));
test('deleting a browser capture removes local copies and revokes receipts even across retries', () =>
  fixture((s, file) => {
    const input = tweet();
    const token = randomUUID();
    const { id } = input;
    s.browserCreate(input, token);
    const job = s.enqueue(id, 1, config);
    s.set(deliveryFlag(job.id), true);
    s.jobState(job.id, 'sent');
    s.flag(id, 'archived', true);
    const keep = s.create(sample()).capture;
    const keepJob = s.enqueue(keep.id, 1, config);
    s.flag(keep.id, 'archived', true);
    assert.equal(s.deleteArchived({ scope: 'one', id, revision: 1 }), 1);
    assert.throws(() => s.capture(id), /not found/);
    assert.throws(() => s.browserContext({ receiptId: id, token }), /not authorized/);
    assert.equal(s.db.prepare('SELECT 1 FROM captures_fts WHERE id=?').get(id), undefined);
    assert.equal(s.get(deliveryFlag(job.id), null), null);
    assert.deepEqual(s.portable().exports, [keepJob]);
    assert.deepEqual(
      s.portable().captures.map((c) => c.id),
      [keep.id],
    );
    s.close();
    const reopened = new Store(file);
    try {
      assert.equal(reopened.browserCreate(input, token).editable, false);
      assert.equal(reopened.capturePage().total, 0);
      assert.equal(
        reopened.browserCreate(
          { ...input, id: randomUUID() },
          randomUUID(),
          new Date(Date.now() + 1).toISOString(),
        ).deduplicated,
        false,
      );
    } finally {
      reopened.close();
    }
  }));
test('a duplicate queued before the upgrade cannot revive a deleted post after restart', () =>
  fixture((s, file) => {
    const original = tweet();
    const duplicate = tweet();
    const token = randomUUID();
    const queuedAt = new Date().toISOString();
    s.create(original);
    // Pre-upgrade duplicate delivery returned the original without storing the second ID.
    assert.equal(s.create(duplicate, 'browser').capture.id, original.id);
    s.flag(original.id, 'archived', true);
    s.deleteArchived({ scope: 'all', ...s.archiveSnapshot() });
    s.close();
    const reopened = new Store(file);
    try {
      assert.throws(() => reopened.browserCreate(duplicate, token), /Reload the updated/);
      assert.equal(reopened.browserCreate(duplicate, token, queuedAt).deleted, true);
      assert.equal(reopened.browserCreate(tweet(), randomUUID(), null).deleted, true);
      assert.equal(reopened.capturePage().total, 0);
      const later = new Date(Date.now() + 1).toISOString();
      assert.equal(reopened.browserCreate(duplicate, token, later).deleted, true);
      const fresh = tweet();
      const freshToken = randomUUID();
      assert.equal(reopened.browserCreate(fresh, freshToken, later).editable, true);
      assert.throws(() => reopened.browserCreate(fresh, freshToken, queuedAt), /different content/);
      assert.equal(reopened.browserCreate(fresh, freshToken, later).editable, true);
      assert.equal(reopened.browserCreate(tweet(), token, queuedAt).deleted, true);
      assert.equal(reopened.capturePage().total, 1);
      assert.equal(reopened.capture(fresh.id).excerpt, fresh.excerpt);
    } finally {
      reopened.close();
    }
  }));
for (const scope of ['one', 'all'] as const) {
  test(`archive deletion (${scope}) blocks retries of every deduplicated browser attempt`, () =>
    fixture((s, file) => {
      const post = tweet();
      if (scope === 'one') s.browserCreate(post, randomUUID());
      else s.create(post);
      const duplicate = tweet();
      const token = randomUUID();
      const legacy = tweet();
      const result = s.browserCreate(duplicate, token);
      assert.equal(result.capture.id, post.id);
      assert.equal(result.editable, false);
      assert.deepEqual(s.browserCreate(duplicate, token), result);
      assert.deepEqual(s.browserCreate(legacy), result);
      assert.throws(() => s.browserContext({ receiptId: duplicate.id, token }), /not authorized/);
      s.flag(post.id, 'archived', true);
      s.deleteArchived(
        scope === 'one' ? { scope, id: post.id, revision: 1 } : { scope, ...s.archiveSnapshot() },
      );
      s.close();
      const reopened = new Store(file);
      try {
        assert.equal(reopened.browserCreate(duplicate, token).deleted, true);
        assert.equal(reopened.browserCreate(legacy).deleted, true);
        assert.equal(reopened.capturePage().total, 0);
        assert.equal(
          reopened.browserCreate(tweet(), randomUUID(), new Date(Date.now() + 1).toISOString())
            .deduplicated,
          false,
        );
      } finally {
        reopened.close();
      }
    }));
}
test('empty archive checks membership and revisions, including rows beyond the first page', () =>
  fixture((s) => {
    const active = s.create(sample()).capture;
    for (let i = 0; i < 45; i++) s.flag(s.create(sample()).capture.id, 'archived', true);
    const { id } = s.capturePage({ view: 'archive' }).items[0];
    const before = s.archiveSnapshot();
    s.update({ id, revision: 1, collectionId: null, note: 'Updated from the browser' });
    assert.throws(() => s.deleteArchived({ scope: 'all', ...before }), /archive changed/);
    const updated = s.archiveSnapshot();
    s.flag(id, 'archived', false);
    s.flag(active.id, 'archived', true);
    assert.throws(() => s.deleteArchived({ scope: 'all', ...updated }), /archive changed/);
    assert.equal(s.deleteArchived({ scope: 'all', ...s.archiveSnapshot() }), 45);
    assert.equal(s.metadata().counters.archive, 0);
    assert.equal(s.capturePage({ query: 'browser' }).items[0].id, id);
    assert.equal(s.db.prepare('SELECT count(*) FROM captures_fts').pluck().get(), 1);
  }));
test('unresolved Notion exports on older revisions block the entire archive deletion', () =>
  fixture((s) => {
    const { id } = s.create(sample()).capture;
    const job = s.enqueue(id, 1, config);
    s.update({ id, revision: 1, note: 'Updated', collectionId: null });
    s.flag(id, 'archived', true);
    s.flag(s.create(sample()).capture.id, 'archived', true);
    const target = { scope: 'all', ...s.archiveSnapshot() };
    for (const state of ['queued', 'sending', 'verifying', 'needs_attention'] as const) {
      s.jobState(job.id, state);
      assert.throws(() => s.deleteArchived(target), /Check delivery/);
      assert.equal(s.metadata().counters.archive, 2);
      assert.equal(s.job(job.id).state, state);
    }
    s.jobState(job.id, 'sent');
    assert.equal(s.deleteArchived(target), 2);
    assert.deepEqual(s.portable().exports, []);
  }));
test('source type filters compose with collections, pagination and immutable metadata', () =>
  fixture((s) => {
    const collection = s.addCollection('Research');
    const input = tweet();
    const c = s.create({ ...input, collectionId: collection }).capture;
    s.create(sample());
    s.create({
      ...sample(),
      url: 'https://www.reddit.com/r/programming/comments/abc12/title/',
      source: { ...input.source, kind: 'reddit', postId: 'abc12', community: 'r/programming' },
    });
    const page = s.capturePage({ kind: 'tweet', collectionId: collection, limit: 1 });
    assert.equal(page.total, 1);
    assert.equal(page.items[0].kind, 'tweet');
    assert(!('source' in page.items[0]));
    assert.equal(s.capturePage({ kind: 'web' }).total, 1);
    assert.equal(s.capturePage({ kind: 'reddit' }).total, 1);
    const next = s.update({
      id: c.id,
      revision: 1,
      note: 'Classified after saving',
      collectionId: null,
    });
    assert.deepEqual(next.source, c.source);
    assert.equal(next.url, 'https://x.com/builder/status/123456789');
  }));
test('browser annotations require the matching receipt and revision without exposing source mutation', () =>
  fixture((s) => {
    const input = tweet(),
      token = randomUUID();
    const { capture } = s.browserCreate(input, token);
    const collectionId = s.addCollection('Reading');
    assert.throws(
      () =>
        s.browserAnnotate({
          receiptId: input.id,
          token: randomUUID(),
          revision: 1,
          note: 'No',
          collectionId: null,
        }),
      /not authorized/,
    );
    const result = s.browserAnnotate({
      receiptId: input.id,
      token,
      revision: 1,
      note: 'My thought',
      collectionId,
    });
    assert.equal(result.revision, 2);
    assert.equal(s.capture(capture.id).note, 'My thought');
    assert.equal(s.capture(capture.id).excerpt, input.excerpt);
    assert.throws(
      () =>
        s.browserAnnotate({
          receiptId: input.id,
          token,
          revision: 1,
          note: 'Stale',
          collectionId: null,
        }),
      /changed/,
    );
    assert.throws(() =>
      s.browserAnnotate({
        receiptId: input.id,
        token,
        revision: 2,
        note: 'No',
        collectionId: null,
        excerpt: 'replace source',
      }),
    );
    assert.throws(() => s.browserCreate(input, randomUUID()), /another capture attempt/);
    s.update({
      id: capture.id,
      revision: 2,
      note: 'Edited in the desktop app',
      collectionId: null,
    });
    const context = s.browserContext({ receiptId: input.id, token });
    assert.equal(context.note, 'Edited in the desktop app');
    assert.equal(context.revision, 3);
    assert(!('excerpt' in context));
    assert.throws(
      () => s.browserContext({ receiptId: input.id, token: randomUUID() }),
      /not authorized/,
    );
  }));
test('an old browser outbox can replay its pre-social capture hash after migration', () =>
  fixture((s) => {
    const input = sample();
    const first = s.create(input, 'browser').capture;
    s.db
      .prepare('UPDATE captures SET inputHash=? WHERE id=?')
      .run(digest({ ...input, origin: 'browser' }), input.id);
    assert.equal(s.browserCreate(input).deduplicated, true);
    assert.equal(s.capture(first.id).source, null);
  }));
test('portable exports preserve social provenance and do not export browser edit capabilities', () =>
  fixture((s) => {
    const input = tweet();
    s.browserCreate(input, randomUUID());
    const data = s.portable();
    assert.equal(data.captures[0].source?.author, '@builder');
    assert(!('browser_receipts' in data));
    const dir = mkdtempSync(join(tmpdir(), 'melie-social-restore-'));
    const restored = new Store(join(dir, 'library.sqlite'));
    try {
      restored.restore(data);
      assert.deepEqual(restored.capture(input.id).source, input.source);
      assert.equal(restored.capturePage({ kind: 'tweet' }).total, 1);
      assert.equal(restored.db.prepare('SELECT count(*) FROM browser_receipts').pluck().get(), 0);
    } finally {
      restored.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }));
test('v2 libraries migrate with unchanged source fields, IDs, legacy hashes and snapshots', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'melie-v2-'));
  const file = join(dir, 'library.sqlite');
  const old = new Store(file);
  const input = sample();
  const capture = old.create(input, 'browser').capture;
  const job = old.enqueue(input.id, 1, config);
  old.db.exec(
    'DROP INDEX captures_social_identity; DROP INDEX captures_kind_recent; DROP TABLE browser_receipts; ALTER TABLE captures DROP COLUMN source; ALTER TABLE captures DROP COLUMN sourceKind; ALTER TABLE captures DROP COLUMN socialKey; PRAGMA user_version=2;',
  );
  old.close();
  const db = createDatabaseService(file, join(__dirname, '../dist/db-worker.cjs'));
  try {
    await db.ready;
    assert.deepEqual((await db.captureDetail(input.id)).capture, capture);
    assert.equal((await db.browserCreate(input)).deduplicated, true);
    assert.equal((await db.job(job.id)).snapshot, job.snapshot);
    assert(readdirSync(dir).some((name) => name.includes('.before-v4-')));
  } finally {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('restored deliveries can reconcile but cannot create a second page', () =>
  fixture(async (s) => {
    const capture = s.create(sample()).capture;
    const job = s.enqueue(capture.id, 1, config);
    await deliver(s, job.id, async (path) => {
      if (path.endsWith('/query')) return { results: [] };
      throw new TypeError('Connection lost after sending');
    });
    const data = s.portable();
    await fixture(async (restored) => {
      restored.restore(data);
      const requests: string[] = [];
      await deliver(restored, job.id, async (path) => {
        requests.push(path);
        return { results: [] };
      });
      assert.deepEqual(requests, [`/data_sources/${config.dataSourceId}/query`]);
      assert.equal(restored.job(job.id).state, 'needs_attention');
      assert.equal(restored.nextQueued(), undefined);
      const payload = exportPayload(job.id, capture, '', config);
      const page = { id: randomUUID(), properties: payload.properties };
      await deliver(restored, job.id, async (path) => {
        if (path.endsWith('/query')) return { results: [page] };
        if (path.startsWith('/pages/')) return page;
        if (path.includes('/children')) return { results: payload.children, has_more: false };
        throw new Error('Unexpected request');
      });
      assert.equal(restored.job(job.id).state, 'sent');
    });
  }));

test('restore rejects invalid history without leaving a partial library', () =>
  fixture(async (s) => {
    const capture = s.create(sample()).capture;
    s.enqueue(capture.id, 1, config);
    const data = s.portable();
    await fixture((restored) => {
      assert.throws(() => restored.restore({ ...data, captures: [capture, capture] }), /duplicate/);
      assert.throws(
        () =>
          restored.restore({ ...data, exports: [{ ...data.exports[0], captureId: randomUUID() }] }),
        /snapshot/,
      );
      assert.equal(restored.capturePage().total, 0);
      assert.equal(restored.exportPage().total, 0);
      restored.addCollection('Existing');
      assert.throws(() => restored.restore(data), /empty library/);
    });
  }));

test('incomplete and ambiguous Notion queries never trigger page creation', () =>
  fixture(async (s) => {
    const capture = s.create(sample()).capture;
    const job = s.enqueue(capture.id, 1, config);
    let creates = 0;
    for (const result of [
      { results: [], has_more: true },
      { results: [null] },
      { results: [{ id: randomUUID() }, { id: randomUUID() }] },
    ]) {
      await deliver(s, job.id, async (path) => {
        if (path === '/pages') creates++;
        return result;
      });
      assert.equal(s.job(job.id).state, 'needs_attention');
    }
    assert.equal(creates, 0);
  }));

test('verification follows block pagination and rejects pages moved to a different source', () =>
  fixture(async (s) => {
    const capture = s.create(sample()).capture;
    const job = s.enqueue(capture.id, 1, config);
    const payload = exportPayload(job.id, capture, '', config);
    const page = {
      id: randomUUID(),
      properties: payload.properties,
      parent: { data_source_id: String(randomUUID()) },
    };
    const request = async (path: string) => {
      if (path.endsWith('/query')) return { results: [page] };
      if (path.startsWith('/pages/')) return page;
      if (path.includes('start_cursor=next'))
        return { results: payload.children.slice(1), has_more: false };
      if (path.includes('/children'))
        return { results: payload.children.slice(0, 1), has_more: true, next_cursor: 'next' };
      throw new Error('Unexpected request');
    };
    await deliver(s, job.id, request);
    assert.equal(s.job(job.id).state, 'needs_attention');
    assert.match(s.job(job.id).error ?? '', /destination/);
    page.parent.data_source_id = config.dataSourceId;
    await deliver(s, job.id, request);
    assert.equal(s.job(job.id).state, 'sent');
  }));
