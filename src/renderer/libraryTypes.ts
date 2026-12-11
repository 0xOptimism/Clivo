import type { CaptureQuery } from '../shared';
export type View = NonNullable<CaptureQuery['view']> | 'exports' | 'connections' | 'settings';
export type SourceKind = NonNullable<CaptureQuery['kind']>;
export type Action = <T = unknown>(
  operation: string,
  payload?: unknown,
  success?: string,
) => Promise<T | undefined>;
export const isLibraryView = (view: View) =>
  view === 'all' || view === 'inbox' || view === 'archive' || view === 'starred';
const shortDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
export const date = (s: string) => shortDate.format(new Date(s));
export const relative = (s: string) =>
  new Date(s).toDateString() === new Date().toDateString() ? 'Today' : date(s);
