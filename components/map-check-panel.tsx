import { useEditor } from './editor-context';

const icons = { pass: '✓', fail: '!', waiting: '–' } as const;
const states = { pass: 'Passes', fail: 'Needs work', waiting: 'Waiting' } as const;

export function MapCheckPanel() {
  const { planning: { plan, marked, setMarkedId }, rendererRef } = useEditor();
  return (
    <section id="map-check" aria-labelledby="check-heading">
      <h2 id="check-heading">Map check</h2>
      <p className="hint">Updates as you edit. Pick a rule to see it on the map.</p>
      <ul id="check-rows">
        {plan?.checks.map(check => (
          <li key={check.id}>
            <button type="button" className={`check-row ${check.state}`} data-check={check.id} aria-pressed={check === marked}
              disabled={!check.places.length} onClick={() => {
                setMarkedId(check === marked ? '' : check.id);
                if (check !== marked) rendererRef.current?.show(check.places);
              }}>
              <span className="check-icon" aria-hidden="true">{icons[check.state]}</span>
              <span><span className="sr-only">{states[check.state]}. </span><strong>{check.title}</strong> {check.detail}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
