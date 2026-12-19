import { getSchema, type JSONContent } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import type { Capture } from './shared';

export const noteExtensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: false,
    underline: false,
    horizontalRule: false,
    trailingNode: false,
    dropcursor: false,
  }),
];

export type NoteContent = Pick<Capture, 'note' | 'noteDoc'>;

// Never interpret old notes, browser annotations or quoted markup as HTML or Markdown.
export function editorContent({ note, noteDoc }: NoteContent): JSONContent {
  if (noteDoc) return JSON.parse(noteDoc);
  return {
    type: 'doc',
    content: note
      .split('\n')
      .map((text) =>
        text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' },
      ),
  };
}

function noteText(doc: Node) {
  return doc.textBetween(0, doc.content.size, '\n', '\n');
}

export function readNote(doc: Node): NoteContent {
  const plain = doc.content.content.every(
    (block) =>
      block.type.name === 'paragraph' &&
      block.content.content.every((node) => node.isText && !node.marks.length),
  );
  return { note: noteText(doc), noteDoc: plain ? null : JSON.stringify(doc.toJSON()) };
}

const schema = getSchema(noteExtensions);

// Validate imports and IPC in the library worker. Search and plain-text clients
// must see exactly the same words as the formatted document.
export function validateNote(content: NoteContent) {
  if (content.noteDoc === null) return;
  const doc = schema.nodeFromJSON(JSON.parse(content.noteDoc));
  doc.check();
  if (doc.type !== schema.topNodeType || noteText(doc) !== content.note)
    throw new Error('The formatted note does not match its text.');
  doc.descendants((node) => {
    const { level, language, start, type } = node.attrs;
    if (node.type.name === 'heading' && ![1, 2, 3].includes(level))
      throw new Error('Unsupported heading level.');
    if (node.type.name === 'codeBlock' && language != null && typeof language !== 'string')
      throw new Error('Invalid code block language.');
    if (
      node.type.name === 'orderedList' &&
      (!Number.isSafeInteger(start) || (type != null && typeof type !== 'string'))
    )
      throw new Error('Invalid numbered list.');
  });
}
