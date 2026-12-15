import type { Store } from './store';

export const libraryOperations = [
  'get',
  'set',
  'captureDetail',
  'relatedCaptures',
  'capturePage',
  'exportPage',
  'metadata',
  'create',
  'browserCreate',
  'browserContext',
  'browserAnnotate',
  'update',
  'flag',
  'collections',
  'addCollection',
  'job',
  'enqueue',
  'jobState',
  'nextQueued',
  'backup',
  'exportFile',
  'restoreFile',
  'close',
] as const satisfies readonly (keyof Store)[];
export type LibraryOperation = (typeof libraryOperations)[number];
