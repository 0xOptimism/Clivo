import { useCallback, useEffect, useRef, useState } from 'react';
import { isLibraryView, type SourceKind, type View } from './libraryTypes';
import type {
  AppState,
  CaptureDetail,
  CaptureSummary,
  ExportSummary,
  Page,
  ChangeEvent,
} from '../shared';

type Context = {
  query: string;
  view: View;
  collection: string | null;
  selected: string | null;
  kind: SourceKind;
};
const scope = (c: Context) => JSON.stringify([c.query, c.view, c.collection, c.kind]);
export function useLibrary(context: Context, onError: (message: string) => void) {
  const [data, setData] = useState<AppState | null>(null);
  const [page, setPage] = useState<Page<CaptureSummary>>({ items: [], nextCursor: null, total: 0 });
  const [detail, setDetail] = useState<CaptureDetail | null>(null);
  const [exports, setExports] = useState<Page<ExportSummary>>({
    items: [],
    nextCursor: null,
    total: 0,
  });
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [exportsLoading, setExportsLoading] = useState(false);
  const latest = useRef(context);
  latest.current = context;
  const errors = useRef(onError);
  errors.current = onError;
  const sequence = useRef({ metadata: 0, list: 0, detail: 0, exports: 0 });
  const loadMetadata = useCallback(async () => {
    const id = ++sequence.current.metadata;
    try {
      const result = await window.melie.call<AppState>('app.info');
      if (id === sequence.current.metadata) setData(result);
    } catch (e) {
      if (id === sequence.current.metadata) errors.current((e as Error).message);
    }
  }, []);
  const loadPage = useCallback(
    async (cursor: string | null = null, key = scope(latest.current)) => {
      const c = latest.current;
      if (!isLibraryView(c.view)) return;
      if (scope(c) !== key) return;
      const id = ++sequence.current.list;
      setLoading(true);
      try {
        const result = await window.melie.call<Page<CaptureSummary>>('capture.list', {
          query: c.query,
          view: c.view,
          collectionId: c.collection,
          kind: c.kind,
          cursor,
          limit: 40,
        });
        if (id !== sequence.current.list || scope(latest.current) !== key) return;
        setPage((previous) =>
          cursor ? { ...result, items: [...previous.items, ...result.items] } : result,
        );
      } catch (e) {
        if (id === sequence.current.list) errors.current((e as Error).message);
      } finally {
        if (id === sequence.current.list) setLoading(false);
      }
    },
    [],
  );
  const loadDetail = useCallback(async (selected = latest.current.selected) => {
    const id = ++sequence.current.detail;
    if (!selected) {
      setDetail(null);
      setDetailLoading(false);
      return;
    }
    setDetailLoading(true);
    try {
      const result = await window.melie.call<CaptureDetail>('capture.get', { id: selected });
      if (id === sequence.current.detail && latest.current.selected === selected) setDetail(result);
    } catch (e) {
      if (id === sequence.current.detail) errors.current((e as Error).message);
    } finally {
      if (id === sequence.current.detail) setDetailLoading(false);
    }
  }, []);
  const loadExports = useCallback(async (cursor: string | null = null) => {
    if (latest.current.view !== 'exports') return;
    const id = ++sequence.current.exports;
    setExportsLoading(true);
    try {
      const result = await window.melie.call<Page<ExportSummary>>('export.list', {
        cursor,
        limit: 40,
      });
      if (id === sequence.current.exports && latest.current.view === 'exports')
        setExports((previous) =>
          cursor ? { ...result, items: [...previous.items, ...result.items] } : result,
        );
    } catch (e) {
      if (id === sequence.current.exports) errors.current((e as Error).message);
    } finally {
      if (id === sequence.current.exports) setExportsLoading(false);
    }
  }, []);
  useEffect(() => {
    void loadMetadata();
  }, [loadMetadata]);
  useEffect(() => {
    // Browser registrations can change outside Melie while the library is open.
    if (context.view === 'connections') void loadMetadata();
  }, [context.view, loadMetadata]);
  const searchScope = scope(context);
  useEffect(() => {
    sequence.current.list++;
    if (!isLibraryView(context.view)) return;
    setLoading(true);
    const timer = setTimeout(() => void loadPage(null, searchScope), 140);
    return () => clearTimeout(timer);
  }, [searchScope, context.view, loadPage]);
  useEffect(() => {
    void loadDetail(context.selected);
  }, [context.selected, loadDetail]);
  useEffect(() => {
    sequence.current.exports++;
    if (context.view === 'exports') void loadExports();
  }, [context.view, loadExports]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const domains = new Set<string>();
    let refreshDetail = false;
    const unsubscribe = window.melie.onChange((event: ChangeEvent) => {
      domains.add(event.domain);
      if (!event.captureId || event.captureId === latest.current.selected) refreshDetail = true;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (domains.has('library') || domains.has('settings') || domains.has('all'))
          void loadMetadata();
        if (domains.has('library') || domains.has('exports') || domains.has('all')) {
          void loadPage();
          if (latest.current.view === 'exports') void loadExports();
          if (refreshDetail) void loadDetail();
        }
        domains.clear();
        refreshDetail = false;
      }, 40);
    });
    return () => {
      unsubscribe();
      clearTimeout(timer);
      for (const key of Object.keys(sequence.current) as (keyof typeof sequence.current)[])
        sequence.current[key]++;
    };
  }, [loadMetadata, loadPage, loadDetail, loadExports]);
  return {
    data,
    page,
    detail,
    exports,
    loading,
    detailLoading,
    exportsLoading,
    loadPage,
    loadExports,
  };
}
