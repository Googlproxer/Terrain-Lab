import { useEditor } from './editor-context';

export function ExportPanel() {
  const { disabled, exportElevation, exportLayout } = useEditor();
  return (
    <section className="exports">
      <h2>Export</h2>
      <button type="button" className="full" disabled={disabled} onClick={exportElevation}>Elevation changes <span>EXR</span></button>
      <button type="button" className="full" disabled={disabled} onClick={exportLayout}>Scrapworks layout <span>JSON</span></button>
      <p className="hint">Add elevation edits in LibreTerrain. Import the layout with the final terrain bake.</p>
    </section>
  );
}
