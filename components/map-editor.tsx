'use client';

import { useMapEditor } from '@/hooks/use-map-editor';
import type { Starter } from '@/lib/starter';
import { BrushPanel } from './brush-panel';
import { EditorProvider } from './editor-context';
import { ExportPanel } from './export-panel';
import { GardenPanel } from './garden-panel';
import { HeightDialog } from './height-dialog';
import { LayoutPanel } from './layout-panel';
import { MapCheckPanel } from './map-check-panel';
import { MapView } from './map-view';
import { Toolbar } from './toolbar';
import { WaterPanel } from './water-panel';

/** The whole page. `'use client'` above makes this and everything it imports run in the browser. */
export function MapEditor({ starter }: { starter: Starter }) {
  const editor = useMapEditor(starter);
  const { status, question, mapNumber } = editor;
  return (
    <EditorProvider editor={editor}>
      <Toolbar />
      <main className="workspace">
        <aside className="brush-panel" aria-label="Elevation tools">
          <BrushPanel />
          <WaterPanel />
        </aside>
        {/* A new key makes React build a new map view, so another map starts unzoomed with no cursor. */}
        <MapView key={mapNumber} />
        <aside className="layout-panel" aria-label="Scrapworks layout">
          <LayoutPanel />
          <MapCheckPanel />
          <GardenPanel />
          <ExportPanel />
        </aside>
      </main>
      <footer className="status">
        <span id="status" role="status" className={status.error ? 'error' : undefined}>{status.text}</span>
      </footer>
      {question && <HeightDialog question={question} />}
    </EditorProvider>
  );
}
