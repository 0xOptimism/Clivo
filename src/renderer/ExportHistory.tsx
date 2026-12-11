import { AlertCircle, ArrowUpRight, CheckCircle2, LoaderCircle, Upload } from 'lucide-react';
import type { Page, ExportSummary } from '../shared';
import { date, type Action } from './libraryTypes';
export function ExportHistory({
  page,
  loading,
  busy,
  act,
  onConnect,
  loadMore,
}: {
  page: Page<ExportSummary>;
  loading: boolean;
  busy: boolean;
  act: Action;
  onConnect: () => void;
  loadMore: (cursor: string | null) => Promise<void>;
}) {
  return (
    <div className="exports-content">
      {!page.items.length && loading ? (
        <p role="status">Loading exports…</p>
      ) : !page.items.length ? (
        <div className="panel empty-export">
          <Upload size={29} />
          <h2>No exports yet</h2>
          <p>Connect Notion, open a capture and review your first snapshot.</p>
          <button type="button" className="secondary" onClick={() => onConnect()}>
            Connect Notion <ArrowUpRight size={14} />
          </button>
        </div>
      ) : (
        page.items.map((j) => (
          <section className="panel export-row" key={j.id}>
            <span className={'export-icon ' + j.state}>
              {j.state === 'sent' ? (
                <CheckCircle2 size={20} />
              ) : j.state === 'needs_attention' ? (
                <AlertCircle size={20} />
              ) : (
                <LoaderCircle size={20} />
              )}
            </span>
            <div className="export-info">
              <h3>{j.title}</h3>
              <p>
                Revision {j.revision} · {date(j.createdAt)} · {j.state.replaceAll('_', ' ')}
              </p>
              {j.error && <p className="error-inline">{j.error}</p>}
            </div>
            {j.state === 'sent' && j.remoteUrl ? (
              <button
                type="button"
                className="secondary"
                onClick={() => void act('open.url', { url: j.remoteUrl })}
              >
                Open <ArrowUpRight size={13} />
              </button>
            ) : (
              <button
                type="button"
                className="secondary"
                disabled={busy || j.state === 'sending' || j.state === 'verifying'}
                onClick={() => void act('export.check', { id: j.id })}
              >
                Check delivery
              </button>
            )}
          </section>
        ))
      )}
      {page.nextCursor && (
        <button
          type="button"
          className="secondary"
          disabled={loading}
          onClick={() => void loadMore(page.nextCursor)}
        >
          Load more exports
        </button>
      )}
    </div>
  );
}
