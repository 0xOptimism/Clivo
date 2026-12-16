import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Reuse the entire profile so SQLite, its WAL and the installed bridge stay together.
export function libraryPath(appData: string, override?: string) {
  const directory = override ? resolve(override) : join(appData, 'Melie');
  const current = join(directory, 'melie.sqlite');
  if (existsSync(current)) return current;
  const previous = join(override ? directory : join(appData, 'Clivo'), 'clivo.sqlite');
  return existsSync(previous) ? previous : current;
}
