import { EditorContent, useEditor, type ChainedCommands, type Editor } from '@tiptap/react';
import {
  Bold,
  Italic,
  Strikethrough,
  Code,
  List,
  ListOrdered,
  Quote,
  SquareCode,
  Heading1,
  Heading2,
  Heading3,
  Type,
  type LucideIcon,
} from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { editorContent, noteExtensions, readNote, type NoteContent } from '../noteDocument';
import { NOTE_LIMIT } from '../shared';
import './note-editor.css';

type Format = {
  label: string;
  icon: LucideIcon;
  shortcut: string;
  name: string;
  apply: (chain: ChainedCommands) => ChainedCommands;
};

const blocks: Format[] = [
  { label: 'Text', icon: Type, name: 'paragraph', shortcut: '⌘⌥0', apply: (c) => c.setParagraph() },
  ...([1, 2, 3] as const).map(
    (level): Format => ({
      label: 'Heading ' + level,
      icon: [Heading1, Heading2, Heading3][level - 1],
      name: 'h' + level,
      shortcut: '#'.repeat(level),
      apply: (c) => c.setHeading({ level }),
    }),
  ),
];
const blockActions: Format[] = [
  {
    label: 'Bullet list',
    icon: List,
    name: 'bulletList',
    shortcut: '-',
    apply: (c) => c.toggleBulletList(),
  },
  {
    label: 'Numbered list',
    icon: ListOrdered,
    name: 'orderedList',
    shortcut: '1.',
    apply: (c) => c.toggleOrderedList(),
  },
  {
    label: 'Quote',
    icon: Quote,
    name: 'blockquote',
    shortcut: '>',
    apply: (c) => c.toggleBlockquote(),
  },
  {
    label: 'Code block',
    icon: SquareCode,
    name: 'codeBlock',
    shortcut: '```',
    apply: (c) => c.toggleCodeBlock(),
  },
];
const marks: Format[] = [
  { label: 'Bold', icon: Bold, name: 'bold', shortcut: '⌘B', apply: (c) => c.toggleBold() },
  { label: 'Italic', icon: Italic, name: 'italic', shortcut: '⌘I', apply: (c) => c.toggleItalic() },
  {
    label: 'Strikethrough',
    icon: Strikethrough,
    name: 'strike',
    shortcut: '⌘⇧S',
    apply: (c) => c.toggleStrike(),
  },
  { label: 'Inline code', icon: Code, name: 'code', shortcut: '⌘E', apply: (c) => c.toggleCode() },
];

function FormatBar({ editor, disabled }: { editor: Editor; disabled: boolean }) {
  const level = editor.getAttributes('heading').level;
  return (
    <fieldset aria-label="Note formatting" className="format-bar">
      <select
        aria-label="Text style"
        value={level ? 'h' + level : 'paragraph'}
        disabled={disabled}
        onChange={(event) => {
          const selected = blocks.find((b) => b.name === event.target.value);
          selected?.apply(editor.chain().focus()).run();
        }}
      >
        {blocks.map((b) => (
          <option value={b.name} key={b.name}>
            {b.label}
          </option>
        ))}
      </select>
      {[marks, blockActions].map((group) => (
        <div key={group[0].name} className="format-group">
          {group.map(({ name, label, shortcut, icon: Icon, apply }) => (
            <button
              type="button"
              className="icon"
              aria-label={label}
              key={name}
              title={label + '  ' + shortcut}
              aria-pressed={editor.isActive(name)}
              disabled={disabled || !apply(editor.can().chain()).run()}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => apply(editor.chain().focus()).run()}
            >
              <Icon size={16} />
            </button>
          ))}
        </div>
      ))}
    </fieldset>
  );
}

function slashQuery(editor: Editor) {
  const { empty, $from } = editor.state.selection;
  if (
    !editor.isFocused ||
    !empty ||
    $from.parent.type.name !== 'paragraph' ||
    $from.parentOffset !== $from.parent.content.size
  )
    return null;
  return /^\/([a-z0-9 ]*)$/i.exec($from.parent.textContent)?.[1].toLowerCase() ?? null;
}

function BlockMenu({ editor, query, id }: { editor: Editor; query: string; id: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [dismissed, dismiss] = useState(false);
  const items = [...blocks, ...blockActions].filter(
    (b) => b.label.toLowerCase().includes(query) || b.name.toLowerCase().includes(query),
  );
  const open = !dismissed && items.length > 0;
  function choose(format: Format) {
    const { $from } = editor.state.selection;
    format.apply(editor.chain().focus().deleteRange({ from: $from.start(), to: $from.pos })).run();
  }
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu || !open) return;
    const input = editor.view.dom;
    menu.showPopover();
    function place() {
      if (!menu || editor.isDestroyed) return;
      const rect = editor.view.coordsAtPos(editor.state.selection.from);
      const above = window.innerHeight - rect.bottom < menu.offsetHeight + 10;
      menu.style.top =
        (above ? Math.max(8, rect.top - menu.offsetHeight - 6) : rect.bottom + 6) + 'px';
      menu.style.left = Math.min(rect.left, window.innerWidth - menu.offsetWidth - 12) + 'px';
    }
    place();
    input.setAttribute('aria-controls', id);
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    return () => {
      input.removeAttribute('aria-controls');
      input.removeAttribute('aria-activedescendant');
      document.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      menu.hidePopover();
    };
  }, [editor, id, open]);
  useLayoutEffect(() => {
    if (!open) return;
    const input = editor.view.dom;
    input.setAttribute('aria-activedescendant', id + '-' + index);
    ref.current?.children[index]?.scrollIntoView({ block: 'nearest' });
    function key(event: globalThis.KeyboardEvent) {
      if (event.isComposing || !['ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(event.key))
        return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') dismiss(true);
      else if (event.key === 'Enter') choose(items[index]);
      else setIndex((index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
    }
    input.addEventListener('keydown', key, true);
    return () => input.removeEventListener('keydown', key, true);
  });
  if (!open) return null;
  return (
    <div
      id={id}
      className="block-menu"
      role="listbox"
      aria-label="Insert a block"
      popover="manual"
      ref={ref}
    >
      {items.map((item, i) => (
        <button
          key={item.name}
          type="button"
          role="option"
          aria-selected={index === i}
          id={id + '-' + i}
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => choose(item)}
        >
          <item.icon size={16} />
          {item.label}
          <kbd>{item.shortcut}</kbd>
        </button>
      ))}
    </div>
  );
}

export function NoteEditor({
  value,
  label,
  onChange,
  disabled,
  onSave,
}: {
  value: NoteContent;
  label: string;
  onChange: (content: NoteContent) => void;
  disabled: boolean;
  onSave: () => void;
}) {
  const id = useId();
  const restoreFocus = useRef(false);
  const [content] = useState(() => editorContent(value));
  const editor = useEditor({
    extensions: noteExtensions,
    content,
    injectCSS: false,
    shouldRerenderOnTransaction: true,
    editorProps: {
      attributes: { role: 'textbox', 'aria-label': label, 'aria-multiline': 'true' },
      // ProseMirror consumes Escape. Let the containing dialog run its discard
      // guard when the block picker hasn't already handled the key.
      handleKeyDown(view, event) {
        if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return false;
        const dialog = view.dom.closest('dialog');
        if (!dialog) return false;
        dialog.requestClose();
        return true;
      },
    },
    onUpdate: ({ editor }) => onChange(readNote(editor.state.doc)),
  });
  useLayoutEffect(() => {
    if (disabled) restoreFocus.current = editor.view.hasFocus();
    editor.setEditable(!disabled, false);
    if (!disabled && restoreFocus.current && document.activeElement === document.body)
      editor.view.focus();
  }, [disabled, editor]);
  const query = slashQuery(editor);
  function saveShortcut(e: KeyboardEvent) {
    if (e.key.toLowerCase() === 's' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (!disabled && value.note.length <= NOTE_LIMIT) onSave();
    }
  }
  return (
    <div className="note-editor" onKeyDownCapture={saveShortcut}>
      <FormatBar editor={editor} disabled={disabled} />
      <div className="note-body">
        {editor.isEmpty &&
          editor.isActive('paragraph') &&
          !editor.isActive('listItem') &&
          !editor.isActive('blockquote') && (
            <span className="note-placeholder">Start writing or type / for blocks</span>
          )}
        <EditorContent editor={editor} />
      </div>
      {query !== null && <BlockMenu editor={editor} query={query} key={query} id={id} />}
      {value.note.length > NOTE_LIMIT && (
        <p className="note-limit" role="alert">
          Remove {value.note.length - NOTE_LIMIT}{' '}
          {value.note.length === NOTE_LIMIT + 1 ? 'character' : 'characters'} to save this note.
        </p>
      )}
    </div>
  );
}
