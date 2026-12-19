import { useState } from 'react';
import { ArrowUpRight, Check, CheckCircle2, Link2, LoaderCircle, Monitor } from 'lucide-react';
import type { AppState, Mapping } from '../shared';
import type { Action } from './libraryTypes';

const bridgeLabels = {
  missing: 'Setup needed',
  repair: 'Repair needed',
  installed: 'Bridge installed',
};

export function Connections({ data, act }: { data: AppState; act: Action }) {
  const bridgeInstalled = data.bridgeStatus === 'installed';
  const [token, setToken] = useState('');
  const [database, setDatabase] = useState('');
  const [sources, setSources] = useState<{ id: string; name: string }[]>([]);
  const [source, setSource] = useState('');
  const [inspection, setInspection] = useState<{
    dataSourceId: string;
    label: string;
    properties: { id: string; name: string; type: string }[];
  } | null>(null);
  const [mapping, setMapping] = useState<Mapping>({ title: '', exportId: '' });
  const [testing, setTesting] = useState(false);
  function resetDestination() {
    setSources([]);
    setSource('');
    setInspection(null);
  }
  async function inspect(id: string) {
    setSource(id);
    setInspection(null);
    if (!id) return;
    setTesting(true);
    const result = await act<typeof inspection>('notion.inspect', { token, dataSourceId: id });
    setTesting(false);
    if (result) {
      setInspection(result);
      const find = (type: string, name?: string) =>
        result.properties.find(
          (p) => p.type === type && (!name || p.name.toLowerCase() === name.toLowerCase()),
        )?.id;
      setMapping({
        title: find('title') || '',
        exportId:
          find('rich_text', 'Melie export ID') || find('rich_text', 'Clivo export ID') || '',
        url: find('url', 'Source URL'),
        date: find('date', 'Captured at'),
        collection: find('rich_text', 'Collection'),
      });
    }
  }
  return (
    <div className="connections-content">
      <section className="panel">
        <div className="panel-title">
          <span className="integration-icon">
            <Monitor size={23} />
          </span>
          <div>
            <h2>Brave & Chrome</h2>
            <p>Save a passage without leaving your browser.</p>
          </div>
          <span className={bridgeInstalled ? 'badge connected' : 'badge'}>
            {bridgeLabels[data.bridgeStatus]}
          </span>
        </div>
        <ol className="setup-steps">
          <li>
            <span>1</span>
            <div>
              Open <strong>brave://extensions</strong> or <strong>chrome://extensions</strong> and
              turn on Developer mode.
            </div>
          </li>
          <li>
            <span>2</span>
            <div>
              Choose <strong>Load unpacked</strong> and select the Melie extension folder.
              <button
                type="button"
                className="text-button"
                onClick={() => void act('reveal.extension')}
              >
                Show extension folder <ArrowUpRight size={12} />
              </button>
            </div>
          </li>
          <li>
            <span>3</span>
            <div>Install the local bridge, then pin Melie in your browser toolbar.</div>
          </li>
        </ol>
        <div className="panel-footer">
          <button
            type="button"
            className={bridgeInstalled ? 'secondary' : 'primary'}
            onClick={() =>
              void act(
                'bridge.install',
                undefined,
                'Local browser bridge installed. Open the extension to test it.',
              )
            }
          >
            {data.bridgeStatus === 'missing' ? 'Install local bridge' : 'Repair bridge'}
            <Link2 size={14} />
          </button>
        </div>
      </section>
      <section className="panel">
        <div className="panel-title">
          <span className="integration-icon" aria-hidden="true">
            <span className="notion-symbol">N</span>
          </span>
          <div>
            <h2>Notion</h2>
            <p>Send the captures you choose to a database.</p>
          </div>
          <span className={data.hasToken && !data.notionLocked ? 'badge connected' : 'badge'}>
            {data.notionLocked ? 'Access needed' : data.hasToken ? 'Connected' : 'Not connected'}
          </span>
        </div>
        {data.hasToken ? (
          <div className="connected-details">
            <div className={data.notionLocked ? 'connection-description' : 'connection-success'}>
              {!data.notionLocked && <CheckCircle2 size={20} />}
              <div>
                <strong>{data.config?.label}</strong>
                <p>
                  {data.notionLocked
                    ? 'Melie could not unlock your saved token. Check Keychain access, then quit and reopen Melie. Pending exports will stay queued.'
                    : 'New exports go to this destination.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              className="secondary"
              onClick={() => void act('notion.disconnect', undefined, 'Notion disconnected.')}
            >
              Disconnect Notion
            </button>
          </div>
        ) : (
          <>
            <p className="connection-description">
              Create an internal Notion connection with read and insert access. Share your target
              database with it, then check the properties below.
            </p>
            <div className="schema-hint">
              <span>
                Name <small>title · required</small>
              </span>
              <span>
                Melie export ID <small>text · required</small>
              </span>
              <span>
                Source URL <small>url</small>
              </span>
              <span>
                Captured at <small>date</small>
              </span>
              <span>
                Collection <small>text</small>
              </span>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setTesting(true);
                resetDestination();
                const result = await act<{ id: string; name: string }[]>('notion.sources', {
                  token,
                  database,
                });
                if (result) {
                  setSources(result);
                  if (result.length === 1) await inspect(result[0].id);
                }
                setTesting(false);
              }}
            >
              <label>
                Internal connection token
                <input
                  type="password"
                  autoComplete="off"
                  value={token}
                  disabled={testing}
                  onChange={(e) => {
                    resetDestination();
                    setToken(e.target.value);
                  }}
                  placeholder="Paste your token"
                  required
                />
              </label>
              <label>
                Database URL or ID
                <input
                  value={database}
                  disabled={testing}
                  onChange={(e) => {
                    resetDestination();
                    setDatabase(e.target.value);
                  }}
                  placeholder="https://www.notion.so/…"
                  required
                />
              </label>
              <button type="submit" className="secondary" disabled={testing}>
                {testing ? <LoaderCircle size={14} className="spin" /> : <Link2 size={14} />}Test
                connection
              </button>
            </form>
            {sources.length > 1 && (
              <label>
                Data source
                <select
                  disabled={testing}
                  value={source}
                  onChange={(e) => void inspect(e.target.value)}
                >
                  <option value="">Choose a data source</option>
                  {sources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {inspection && (
              <div className="mapping">
                <h3>Review property mapping</h3>
                {(
                  [
                    ['title', 'Page title', 'title'],
                    ['exportId', 'Melie export ID', 'rich_text'],
                    ['url', 'Source URL', 'url'],
                    ['date', 'Captured at', 'date'],
                    ['collection', 'Collection', 'rich_text'],
                  ] as const
                ).map(([key, label, type]) => (
                  <label key={key}>
                    {label}
                    <select
                      value={mapping[key] || ''}
                      onChange={(e) =>
                        setMapping({ ...mapping, [key]: e.target.value || undefined })
                      }
                    >
                      <option value="">
                        {key === 'title' || key === 'exportId'
                          ? 'Select a required property'
                          : 'Skip this property'}
                      </option>
                      {inspection.properties
                        .filter((p) => p.type === type)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </select>
                  </label>
                ))}
                <button
                  type="button"
                  className="primary"
                  disabled={!mapping.title || !mapping.exportId}
                  onClick={async () => {
                    const saved = await act(
                      'notion.save',
                      {
                        token,
                        config: {
                          dataSourceId: inspection.dataSourceId,
                          label: inspection.label,
                          mapping,
                        },
                      },
                      'Notion connected.',
                    );
                    if (saved) {
                      setToken('');
                      setInspection(null);
                    }
                  }}
                >
                  <Check size={15} />
                  Save connection
                </button>
              </div>
            )}
            <button
              type="button"
              className="text-button"
              onClick={() =>
                void act('open.url', { url: 'https://www.notion.so/profile/integrations' })
              }
            >
              Open Notion connections <ArrowUpRight size={12} />
            </button>
          </>
        )}
      </section>
    </div>
  );
}
