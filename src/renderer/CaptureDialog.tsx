import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, LoaderCircle, Plus, X } from 'lucide-react';
import type { AppState, CaptureInput } from '../shared';
export function Modal({
  title,
  subtitle,
  error,
  children,
  onClose,
}: {
  title: string;
  subtitle?: string;
  error?: string;
  children: ReactNode;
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
    <dialog aria-labelledby={titleId} ref={ref} className="modal" onCancel={onClose} closedby="any">
      <div className="modal-head">
        <div>
          <h2 id={titleId}>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button type="button" className="icon" aria-label="Close dialog" onClick={onClose}>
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
