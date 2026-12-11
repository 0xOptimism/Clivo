import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store';
import { createDatabaseService } from '../src/db-client';
import { seed } from './fixture';

async function run() {
  const directory = mkdtempSync(join(tmpdir(), 'clivo-performance-'));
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
    assert.equal(
      (await database.captureDetail(page.items[0].id)).capture.excerpt,
      'A source paragraph with useful detail. '.repeat(100),
    );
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
