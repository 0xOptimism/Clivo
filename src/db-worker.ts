import { parentPort, workerData } from 'node:worker_threads';
import { Store, LIBRARY_VERSION } from './store';
import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';

import { z } from 'zod';
import { libraryOperations, type LibraryOperation } from './libraryOperations';
const allowed = new Set<string>(libraryOperations);
if (!parentPort) throw new Error('The library must run in a worker.');
const port = parentPort;
async function start() {
  try {
    if (existsSync(workerData.file)) {
      const previous = new Database(workerData.file);
      try {
        if ((previous.pragma('user_version', { simple: true }) as number) < LIBRARY_VERSION)
          await previous.backup(
            workerData.file + '.before-v' + LIBRARY_VERSION + '-' + Date.now() + '.sqlite',
          );
      } finally {
        previous.close();
      }
    }
    const store = new Store(workerData.file);
    // Serialize every operation, including file exports, so shutdown drains accepted writes.
    let queue = Promise.resolve();
    port.on('message', (message) => {
      queue = queue.then(async () => {
        try {
          if (!allowed.has(message.operation) || !Array.isArray(message.args))
            throw new Error('Unsupported database operation.');
          const method = store[message.operation as LibraryOperation];
          const data = await Reflect.apply(method, store, message.args);
          port.postMessage({ id: message.id, ok: true, data });
          if (message.operation === 'close') port.close();
        } catch (error) {
          const detail =
            error instanceof z.ZodError && error.issues.map((i) => i.message).join(' ');
          port.postMessage({
            id: message.id,
            ok: false,
            error: detail || (error instanceof Error ? error.message : 'Library operation failed.'),
          });
        }
      });
    });
    port.postMessage({ ready: true });
  } catch (error) {
    port.postMessage({
      startupError: error instanceof Error ? error.message : 'Could not open the library.',
    });
    port.close();
  }
}
void start();
