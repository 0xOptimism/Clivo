import { z } from 'zod';
import type { Store } from './store';
import type { DatabaseService } from './db-client';
import { webUrl, deliveryFlag, type Capture, type NotionConfig } from './shared';

type Requester = (path: string, init?: RequestInit) => Promise<unknown>;
const fragment = z.object({
  plain_text: z.string().optional(),
  text: z.object({ content: z.string() }).optional(),
});
const fragments = z.array(fragment);
const property = z.object({
  id: z.string().optional(),
  title: fragments.optional(),
  rich_text: fragments.optional(),
  url: z.string().nullish(),
  date: z.object({ start: z.string() }).nullish(),
});
const pageReference = z.object({ id: z.string().uuid(), url: webUrl.optional() });
const pageSchema = pageReference.extend({
  archived: z.boolean().optional(),
  in_trash: z.boolean().optional(),
  parent: z.object({ data_source_id: z.string().optional() }).optional(),
  properties: z.record(z.string(), property),
});
const querySchema = z.object({ results: z.array(pageReference), has_more: z.boolean().optional() });
const blockPage = z.object({
  results: z.array(z.looseObject({ type: z.string() })),
  has_more: z.boolean(),
  next_cursor: z.string().nullish(),
});
const blockText = z.object({ rich_text: fragments });
const databaseSchema = z.object({
  data_sources: z.array(z.object({ id: z.string().uuid(), name: z.string().optional() })),
});
const sourceSchema = z.object({
  id: z.string().uuid(),
  title: fragments.optional(),
  name: z.string().optional(),
  properties: z.record(
    z.string(),
    z.object({ id: z.string(), name: z.string(), type: z.string() }),
  ),
});

export class NotionError extends Error {
  constructor(
    public status: number,
    public retryAfter: string | null,
    public resourceId?: string,
  ) {
    super(
      status === 429
        ? `Notion is busy. Wait ${retryAfter || 'a few'} seconds, then check delivery.`
        : status === 401
          ? 'Reconnect Notion: the token is no longer valid.'
          : status === 403 || status === 404
            ? 'Share the destination with your Notion connection and check its permissions.'
            : status >= 500
              ? 'Notion returned an uncertain result. Check delivery before trying again.'
              : 'Notion rejected the request. Check the destination properties.',
    );
  }
}
export function requester(token: string): Requester {
  return async (path, init = {}) => {
    const response = await fetch('https://api.notion.com/v1' + path, {
      ...init,
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${token}`,
        'Notion-Version': '2026-03-11',
        'Content-Type': 'application/json',
        ...init.headers,
      },
    });
    const body: unknown = await response.json();
    if (!response.ok)
      throw new NotionError(
        response.status,
        response.headers.get('Retry-After'),
        z.object({ committed_resource_id: z.string().uuid() }).safeParse(body).data
          ?.committed_resource_id,
      );
    return body;
  };
}
const rich = (text: string) => {
  const result = [];
  let offset = 0;
  while (offset < text.length) {
    let end = Math.min(offset + 2000, text.length);
    if (
      end < text.length &&
      text.charCodeAt(end - 1) >= 0xd800 &&
      text.charCodeAt(end - 1) <= 0xdbff
    )
      end--;
    result.push({ type: 'text', text: { content: text.slice(offset, end) } });
    offset = end;
  }
  return result;
};
const block = (type: string, text: string) => ({
  object: 'block',
  type,
  [type]: { rich_text: rich(text) },
});
const plain = (fragments: z.infer<typeof fragment>[]) =>
  fragments.map((x) => x.plain_text ?? x.text?.content ?? '').join('');
export function exportPayload(id: string, c: Capture, collection: string, config: NotionConfig) {
  const p: Record<string, z.infer<typeof property>> = {
    [config.mapping.title]: { title: rich(c.title) },
    [config.mapping.exportId]: { rich_text: rich(id) },
  };
  if (config.mapping.url && c.url) p[config.mapping.url] = { url: c.url };
  if (config.mapping.date) p[config.mapping.date] = { date: { start: c.createdAt } };
  if (config.mapping.collection) p[config.mapping.collection] = { rich_text: rich(collection) };
  const children = [
    block(
      'paragraph',
      `${c.url ? 'Source: ' + c.url + '\n' : ''}Captured: ${c.createdAt}\nOrigin: ${c.origin}\nRevision: ${c.revision}`,
    ),
  ];
  if (c.excerpt) children.push(block('quote', c.excerpt));
  else if (c.url) children.push(block('paragraph', 'Link only — no article text was captured.'));
  if (c.note) {
    if (c.url) children.push(block('heading_2', 'Why I saved this'));
    children.push(block('paragraph', c.note));
  }
  if (collection) children.push(block('paragraph', 'Collection: ' + collection));
  if (c.source)
    children.push(
      block(
        'paragraph',
        `Type: ${c.source.kind === 'tweet' ? 'Tweet' : 'Reddit post'}\nAuthor: ${c.source.author || 'Not available'}${c.source.community ? '\nCommunity: ' + c.source.community : ''}${c.source.publishedAt ? '\nPublished: ' + c.source.publishedAt : c.source.publishedLabel ? '\nDisplayed date: ' + c.source.publishedLabel : ''}\nScope: visible post text`,
      ),
    );
  return {
    parent: { type: 'data_source_id', data_source_id: config.dataSourceId },
    properties: p,
    children,
  };
}
export function notionId(value: string) {
  const raw = value.match(/[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}/i)?.[0];
  if (!raw) throw new Error('Paste a Notion database URL or ID.');
  const hex = raw.replaceAll('-', '');
  return (
    hex.slice(0, 8) +
    '-' +
    hex.slice(8, 12) +
    '-' +
    hex.slice(12, 16) +
    '-' +
    hex.slice(16, 20) +
    '-' +
    hex.slice(20)
  );
}
export async function resolveDestination(request: Requester, input: string) {
  const database = databaseSchema.parse(await request('/databases/' + notionId(input)));
  if (!database.data_sources.length)
    throw new Error('No accessible data source was found in that database.');
  return database.data_sources.map((d) => ({
    id: d.id,
    name: d.name || 'Untitled data source',
  }));
}
export async function inspectSource(request: Requester, dataSourceId: string) {
  const ds = sourceSchema.parse(await request('/data_sources/' + notionId(dataSourceId)));
  return {
    dataSourceId: ds.id,
    label: plain(ds.title || []) || ds.name || 'Notion library',
    properties: Object.values(ds.properties),
  };
}
async function verifyPage(
  request: Requester,
  id: string,
  payload: ReturnType<typeof exportPayload>,
) {
  const page = pageSchema.parse(await request('/pages/' + id));
  if (
    page.id !== id ||
    (page.parent?.data_source_id && page.parent.data_source_id !== payload.parent.data_source_id)
  )
    throw new Error('The Notion page no longer matches the original destination.');
  if (page.archived || page.in_trash) throw new Error('The exported page is archived in Notion.');
  const byId = Object.fromEntries(
    Object.entries(page.properties).map(([name, value]) => [value.id ?? name, value]),
  );
  for (const [key, expected] of Object.entries(payload.properties)) {
    const actual = byId[key];
    if (!actual) throw new Error('The Notion properties no longer match this snapshot.');
    if (expected.title && plain(actual.title || []) !== plain(expected.title))
      throw new Error('The Notion title differs from this snapshot.');
    if (expected.rich_text && plain(actual.rich_text || []) !== plain(expected.rich_text))
      throw new Error('The Notion properties differ from this snapshot.');
    if (expected.url && actual.url !== expected.url)
      throw new Error('The source URL differs in Notion.');
    if (expected.date && Date.parse(actual.date?.start ?? '') !== Date.parse(expected.date.start))
      throw new Error('The capture date differs in Notion.');
  }
  let verified = 0;
  let cursor: string | undefined;
  do {
    const params = new URLSearchParams({ page_size: '100' });
    if (cursor) params.set('start_cursor', cursor);
    const data = blockPage.parse(await request(`/blocks/${id}/children?${params}`));
    for (const remote of data.results) {
      const expected = payload.children[verified++];
      if (
        !expected ||
        remote.type !== expected.type ||
        plain(blockText.parse(remote[remote.type]).rich_text) !==
          plain(blockText.parse(expected[expected.type]).rich_text)
      )
        throw new Error(
          'The page content differs. Check Notion manually. Melie will preserve your edits.',
        );
    }
    if (data.has_more && (!data.next_cursor || !data.results.length || cursor === data.next_cursor))
      throw new Error('Notion returned an incomplete block list. Check delivery again.');
    cursor = data.has_more ? (data.next_cursor ?? undefined) : undefined;
  } while (cursor);
  if (verified !== payload.children.length)
    throw new Error(
      'The page content differs. Check Notion manually. Melie will preserve your edits.',
    );
  return page;
}
export async function deliver(store: Store | DatabaseService, jobId: string, request: Requester) {
  const job = await store.job(jobId);
  if (job.state === 'sent') return;
  const { capture, collection, config } = JSON.parse(job.snapshot) as {
    capture: Capture;
    collection: string;
    config: NotionConfig;
  };
  const payload = exportPayload(job.id, capture, collection, config);
  const flag = deliveryFlag(job.id);
  await store.jobState(job.id, 'verifying');
  try {
    if (job.remoteId) {
      const page = await verifyPage(request, job.remoteId, payload);
      await store.jobState(job.id, 'sent', null, page.id, page.url);
      return;
    }
    const query = querySchema.parse(
      await request('/data_sources/' + config.dataSourceId + '/query', {
        method: 'POST',
        body: JSON.stringify({
          filter: { property: config.mapping.exportId, rich_text: { equals: job.id } },
          page_size: 2,
        }),
      }),
    );
    if (query.has_more || query.results.length > 1)
      throw new Error(
        'Multiple pages have this export ID. Resolve them in Notion before continuing.',
      );
    let remote = query.results[0];
    if (!remote) {
      if (await store.get(flag, false))
        throw new Error(
          'Delivery is still uncertain. Check Notion manually, then use Check delivery again. Melie will not create another page.',
        );
      await store.jobState(job.id, 'sending');
      await store.set(flag, true);
      try {
        remote = pageReference.parse(
          await request('/pages', { method: 'POST', body: JSON.stringify(payload) }),
        );
      } catch (error) {
        if (error instanceof NotionError && [400, 401, 403, 404, 409, 429].includes(error.status))
          await store.set(flag, false);
        if (error instanceof NotionError && error.resourceId)
          await store.jobState(job.id, 'verifying', null, error.resourceId);
        throw error;
      }
      await store.jobState(job.id, 'verifying', null, remote.id, remote.url);
    }
    const verified = await verifyPage(request, remote.id, payload);
    await store.jobState(job.id, 'sent', null, verified.id, verified.url ?? remote.url);
  } catch (error) {
    await store.jobState(
      job.id,
      'needs_attention',
      error instanceof z.ZodError
        ? 'Notion returned an unexpected response. Check delivery again.'
        : error instanceof Error && error.name !== 'TimeoutError' && error.name !== 'TypeError'
          ? error.message
          : 'Network interrupted. Check delivery before trying again.',
    );
  }
}
