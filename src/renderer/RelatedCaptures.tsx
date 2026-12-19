import { ArrowRight, ChevronDown, Waypoints } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RelatedCapture } from '../shared';
import { relative } from './libraryTypes';

export function RelatedCaptures({
  captureId,
  onSelect,
}: {
  captureId: string;
  onSelect: (id: string) => void;
}) {
  const [matches, setMatches] = useState<RelatedCapture[] | null>([]);
  const [version, setVersion] = useState(0);
  useEffect(
    () =>
      window.melie.onChange(({ domain }) => {
        if (domain === 'library' || domain === 'all') setVersion((v) => v + 1);
      }),
    [],
  );
  useEffect(() => {
    let current = true;
    // Let rapid selections and bursts of incoming captures settle before querying.
    const timer = setTimeout(async () => {
      try {
        const result = await window.melie.call<RelatedCapture[]>('capture.related', {
          id: captureId,
        });
        if (current) setMatches(result);
      } catch {
        if (current) setMatches(null);
      }
    }, 80);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [captureId, version]);
  if (!matches)
    return (
      <button className="text-button" type="button" onClick={() => setVersion((v) => v + 1)}>
        Retry loading related captures
      </button>
    );
  const count = matches.length;
  if (!count) return null;
  return (
    <details className="related">
      <summary>
        <Waypoints size={16} />
        {count} related {count === 1 ? 'capture' : 'captures'}
        <span className="related-preview" aria-hidden="true">
          {matches[0].terms.join(' · ')}
        </span>
        <ChevronDown size={15} />
      </summary>
      {matches.map((match) => (
        <button type="button" key={match.id} onClick={() => onSelect(match.id)}>
          <span className="related-source">
            {match.domain || 'Note'} · {relative(match.createdAt)}
          </span>
          <strong>{match.title}</strong>
          <span>In common · {match.terms.join(' · ')}</span>
          <ArrowRight size={16} />
        </button>
      ))}
    </details>
  );
}
