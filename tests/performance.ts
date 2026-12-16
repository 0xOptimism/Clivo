import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store';
import { createDatabaseService } from '../src/db-client';
import { seed } from './fixture';

async function run() {
  const directory = mkdtempSync(join(tmpdir(), 'melie-performance-'));
  const file = join(directory, 'library.sqlite');
  const fixture = seed(file);
  const store = new Store(file);
  const current: number[] = [];
  let currentBytes = 0;
  try {
    for (let i = 0; i < 20; i++) {
      const start = performance.now();
      const page = store.capturePage({ query: 'source', limit: 40 });
      currentBytes = Buffer.byteLength(JSON.stringify(page));
      current.push(performance.now() - start);
      assert.equal(page.items.length, 40);
      assert.equal(page.total, 10000);
      assert(page.nextCursor);
      assert(!JSON.stringify(page).includes('explaining why this matters'));
    }
  } finally {
    store.close();
  }
  const database = createDatabaseService(file, join(__dirname, '../dist/db-worker.cjs'));
  await database.ready;
  try {
    const rpc: number[] = [];
    for (let i = 0; i < 20; i++) {
      const start = performance.now();
      await database.capturePage({ query: 'source', limit: 40 });
      rpc.push(performance.now() - start);
    }
    const page = await database.capturePage({ limit: 40 });
    const detail = await database.captureDetail(page.items[0].id);
    assert.equal(detail.capture.excerpt, 'A source paragraph with useful detail. '.repeat(100));
    assert.deepEqual(await database.relatedCaptures(detail.capture.id), []);
    let ticks = 0,
      last = performance.now(),
      maxGap = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      maxGap = Math.max(maxGap, now - last);
      last = now;
      ticks++;
    }, 5);
    const started = performance.now();
    try {
      await database.exportFile(join(directory, 'portable.json'));
    } finally {
      clearInterval(timer);
    }
    const duration = performance.now() - started;
    // Five groups of four share a phrase. All 10,000 captures share the same excerpt.
    const samples = page.items.slice(0, 20);
    for (const [index, item] of samples.entries()) {
      await database.update({
        id: item.id,
        revision: item.revision,
        collectionId: null,
        note: `Field observations at station${Math.floor(index / 4)}`,
      });
    }
    const relatedTimes: number[] = [];
    for (const [index, item] of samples.entries()) {
      const start = performance.now();
      const related = await database.relatedCaptures(item.id);
      relatedTimes.push(performance.now() - start);
      const group = index - (index % 4);
      const expected = samples
        .slice(group, group + 4)
        .map((c) => c.id)
        .filter((id) => id !== item.id);
      assert.deepEqual(related.map((match) => match.id).sort(), expected.sort());
    }
    assert(
      ticks > 5,
      'The caller must keep processing events while the worker exports the library.',
    );
    assert(currentBytes < 64 * 1024);
    const stats = (values: number[]) => {
      const sorted = [...values].sort((a, b) => a - b);
      return {
        medianMs: sorted[Math.floor(sorted.length / 2)],
        p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
      };
    };
    const report = {
      testedAt: new Date().toISOString(),
      fixture,
      runs: 20,
      relatedCaptures: { matchesPerCapture: 3, workerRoundTrip: stats(relatedTimes) },
      paginated: {
        loadedCaptures: 40,
        loadedExportSnapshots: 0,
        serializedBytes: currentBytes,
        ...stats(current),
        workerRoundTrip: stats(rpc),
      },
      workerExport: {
        durationMs: duration,
        portableJsonBytes: statSync(join(directory, 'portable.json')).size,
        callerHeartbeatTicks: ticks,
        callerMaxHeartbeatGapMs: maxGap,
      },
      scope:
        'Query + serialization on synthetic local data; worker round trips measured separately. Not an end-to-end app speedup.',
    };
    mkdirSync('screenshots', { recursive: true });
    writeFileSync('screenshots/performance-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await database.close();
    rmSync(directory, { recursive: true, force: true });
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
