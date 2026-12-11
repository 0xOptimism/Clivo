import { randomUUID } from 'node:crypto';
import { Store } from '../src/store';

// Synthetic local-only data. This fixture never configures a Notion connection.
export function seed(file: string, count = 10000, exportCount = 1000) {
  const store = new Store(file);
  const excerpt = 'A source paragraph with useful detail. '.repeat(100);
  const note = 'A note explaining why this matters. '.repeat(20);
  store.db.transaction(() => {
    const insert = store.db.prepare(
      'INSERT INTO captures (id,title,url,domain,excerpt,note,collectionId,createdAt,revision,starred,archived,origin,inputHash) VALUES (?,?,?,?,?,?,NULL,?,1,0,0,?,?)',
    );
    const index = store.db.prepare(
      'INSERT INTO captures_fts(rowid,id,title,domain,excerpt,note) VALUES (?,?,?,?,?,?)',
    );
    const job = store.db.prepare(
      "INSERT INTO exports VALUES (?,?,1,?,'sent',?,NULL,NULL,NULL,?,?)",
    );
    for (let i = 0; i < count; i++) {
      const id = randomUUID(),
        title = 'Benchmark source ' + i,
        createdAt = new Date(1700000000000 + i).toISOString();
      const result = insert.run(
        id,
        title,
        'https://example.com/' + i,
        'example.com',
        excerpt,
        note,
        createdAt,
        'manual',
        'fixture',
      );
      index.run(result.lastInsertRowid, id, title, 'example.com', excerpt, note);
      if (i < exportCount)
        job.run(
          randomUUID(),
          id,
          title,
          createdAt,
          'fixture',
          JSON.stringify({ capture: { title, excerpt, note }, config: {} }),
        );
    }
  })();
  store.close();
  return { count, exports: exportCount };
}
