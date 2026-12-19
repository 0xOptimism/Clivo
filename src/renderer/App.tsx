import { useCallback, useState, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  AlertCircle,
  Archive,
  ArrowUpRight,
  CheckCircle2,
  Folder,
  FolderPlus,
  Inbox,
  Library,
  Link2,
  LoaderCircle,
  Plus,
  SquarePen,
  Search,
  Settings,
  Star,
  Upload,
  X,
} from 'lucide-react';
import type { Capture } from '../shared';
import { CaptureModal, DeleteArchiveDialog, Modal } from './CaptureDialog';
import { CaptureList } from './CaptureList';
import { Connections } from './Connections';
import { ExportHistory } from './ExportHistory';
import { Reader } from './Reader';
import { SettingsPage } from './Settings';
import { FirstCapture, ReaderWelcome } from './Welcome';
import { isLibraryView, type View, type SourceKind } from './libraryTypes';
import { useLibrary } from './useLibrary';
import './style.css';
const api = window.melie;
function App() {
  const [view, setView] = useState<View>('all');
  const [collection, setCollection] = useState<string | null>(null);
  const [kind, setKind] = useState<SourceKind>('all');
  const [query, setQuery] = useState('');
  const [trail, setTrail] = useState<string[]>([]);
  const selected = trail.at(-1) ?? null;
  const [modal, showModal] = useState<
    | 'capture'
    | 'note'
    | 'collection'
    | 'send'
    | { kind: 'delete'; capture: Pick<Capture, 'id' | 'revision' | 'title'> | null }
    | null
  >(null);
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(0);
  const busy = pending > 0;
  const [compactReader, setCompactReader] = useState(false);
  const library = useLibrary({ query, view, collection, selected, kind }, setError);
  const { data } = library;
  const setModal = useCallback((next: typeof modal) => {
    setError('');
    showModal(next);
  }, []);
  const canLeave = useCallback(() => {
    return !dirty || window.confirm('Discard unsaved changes to this note?');
  }, [dirty]);
  function navigateReader(next: string[]) {
    if (next.at(-1) !== selected) {
      if (!canLeave()) return;
      setDirty(false);
    }
    setTrail(next);
    setCompactReader(true);
  }
  function followRelated(id: string) {
    // Revisiting a capture closes the loop instead of growing the history forever.
    const earlier = trail.indexOf(id);
    navigateReader(earlier < 0 ? [...trail, id] : trail.slice(0, earlier + 1));
  }
  function readerBack() {
    if (trail.length > 1) navigateReader(trail.slice(0, -1));
    else setCompactReader(false);
  }
  const go = useCallback(
    (next: View, id: string | null = null) => {
      if (!canLeave()) return;
      setView(next);
      setCollection(id);
      setTrail([]);
      setCompactReader(false);
      setDirty(false);
    },
    [canLeave],
  );
  const theme = data?.theme;
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 4000);
    return () => clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if (modal || !(e.metaKey || e.ctrlKey)) return;
      if (e.key === 'f') {
        e.preventDefault();
        document.querySelector<HTMLInputElement>('#search')?.focus();
      }
      if (e.key === ',') {
        e.preventDefault();
        go('settings');
      }
      if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setModal(e.shiftKey ? 'note' : 'capture');
      }
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [go, modal, setModal]);
  async function act<T = unknown>(
    op: string,
    payload?: unknown,
    success?: string,
  ): Promise<T | undefined> {
    setError('');
    setPending((count) => count + 1);
    try {
      const result = await api.call<T>(op, payload);
      if (success && result !== false) setMessage(success);
      return result;
    } catch (e) {
      setError((e as Error).message);
      return undefined;
    } finally {
      setPending((count) => count - 1);
    }
  }
  useEffect(
    () =>
      api.onNavigate((next) => {
        if (!modal && next === 'settings') go('settings');
      }),
    [go, modal],
  );
  if (!data)
    return (
      <div className="splash">
        <Wordmark />
        <p>{error || 'Opening your library…'}</p>
      </div>
    );
  const detail = library.detail?.capture.id === selected ? library.detail : null;
  const active = detail?.capture;
  const title = collection
    ? data.collections.find((c) => c.id === collection)?.name || 'Collection'
    : {
        all: 'All captures',
        inbox: 'Inbox',
        starred: 'Starred',
        archive: 'Archive',
        exports: 'Exports',
        connections: 'Connections',
        settings: 'Settings',
      }[view];
  const libraryView = isLibraryView(view);
  const firstCapture =
    view === 'all' &&
    !collection &&
    !selected &&
    !query &&
    kind === 'all' &&
    !data.counters.all &&
    !data.counters.archive;
  return (
    <div className="app-shell">
      <header className="titlebar">
        <Wordmark theme={theme} />
        <search className="search">
          <Search size={16} />
          <input
            id="search"
            aria-label="Search captures"
            maxLength={500}
            placeholder="Search your captures"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCompactReader(false);
              if (!libraryView) go('all');
            }}
          />
          {query ? (
            <button
              type="button"
              className="icon"
              aria-label="Clear search field"
              onClick={() => {
                setQuery('');
                document.querySelector<HTMLInputElement>('#search')?.focus();
              }}
            >
              <X size={15} />
            </button>
          ) : (
            <kbd>⌘ F</kbd>
          )}
        </search>
        <div className="create-actions">
          <button
            type="button"
            className="secondary new-note"
            aria-label="New note"
            title="New note (⌘⇧N)"
            onClick={() => setModal('note')}
          >
            <SquarePen size={16} /> <span>New note</span>
          </button>
          <button type="button" className="primary new-capture" onClick={() => setModal('capture')}>
            <Plus size={16} />
            New capture
          </button>
        </div>
      </header>
      <div className="workspace">
        <aside className="sidebar">
          <div className="sidebar-top">
            <div className="sidebar-label">LIBRARY</div>
            <Nav
              icon={<Library size={17} />}
              label="All captures"
              selected={view === 'all' && !collection}
              count={data.counters.all}
              onClick={() => go('all')}
            />
            <Nav
              icon={<Inbox size={17} />}
              label="Inbox"
              count={data.counters.inbox}
              selected={view === 'inbox'}
              onClick={() => go('inbox')}
            />
            <Nav
              icon={<Star size={17} />}
              label="Starred"
              count={data.counters.starred}
              selected={view === 'starred'}
              onClick={() => go('starred')}
            />
            <div className="sidebar-label collection-heading">
              COLLECTIONS
              <button
                type="button"
                className="icon"
                aria-label="New collection"
                onClick={() => setModal('collection')}
              >
                <Plus size={14} />
              </button>
            </div>
            {data.collections.length ? (
              data.collections.map((c) => (
                <Nav
                  key={c.id}
                  icon={<Folder size={17} />}
                  label={c.name}
                  count={c.count}
                  selected={collection === c.id}
                  onClick={() => go('all', c.id)}
                />
              ))
            ) : (
              <button
                type="button"
                className="empty-collections"
                onClick={() => setModal('collection')}
              >
                <FolderPlus size={16} />
                Create a collection
              </button>
            )}
          </div>
          <div className="sidebar-bottom">
            <Nav
              icon={<Archive size={17} />}
              label="Archive"
              count={data.counters.archive}
              selected={view === 'archive'}
              onClick={() => go('archive')}
            />
            <Nav
              icon={<Upload size={17} />}
              label="Exports"
              selected={view === 'exports'}
              onClick={() => go('exports')}
            />
            <Nav
              icon={<Link2 size={17} />}
              label="Connections"
              selected={view === 'connections'}
              onClick={() => go('connections')}
            />
            <Nav
              icon={<Settings size={17} />}
              label="Settings"
              selected={view === 'settings'}
              onClick={() => go('settings')}
            />
            <div className="local-status">
              <span className="status-dot" />
              Saved on this Mac
            </div>
          </div>
        </aside>
        {firstCapture ? (
          <main className="reader">
            <FirstCapture onCreate={() => setModal('capture')} onWrite={() => setModal('note')} />
          </main>
        ) : libraryView ? (
          <>
            <CaptureList
              page={library.page}
              collections={data.collections}
              title={title}
              query={query}
              view={view}
              kind={kind}
              selected={selected}
              compactReader={compactReader}
              loading={library.loading}
              setKind={setKind}
              clearSearch={() => setQuery('')}
              onSelect={(id) => navigateReader([id])}
              onCreate={() => setModal('capture')}
              onEmptyArchive={
                data.counters.archive && !query && kind === 'all' && view === 'archive'
                  ? () => setModal({ kind: 'delete', capture: null })
                  : undefined
              }
              archiveBusy={busy || dirty || library.loading}
              loadMore={library.loadPage}
            />
            <main className={'reader ' + (compactReader ? 'reader-visible' : '')}>
              {selected && !active ? (
                <div className="reader-welcome">
                  <LoaderCircle size={24} className={library.detailLoading ? 'spin' : ''} />
                  <p>
                    {library.detailLoading ? 'Loading capture…' : 'Select a capture to try again.'}
                  </p>
                </div>
              ) : detail ? (
                <Reader
                  key={detail.capture.id}
                  detail={detail}
                  data={data}
                  act={act}
                  onSend={() => setModal('send')}
                  onDelete={() => setModal({ kind: 'delete', capture: detail.capture })}
                  hasPrevious={trail.length > 1}
                  onRelated={followRelated}
                  onBack={readerBack}
                  onDirty={setDirty}
                />
              ) : (
                <ReaderWelcome empty={!library.page.total && !library.loading} />
              )}
            </main>
          </>
        ) : (
          <main className="page">
            <div className="page-heading">
              <h1>{title}</h1>
            </div>
            {view === 'connections' && <Connections data={data} act={act} />}
            {view === 'settings' && <SettingsPage data={data} act={act} />}
            {view === 'exports' && (
              <ExportHistory
                page={library.exports}
                loading={library.exportsLoading}
                busy={busy}
                act={act}
                loadMore={library.loadExports}
                onConnect={() => go('connections')}
              />
            )}
          </main>
        )}
      </div>
      {error && !modal && (
        <div className="notice error" role="alert">
          <AlertCircle size={17} />
          <span>{error}</span>
          <button
            type="button"
            className="icon"
            aria-label="Dismiss error"
            onClick={() => setError('')}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {message && (
        <div className="notice" role="status">
          <CheckCircle2 size={17} />
          {message}
        </div>
      )}
      {modal && typeof modal === 'object' && (
        <DeleteArchiveDialog
          capture={modal.capture}
          error={error}
          busy={busy}
          onClose={() => setModal(null)}
          onDelete={async (target) => {
            const count = await act<number>('archive.delete', target);
            if (!count) return;
            setTrail([]);
            setCompactReader(false);
            setModal(null);
            setMessage(count === 1 ? 'Capture deleted.' : `${count} captures deleted.`);
          }}
        />
      )}
      {(modal === 'capture' || modal === 'note') && (
        <CaptureModal
          standalone={modal === 'note'}
          error={error}
          collections={data.collections}
          defaultCollection={collection}
          onClose={() => setModal(null)}
          onSave={async (value) => {
            if (!canLeave()) return;
            const c = await act<Capture>('capture.create', value, 'Saved on your Mac.');
            if (c) {
              setTrail([c.id]);
              setView('all');
              setCollection(null);
              setQuery('');
              setKind('all');
              setDirty(false);
              setModal(null);
              setCompactReader(true);
            }
          }}
        />
      )}
      {modal === 'collection' && (
        <Modal title="New collection" error={error} onClose={() => setModal(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
              if (data.collections.some((c) => c.name === name)) {
                setError('You already have a collection with this name. Choose another name.');
                return;
              }
              const id = await act<string>('collection.create', { name });
              if (id) {
                setModal(null);
                go('all', id);
              }
            }}
          >
            <label>
              Collection name
              <input name="name" placeholder="e.g. Field notes" required maxLength={80} />
            </label>
            <div className="modal-actions">
              <button className="secondary" type="button" onClick={() => setModal(null)}>
                Cancel
              </button>
              <button type="submit" className="primary" disabled={busy}>
                Create collection
              </button>
            </div>
          </form>
        </Modal>
      )}
      {modal === 'send' && active && (
        <Modal
          error={error}
          title="Send this snapshot to Notion?"
          subtitle="The original stays on your Mac. Future edits create a new snapshot."
          onClose={() => setModal(null)}
        >
          <div className="export-preview">
            <span className="eyebrow">{data.config?.label || 'No destination connected'}</span>
            <h3>{active.title}</h3>
            <p>
              {active.domain || 'Note'} · Revision {active.revision}
            </p>
            {active.url && (
              <blockquote>{active.excerpt || 'Link only — no article text.'}</blockquote>
            )}
            {active.note && <p>{active.note}</p>}
          </div>
          <div className="modal-actions">
            <button type="button" className="secondary" onClick={() => setModal(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="primary"
              disabled={!data.config || busy}
              onClick={async () => {
                const result = await act(
                  'export.send',
                  { id: active.id, revision: active.revision },
                  'Snapshot added to the delivery queue.',
                );
                if (result) setModal(null);
              }}
            >
              <Upload size={15} />
              Send to Notion
            </button>
          </div>
          {!data.config && (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setModal(null);
                go('connections');
              }}
            >
              Set up Notion first <ArrowUpRight size={13} />
            </button>
          )}
        </Modal>
      )}
    </div>
  );
}
function Wordmark({ theme = 'system' }: { theme?: string }) {
  return (
    <picture className="title-brand">
      {theme === 'system' && (
        <source media="(prefers-color-scheme: dark)" srcSet="./brand/melie-night.svg" />
      )}
      <img
        src={theme === 'dark' ? './brand/melie-night.svg' : './brand/melie-color.svg'}
        width="99"
        height="25"
        alt="Melie"
        draggable={false}
      />
    </picture>
  );
}
function Nav({
  icon,
  label,
  selected,
  onClick,
  count,
}: {
  icon: ReactNode;
  label: string;
  selected: boolean;
  onClick: () => void;
  count?: number;
}) {
  return (
    <button
      type="button"
      aria-current={selected ? 'page' : undefined}
      className={'nav-item ' + (selected ? 'selected' : '')}
      onClick={onClick}
    >
      {icon}
      <span title={label}>{label}</span>
      {count !== undefined && count > 0 && <small>{count}</small>}
    </button>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
