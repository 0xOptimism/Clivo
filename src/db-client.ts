import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import type { Store } from './store';

import { libraryOperations, type LibraryOperation } from './libraryOperations';
type Method = Exclude<LibraryOperation, 'get' | 'close'>;
type AsyncMethods = {
  [K in Method]: (...args: Parameters<Store[K]>) => Promise<Awaited<ReturnType<Store[K]>>>;
};
export type DatabaseService = AsyncMethods & {
  get<T>(key: string, fallback: T): Promise<T>;
  ready: Promise<void>;
  close(): Promise<void>;
};

export function createDatabaseService(
  file: string,
  workerFile = join(__dirname, 'db-worker.cjs'),
): DatabaseService {
  const worker = new Worker(workerFile, { workerData: { file } });
  let sequence = 0;
  let dead = false;
  let closing: Promise<void> | undefined;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  let resolveReady: () => void;
  let rejectReady: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  const fail = (error: Error) => {
    dead = true;
    rejectReady(error);
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  worker.on('error', fail);
  worker.on('exit', (code) => {
    if (!closing || code !== 0)
      fail(new Error('The library worker stopped. Restart Melie before continuing.'));
  });
  worker.on('message', (message) => {
    if (message.ready) {
      resolveReady();
      return;
    }
    if (message.startupError) {
      fail(new Error(message.startupError));
      return;
    }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.ok) request.resolve(message.data);
    else request.reject(new Error(message.error));
  });
  async function request(operation: LibraryOperation, args: unknown[]) {
    if (dead || (closing && operation !== 'close'))
      throw new Error('The library is closing. Reopen Melie and try again.');
    await ready;
    if (dead) throw new Error('The library worker is unavailable. Restart Melie.');
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      worker.postMessage({ id, operation, args });
    });
  }
  const client = {
    ready,
    close() {
      if (!closing) closing = dead ? Promise.resolve() : request('close', []).then(() => {});
      return closing;
    },
  };
  // The worker checks the same list before dispatching to the store.
  for (const operation of libraryOperations) {
    if (operation !== 'close')
      Object.assign(client, {
        [operation]: (...args: unknown[]) => request(operation, args),
      });
  }
  return client as DatabaseService;
}
