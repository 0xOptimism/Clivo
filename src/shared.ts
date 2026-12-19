import { z } from 'zod';

export const MAX_BYTES = 256 * 1024;
export const HOST_NAME = 'com.clivo.capture';
export const webUrl = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      const u = new URL(value);
      return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password;
    } catch {
      return false;
    }
  }, 'Enter an http or https URL without embedded credentials.');
export const socialSourceSchema = z
  .object({
    kind: z.enum(['tweet', 'reddit']),
    postId: z.string().min(1).max(32),
    author: z.string().trim().max(200).default(''),
    publishedAt: z.string().datetime().nullable().default(null),
    community: z.string().max(100).nullable().default(null),
    contentScope: z.literal('visible').default('visible'),
    publishedLabel: z.string().max(120).optional(),
  })
  .strict();
export type SocialSource = z.infer<typeof socialSourceSchema>;
export function socialIdentity(url: string, source: SocialSource) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.username || u.password)
    throw new Error('Use the original HTTPS post link.');
  if (source.kind === 'tweet') {
    const match = u.pathname.match(
      /^\/([A-Za-z0-9_]{1,30})\/status\/(\d+)(?:\/(?:photo|video)\/\d+)?\/?$/,
    );
    if (
      !['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(u.hostname) ||
      !match ||
      match[2] !== source.postId
    )
      throw new Error('The tweet identity does not match its source link.');
    return {
      key: 'tweet:' + source.postId,
      url: `https://x.com/${match[1]}/status/${source.postId}`,
    };
  }
  const match = u.pathname.match(
    /^\/(?:r\/([A-Za-z0-9_]+)\/)?comments\/([a-z0-9]+)(?:\/[^/]+)?\/?$/i,
  );
  if (
    !['reddit.com', 'www.reddit.com', 'old.reddit.com', 'new.reddit.com'].includes(u.hostname) ||
    !match ||
    match[2].toLowerCase() !== source.postId.toLowerCase()
  )
    throw new Error('The Reddit post identity does not match its source link.');
  return {
    key: 'reddit:' + source.postId.toLowerCase(),
    url: `https://www.reddit.com/${match[1] ? 'r/' + match[1] + '/' : ''}comments/${match[2].toLowerCase()}/`,
  };
}
export const NOTE_LIMIT = 5000;
const noteDocument = z.string().max(160_000).nullable();
export const captureSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string().trim().min(1).max(500),
    url: webUrl,
    excerpt: z.string().max(20000).default(''),
    note: z.string().max(NOTE_LIMIT).default(''),
    collectionId: z.string().uuid().nullable().default(null),
    source: socialSourceSchema.nullable().default(null),
  })
  .strict();
// A missing source belongs only to a standalone desktop note. Keep the native
// browser contract strict so neither notes nor editor documents enter via the bridge.
export const desktopCaptureSchema = captureSchema.extend({
  url: webUrl.nullable(),
  noteDoc: noteDocument.default(null),
});
export type DesktopCaptureInput = z.input<typeof desktopCaptureSchema>;
export const updateSchema = z
  .object({
    id: z.string().uuid(),
    revision: z.number().int().positive(),
    title: captureSchema.shape.title.optional(),
    noteDoc: noteDocument.optional(),
    note: z.string().max(NOTE_LIMIT),
    collectionId: z.string().uuid().nullable(),
  })
  .strict();
export type CaptureInput = z.input<typeof captureSchema>;
export type Capture = {
  id: string;
  title: string;
  url: string | null;
  domain: string;
  excerpt: string;
  note: string;
  noteDoc: string | null;
  collectionId: string | null;
  createdAt: string;
  revision: number;
  starred: boolean;
  archived: boolean;
  origin: 'manual' | 'browser';
  source: SocialSource | null;
};
export type Collection = { id: string; name: string; count: number };
export const captureQuerySchema = z
  .object({
    query: z.string().max(500).default(''),
    view: z.enum(['all', 'inbox', 'starred', 'archive']).default('all'),
    collectionId: z.string().uuid().nullable().default(null),
    limit: z.number().int().min(1).max(100).default(40),
    cursor: z.string().max(1500).nullable().default(null),
    kind: z.enum(['all', 'note', 'web', 'tweet', 'reddit']).default('all'),
  })
  .strict();
export type CaptureQuery = z.input<typeof captureQuerySchema>;
export type CaptureSummary = Pick<
  Capture,
  'id' | 'title' | 'domain' | 'collectionId' | 'createdAt' | 'revision' | 'starred' | 'archived'
> & {
  preview: string;
  exportState: ExportJob['state'] | null;
  kind: 'web' | 'note' | 'tweet' | 'reddit';
};
export type ExportSummary = Omit<ExportJob, 'snapshot' | 'destination'>;
export type RelatedCapture = Pick<Capture, 'id' | 'title' | 'domain' | 'createdAt'> & {
  terms: string[];
};
const archiveSnapshotSchema = z.object({
  count: z.number().int().positive(),
  fingerprint: z.string().length(64),
});
export type ArchiveSnapshot = z.infer<typeof archiveSnapshotSchema>;
export const archiveDeletionSchema = z.discriminatedUnion('scope', [
  z
    .object({
      scope: z.literal('one'),
      id: z.string().uuid(),
      revision: z.number().int().positive(),
    })
    .strict(),
  archiveSnapshotSchema.extend({ scope: z.literal('all') }).strict(),
]);
export type ArchiveDeletion = z.infer<typeof archiveDeletionSchema>;
export type CaptureDetail = { capture: Capture; export: ExportSummary | null };
export type Page<T> = { items: T[]; nextCursor: string | null; total: number };
export type ChangeEvent = {
  domain: 'library' | 'exports' | 'settings' | 'all';
  captureId?: string;
};
export type ExportJob = {
  id: string;
  captureId: string;
  revision: number;
  title: string;
  state: 'queued' | 'sending' | 'verifying' | 'sent' | 'needs_attention';
  createdAt: string;
  error: string | null;
  remoteId: string | null;
  remoteUrl: string | null;
  destination: string;
  snapshot: string;
};
export const notionConfigSchema = z
  .object({
    dataSourceId: z.string().uuid(),
    label: z.string().min(1).max(300),
    mapping: z
      .object({
        title: z.string().min(1),
        exportId: z.string().min(1),
        url: z.string().optional(),
        date: z.string().optional(),
        collection: z.string().optional(),
      })
      .strict(),
  })
  .strict();
export type NotionConfig = z.infer<typeof notionConfigSchema>;
export type Mapping = NotionConfig['mapping'];
export const deliveryFlag = (id: string) => `delivery-started:${id}`;
export type BridgeStatus = 'missing' | 'repair' | 'installed';
export type AppState = {
  collections: Collection[];
  counters: { all: number; inbox: number; starred: number; archive: number };
  config: NotionConfig | null;
  hasToken: boolean;
  notionLocked: boolean;
  dataPath: string;
  bridgeStatus: BridgeStatus;
  theme: string;
  version: string;
};
export type ApiResult<T = unknown> = { ok: true; data: T } | { ok: false; error: string };
export interface MelieAPI {
  call<T = unknown>(operation: string, payload?: unknown): Promise<T>;
  onChange(callback: (event: ChangeEvent) => void): () => void;
  onNavigate(callback: (view: string) => void): () => void;
}
declare global {
  interface Window {
    melie: MelieAPI;
  }
}
