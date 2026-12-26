'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { MapEditorState } from '@/hooks/use-map-editor';

const EditorContext = createContext<MapEditorState | null>(null);

export function EditorProvider({ editor, children }: { editor: MapEditorState; children: ReactNode }) {
  return <EditorContext value={editor}>{children}</EditorContext>;
}

/** The shared editor state, for any component inside `MapEditor`. */
export function useEditor() {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error('useEditor needs a MapEditor around it.');
  return editor;
}
