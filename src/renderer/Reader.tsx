import { useEffect, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Folder,
  Link2,
  Star,
  Trash2,
} from 'lucide-react';
import type { AppState, Capture, CaptureDetail, ExportSummary } from '../shared';
import { RelatedCaptures } from './RelatedCaptures';
import { date, relative, type Action } from './libraryTypes';
const deliveryLabels: Record<ExportSummary['state'], string> = {
  queued: 'Queued',
  sending: 'Sending',
  verifying: 'Checking delivery',
  sent: 'Sent',
  needs_attention: 'Needs attention',
};

export function Reader({
  detail: { capture: c, export: job },
  data,
  act,
  onSend,
  onDelete,
  hasPrevious,
  onRelated,
  onBack,
  onDirty,
}: {
  detail: CaptureDetail;
  data: AppState;
  act: Action;
  onSend: () => void;
  onDelete: () => void;
  hasPrevious: boolean;
  onRelated: (id: string) => void;
  onBack: () => void;
  onDirty: (value: boolean) => void;
}) {
  type Note = Pick<Capture, 'revision' | 'note' | 'collectionId'>;
  const [draft, setDraft] = useState<Note | null>(null);
  const [committed, setCommitted] = useState<Note | null>(null);
  const [saving, setSaving] = useState(false);
  const latest = committed && committed.revision > c.revision ? committed : c;
  const current = draft ?? latest;
  const dirty = draft !== null;
  const conflict = draft !== null && draft.revision !== latest.revision;
  const backLabel = hasPrevious ? 'Back to previous capture' : 'Back to captures';

  function edit(note: string, collectionId: string | null) {
    if (note === latest.note && collectionId === latest.collectionId) {
      setDraft(null);
    } else {
      setDraft({ revision: current.revision, note, collectionId });
    }
  }

  async function save() {
    if (!draft || conflict || saving) return;
    setSaving(true);
    try {
      const result = await act<Capture>('capture.update', { id: c.id, ...draft }, 'Note saved.');
      if (result) {
        setCommitted(result);
        setDraft(null);
      }
    } finally {
      setSaving(false);
    }
  }
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  useEffect(() => {
    const listener = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', listener);
    return () => window.removeEventListener('beforeunload', listener);
  }, [dirty]);
  return (
    <>
      <div className="reader-toolbar">
        <button
          type="button"
          className={hasPrevious ? 'icon' : 'icon reader-back'}
          onClick={onBack}
          aria-label={backLabel}
          title={backLabel}
        >
          <ArrowLeft size={17} />
        </button>
        <span className="eyebrow">
          {c.source?.kind === 'tweet'
            ? 'Tweet'
            : c.source?.kind === 'reddit'
              ? 'Reddit post'
              : c.excerpt
                ? 'Web excerpt'
                : 'Saved link'}
        </span>
        <div className="toolbar-actions">
          <button
            type="button"
            className={'icon ' + (c.starred ? 'star-filled' : '')}
            aria-label={c.starred ? 'Unstar capture' : 'Star capture'}
            title={c.starred ? 'Unstar capture' : 'Star capture'}
            onClick={() =>
              void act('capture.flag', { id: c.id, field: 'starred', value: !c.starred })
            }
          >
            <Star size={17} />
          </button>
          <button
            type="button"
            className="icon"
            aria-label={c.archived ? 'Restore from archive' : 'Archive capture'}
            title={c.archived ? 'Restore from archive' : 'Archive capture'}
            onClick={() =>
              void act(
                'capture.flag',
                { id: c.id, field: 'archived', value: !c.archived },
                c.archived ? 'Restored to library.' : 'Capture archived.',
              )
            }
          >
            {c.archived ? <ArchiveRestore size={17} /> : <Archive size={17} />}
          </button>
          {c.archived && (
            <button
              type="button"
              className="icon destructive"
              aria-label="Delete permanently"
              title={dirty ? 'Save your note before deleting' : 'Delete permanently'}
              disabled={dirty || latest.revision !== c.revision}
              onClick={onDelete}
            >
              <Trash2 size={17} />
            </button>
          )}
        </div>
      </div>
      <div className="reader-content">
        <h1>{c.title}</h1>
        <div className="reader-meta">
          <strong>{c.source?.author || c.domain}</strong>
          {c.source?.community && <span>{c.source.community}</span>}
          {c.source?.publishedAt ? (
            <span>Posted {date(c.source.publishedAt)}</span>
          ) : c.source?.publishedLabel ? (
            <span>{c.source.publishedLabel}</span>
          ) : null}
          <span>·</span>
          <time dateTime={c.createdAt}>{relative(c.createdAt)}</time>
          <button type="button" onClick={() => void act('open.url', { url: c.url })}>
            Open original <ArrowUpRight size={13} />
          </button>
        </div>
        <RelatedCaptures captureId={c.id} onSelect={onRelated} />
        {c.excerpt ? (
          <blockquote className={c.excerpt.length <= 280 ? 'source-quote short' : 'source-quote'}>
            {c.excerpt}
          </blockquote>
        ) : (
          <div className="link-only">
            <Link2 size={19} />
            <p>Link saved without an excerpt.</p>
          </div>
        )}
        <div className="note-header">
          <label htmlFor="reader-note">Your note</label>
          <span role="status" className={conflict ? 'conflict' : dirty ? '' : 'success'}>
            {!dirty && <CheckCircle2 size={13} />}
            {conflict
              ? 'A newer revision was saved elsewhere.'
              : dirty
                ? 'Unsaved changes'
                : 'Saved locally'}
          </span>
        </div>
        <textarea
          id="reader-note"
          className="reader-note"
          rows={4}
          maxLength={5000}
          value={current.note}
          disabled={saving}
          onChange={(e) => edit(e.target.value, current.collectionId)}
          placeholder="What caught your eye?"
        />
        <div className="note-actions">
          <label className="collection-select">
            <Folder size={15} />
            <select
              aria-label="Capture collection"
              value={current.collectionId ?? ''}
              disabled={saving}
              onChange={(e) => edit(current.note, e.target.value || null)}
            >
              <option value="">Inbox</option>
              {data.collections.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          {conflict ? (
            <button type="button" className="secondary" onClick={() => setDraft(null)}>
              Discard draft and reload
            </button>
          ) : (
            dirty && (
              <button
                type="button"
                className="primary"
                disabled={saving}
                onClick={() => void save()}
              >
                {saving ? 'Saving…' : 'Save note'}
              </button>
            )
          )}
        </div>
        <div className="provenance">
          <span className="status-dot" />
          {c.origin === 'browser' ? 'Captured from your browser' : 'Added by you'}
          <span>·</span>
          {c.source
            ? 'Visible post text preserved'
            : c.excerpt
              ? 'Original excerpt preserved'
              : 'Link only'}
        </div>
      </div>
      <footer className="reader-footer">
        <div>
          <span className="notion-symbol">N</span>
          <span>{data.config?.label || 'Notion'}</span>
        </div>
        <span className={'delivery-status ' + (job?.state === 'sent' ? 'success' : '')}>
          {job?.state === 'sent' ? <CheckCircle2 size={13} /> : <span className="tiny-dot" />}
          {job ? deliveryLabels[job.state] : 'Not sent'}
        </span>
        <button
          type="button"
          className="primary"
          disabled={dirty || latest.revision !== c.revision}
          title={dirty ? 'Save your note before exporting' : ''}
          onClick={onSend}
        >
          Send to Notion <ArrowUpRight size={14} />
        </button>
      </footer>
    </>
  );
}
