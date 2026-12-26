import type { CSSProperties } from 'react';
import { viewKey, type ViewId } from '@/lib/plan-views';

/** Explains the colours of a planning view. */
export function PlanKey({ view }: { view: ViewId }) {
  const { bands, note } = viewKey(view);
  if (!note) return null;
  return (
    <div className="plan-key" id="plan-key">
      <p id="plan-note">{note}</p>
      <ul id="plan-legend">
        {bands.map(({ label, colour, dotted }) => (
          <li key={label}>
            <span className={dotted ? 'swatch dotted' : 'swatch'} style={{ '--band': colour } as CSSProperties} />{label}
          </li>
        ))}
      </ul>
    </div>
  );
}
