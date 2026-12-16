import { ArrowDownToLine, ArrowUpRight, Check, Monitor, Moon, Sun } from 'lucide-react';
import type { AppState } from '../shared';
import type { Action } from './libraryTypes';
export function SettingsPage({ data, act }: { data: AppState; act: Action }) {
  return (
    <div className="settings-content">
      <section className="panel">
        <h2>Appearance</h2>
        <div className="theme-options">
          {(
            [
              ['system', Monitor, 'System'],
              ['light', Sun, 'Light'],
              ['dark', Moon, 'Dark'],
            ] as const
          ).map(([key, Icon, label]) => (
            <button
              type="button"
              key={key}
              aria-pressed={data.theme === key}
              className="theme-option"
              onClick={() => void act('theme', { theme: key })}
            >
              <span className="theme-preview" data-preview={key} aria-hidden="true">
                Aa
              </span>
              <Icon size={16} />
              {label}
              {data.theme === key && <Check size={15} />}
            </button>
          ))}
        </div>
      </section>
      <section className="panel">
        <h2>Your library</h2>
        <p>Captures live on this Mac. Notion receives only the snapshots you choose to send.</p>
        <div className="setting-row">
          <div>
            <strong>Export a portable copy</strong>
            <small>JSON with IDs and history, plus a readable Markdown file.</small>
          </div>
          <button
            type="button"
            className="secondary"
            onClick={() => void act('library.export', undefined, 'Library exported.')}
          >
            <ArrowDownToLine size={15} />
            Export
          </button>
        </div>
        <div className="setting-row">
          <div>
            <strong>Back up the database</strong>
            <small>A SQLite copy including your encrypted Notion token, if configured.</small>
          </div>
          <button
            type="button"
            className="secondary"
            onClick={() => void act('library.backup', undefined, 'Backup saved.')}
          >
            Back up
          </button>
        </div>
        <div className="setting-row">
          <div>
            <strong>Restore an exported library</strong>
            <small>Empty library only. Up to 1,000 captures, 1,000 collections, and 32 MiB.</small>
          </div>
          <button
            type="button"
            className="secondary"
            onClick={() => void act('library.restore', undefined, 'Library restored.')}
          >
            Restore
          </button>
        </div>
        <button type="button" className="text-button" onClick={() => void act('reveal.data')}>
          Show library in Finder <ArrowUpRight size={13} />
        </button>
      </section>
      <section className="panel subtle">
        <h2>Melie {data.version}</h2>
        <p>macOS · Apple Silicon</p>
        <p>This alpha appears as Clivo in Finder and the menu bar. Press ⌘Q to quit.</p>
        <p className="path-text">{data.dataPath}</p>
      </section>
    </div>
  );
}
