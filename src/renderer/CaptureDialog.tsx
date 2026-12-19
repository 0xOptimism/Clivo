import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, LoaderCircle, Plus, X } from 'lucide-react';
import {
  NOTE_LIMIT,
  type AppState,
  type ArchiveDeletion,
  type ArchiveSnapshot,
  type Capture,
  type DesktopCaptureInput,
} from '../shared';
import type { NoteContent } from '../noteDocument';
import { NoteEditor } from './NoteEditor';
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
        e.stopPropagation();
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
  standalone,
  collections,
  defaultCollection,
  error,
  onClose,
  onSave,
}: {
  standalone: boolean;
  collections: AppState['collections'];
  defaultCollection: string | null;
  error?: string;
  onClose: () => void;
  onSave: (value: DesktopCaptureInput) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const captureId = useRef(crypto.randomUUID());
  const form = useRef<HTMLFormElement>(null);
  const [content, setContent] = useState<NoteContent>({ note: '', noteDoc: null });
  const [changed, setChanged] = useState(false);
  const dirty = changed || !!content.note || !!content.noteDoc;
  const [discarding, setDiscarding] = useState(false);
  const invalid = saving || content.note.length > NOTE_LIMIT;
  function close() {
    if (saving) return;
    if (dirty) setDiscarding(true);
    else onClose();
  }
  useEffect(() => {
    if (!dirty) return;
    const prevent = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [dirty]);
  return (
    <Modal
      title={standalone ? 'New note' : 'New capture'}
      subtitle={
        standalone ? undefined : 'The passage is saved as entered. You can edit your note later.'
      }
      error={error}
      busy={saving}
      onClose={close}
    >
      <form
        ref={form}
        className={standalone ? 'new-note-form' : undefined}
        onChange={() => setChanged(true)}
        onSubmit={async (e) => {
          e.preventDefault();
          if (invalid) return;
          const f = new FormData(e.currentTarget);
          setSaving(true);
          await onSave({
            id: captureId.current,
            title: String(f.get('title') ?? '').trim() || (standalone ? 'Untitled note' : ''),
            url: standalone ? null : String(f.get('url') ?? ''),
            excerpt: String(f.get('excerpt') ?? ''),
            ...content,
            collectionId: String(f.get('collection') ?? '') || null,
          });
          setSaving(false);
        }}
      >
        {!standalone && (
          <label>
            Source URL
            <input name="url" type="url" placeholder="https://…" required maxLength={2048} />
          </label>
        )}
        {standalone ? (
          <input
            name="title"
            className="note-title"
            aria-label="Title"
            maxLength={500}
            placeholder="Untitled note"
            disabled={saving}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                form.current?.querySelector<HTMLElement>('.tiptap')?.focus();
              }
            }}
          />
        ) : (
          <label>
            Title
            <input name="title" required maxLength={500} />
          </label>
        )}
        {!standalone && (
          <label>
            Exact passage <span className="optional">optional for a link</span>
            <textarea
              name="excerpt"
              placeholder="Paste the passage from the source"
              rows={5}
              maxLength={20000}
            />
          </label>
        )}
        {!standalone && <div className="note-label">Why I saved this</div>}
        <NoteEditor
          label={standalone ? 'Note body' : 'Why I saved this'}
          value={content}
          disabled={saving}
          onChange={setContent}
          onSave={() => form.current?.requestSubmit()}
        />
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
          <button className="secondary" type="button" disabled={saving} onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={invalid}>
            {saving ? <LoaderCircle className="spin" size={15} /> : <Plus size={15} />}
            {standalone ? 'Save note' : 'Save capture'}
          </button>
        </div>
      </form>
      {discarding && (
        <Modal
          title="Discard this draft?"
          subtitle="Your unsaved changes will be lost."
          onClose={() => setDiscarding(false)}
        >
          <div className="modal-actions">
            <button type="button" className="secondary" onClick={() => setDiscarding(false)}>
              Keep writing
            </button>
            <button type="button" className="primary destructive" onClick={onClose}>
              Discard draft
            </button>
          </div>
        </Modal>
      )}
    </Modal>
  );
}
