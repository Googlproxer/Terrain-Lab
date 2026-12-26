import { useLayoutEffect, useRef, useState } from 'react';
import type { HeightQuestion } from '@/hooks/use-map-editor';

/** Asks which height output to use when a LibreTerrain build has several. */
export function HeightDialog({ question: { heights, answer } }: { question: HeightQuestion }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [choice, setChoice] = useState(0);
  // Only `showModal` makes the rest of the page inert, and it has no HTML attribute.
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} id="height-dialog" onCancel={() => answer()}>
      <form method="dialog" onSubmit={event => { event.preventDefault(); answer(heights[choice]); }}>
        <h2>Choose a heightfield</h2>
        <p>Select the PNG 16 output to use as your base.</p>
        <label className="field" htmlFor="height-choice">Height output
          <select id="height-choice" value={choice} onChange={event => setChoice(Number(event.currentTarget.value))}>
            {heights.map(({ file }, i) => <option key={file} value={i}>{file}</option>)}
          </select>
        </label>
        <div className="paired">
          <button type="button" onClick={() => answer()}>Cancel</button>
          <button>Open heightfield</button>
        </div>
      </form>
    </dialog>
  );
}
