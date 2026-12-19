import { useMemo } from 'react';
import {
  CheckCircle2,
  FileText,
  Folder,
  Globe,
  Inbox,
  MessageCircle,
  Search,
  Star,
} from 'lucide-react';
import type { AppState, CaptureSummary, Page } from '../shared';
import { relative, type SourceKind, type View } from './libraryTypes';
const sourceLabels = { note: 'Note', tweet: 'Tweet', reddit: 'Reddit' };

interface Props {
  page: Page<CaptureSummary>;
  collections: AppState['collections'];
  title: string;
  query: string;
  view: View;
  kind: SourceKind;
  selected: string | null;
  compactReader: boolean;
  loading: boolean;
  setKind: (kind: SourceKind) => void;
  clearSearch: () => void;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onEmptyArchive?: () => void;
  archiveBusy: boolean;
  loadMore: (cursor: string | null) => Promise<void>;
}
export function CaptureList({
  page,
  collections,
  title,
  query,
  view,
  kind,
  selected,
  compactReader,
  loading,
  setKind,
  clearSearch,
  onSelect,
  onCreate,
  onEmptyArchive,
  archiveBusy,
  loadMore,
}: Props) {
  const noun = kind === 'note' ? 'note' : 'capture';
  const collectionNames = useMemo(
    () => new Map(collections.map(({ id, name }) => [id, name])),
    [collections],
  );
  return (
    <section className={'capture-list ' + (compactReader ? 'reader-open' : '')}>
      <div className="list-heading">
        <h1 title={title}>{title}</h1>
        {onEmptyArchive && (
          <button
            type="button"
            className="text-button destructive"
            disabled={archiveBusy}
            onClick={onEmptyArchive}
          >
            Empty archive
          </button>
        )}
      </div>
      <div className="list-sort">
        <span>{query ? 'Search results' : 'Recently captured'}</span>
        <select
          aria-label="Source type"
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
        >
          <option value="all">All sources</option>
          <option value="note">Notes</option>
          <option value="tweet">Tweets</option>
          <option value="reddit">Reddit</option>
          <option value="web">Web pages</option>
        </select>
      </div>
      <div className="list-scroll">
        {page.items.map((c) => (
          <button
            type="button"
            aria-pressed={selected === c.id}
            className={'capture-row ' + (selected === c.id ? 'active' : '')}
            key={c.id}
            onClick={() => onSelect(c.id)}
          >
            <div className="row-top">
              <span className="row-domain">
                {c.kind === 'note' ? (
                  <FileText size={13} />
                ) : c.kind === 'web' ? (
                  <Globe size={13} />
                ) : (
                  <MessageCircle size={13} />
                )}
                <span>
                  {c.kind === 'web' ? c.domain.replace(/^www\./, '') : sourceLabels[c.kind]}
                </span>
              </span>
              <time dateTime={c.createdAt}>{relative(c.createdAt)}</time>
            </div>
            <h2>{c.title}</h2>
            <p>{c.preview || (c.kind === 'note' ? 'Empty note' : 'Link only')}</p>
            <div className="row-footer">
              <span>
                {c.collectionId ? (
                  <>
                    <Folder size={12} />
                    <span>{collectionNames.get(c.collectionId)}</span>
                  </>
                ) : (
                  <>
                    <Inbox size={12} />
                    Inbox
                  </>
                )}
              </span>
              {c.starred && <Star size={14} className="star-filled" aria-label="Starred" />}
              {c.exportState === 'sent' && (
                <CheckCircle2 size={13} className="success" aria-label="Sent" />
              )}
            </div>
          </button>
        ))}
        {!page.items.length && !loading && (
          <div className="list-empty">
            {query ? <Search size={22} /> : <Inbox size={22} />}
            <h3>
              {query
                ? 'No matching captures'
                : kind !== 'all'
                  ? 'No captures from this source'
                  : view === 'starred'
                    ? 'No starred captures'
                    : view === 'archive'
                      ? 'Archive is empty'
                      : 'No captures yet'}
            </h3>
            {query ? (
              <button type="button" className="text-button" onClick={clearSearch}>
                Clear search
              </button>
            ) : kind !== 'all' ? (
              <button type="button" className="text-button" onClick={() => setKind('all')}>
                Show all sources
              </button>
            ) : view === 'starred' ? (
              <p>Use the star in a capture to find it here.</p>
            ) : view === 'archive' ? (
              <p>Archived captures appear here.</p>
            ) : (
              <button type="button" className="secondary" onClick={onCreate}>
                Add a capture
              </button>
            )}
          </div>
        )}
        {page.nextCursor && (
          <div className="load-more">
            <button
              type="button"
              className="secondary"
              disabled={loading}
              onClick={() => void loadMore(page.nextCursor)}
            >
              Load more captures
            </button>
          </div>
        )}
      </div>
      <div className="list-status" role="status">
        {loading
          ? 'Loading captures…'
          : page.items.length
            ? `${page.items.length} of ${page.total} ${noun}${page.total === 1 ? '' : 's'}`
            : null}
      </div>
    </section>
  );
}
