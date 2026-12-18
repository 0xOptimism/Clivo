import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, LoaderCircle, Plus, X } from 'lucide-react';
import type { AppState, ArchiveDeletion, ArchiveSnapshot, Capture, CaptureInput } from '../shared';
export function Modal({
  title,
  subtitle,
  error,
  children,
  busy = false,
  onClose,
}: {
  title: string;
  subtitle?: string;
  error?: string;
  children: ReactNode;
  busy?: boolean;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const el = document.activeElement;
    ref.current?.showModal();
    ref.current?.querySelector<HTMLInputElement>('input')?.focus();
    return () => {
      if (el instanceof HTMLElement && el.isConnected) el.focus();
    };
  }, []);
  return (
    <dialog
      aria-labelledby={titleId}
      ref={ref}
      className="modal"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      closedby="any"
    >
      <div className="modal-head">
        <div>
          <h2 id={titleId}>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button
          type="button"
          className="icon"
          aria-label="Close dialog"
          disabled={busy}
          onClick={onClose}
        >
          <X size={19} />
        </button>
      </div>
      {error && (
        <div className="modal-error" role="alert">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}
      {children}
    </dialog>
  );
}
export function DeleteArchiveDialog({
  capture,
  busy,
  error,
  onClose,
  onDelete,
}: {
  capture: Pick<Capture, 'id' | 'revision' | 'title'> | null;
  busy: boolean;
  error: string;
  onClose: () => void;
  onDelete: (target: ArchiveDeletion) => Promise<void>;
}) {
  const [snapshot, setSnapshot] = useState<ArchiveSnapshot | null>(null);
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    if (capture) return;
    let current = true;
    window.melie.call<ArchiveSnapshot>('archive.snapshot').then(
      (result) => {
        if (current) setSnapshot(result);
      },
      (e: Error) => {
        if (current) setLoadError(e.message);
      },
    );
    return () => {
      current = false;
    };
  }, [capture]);
  const count = capture ? 1 : snapshot?.count;
  const subject = capture
    ? `“${capture.title}”`
    : count === 1
      ? 'the only archived capture'
      : `all ${count} archived captures`;
  return (
    <Modal
      title={capture ? 'Delete this capture?' : 'Empty archive?'}
      subtitle={
        count
          ? `This permanently deletes ${subject}, including notes and local export history. Backups and Notion pages stay unchanged. You can’t undo this.`
          : count === 0
            ? 'The archive is empty.'
            : 'Checking the archive…'
      }
      error={loadError || error}
      busy={busy}
      onClose={onClose}
    >
      <div className="modal-actions">
        <button type="button" className="secondary" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="primary destructive"
          disabled={busy || !count}
          onClick={() => {
            if (capture)
              void onDelete({ scope: 'one', id: capture.id, revision: capture.revision });
            else if (snapshot) void onDelete({ scope: 'all', ...snapshot });
          }}
        >
          {busy ? 'Deleting…' : 'Delete permanently'}
        </button>
      </div>
    </Modal>
  );
}

export function CaptureModal({
  collections,
  defaultCollection,
  error,
  onClose,
  onSave,
}: {
  collections: AppState['collections'];
  defaultCollection: string | null;
  error?: string;
  onClose: () => void;
  onSave: (value: CaptureInput) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const captureId = useRef(crypto.randomUUID());
  return (
    <Modal
      title="New capture"
      subtitle="The passage is saved as entered. You can edit your note later."
      error={error}
      onClose={onClose}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setSaving(true);
          await onSave({
            id: captureId.current,
            title: String(f.get('title') ?? ''),
            url: String(f.get('url') ?? ''),
            excerpt: String(f.get('excerpt') ?? ''),
            note: String(f.get('note') ?? ''),
            collectionId: String(f.get('collection') ?? '') || null,
          });
          setSaving(false);
        }}
      >
        <label>
          Source URL
          <input name="url" type="url" placeholder="https://…" required maxLength={2048} />
        </label>
        <label>
          Title
          <input name="title" required maxLength={500} />
        </label>
        <label>
          Exact passage <span className="optional">optional for a link</span>
          <textarea
            name="excerpt"
            placeholder="Paste the passage from the source"
            rows={5}
            maxLength={20000}
          />
        </label>
        <label>
          Why I saved this
          <textarea name="note" rows={3} maxLength={5000} />
        </label>
        <label>
          Collection
          <select name="collection" defaultValue={defaultCollection || ''}>
            <option value="">Inbox</option>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div className="modal-actions">
          <button className="secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={saving}>
            {saving ? <LoaderCircle className="spin" size={15} /> : <Plus size={15} />}Save capture
          </button>
        </div>
      </form>
    </Modal>
  );
}
