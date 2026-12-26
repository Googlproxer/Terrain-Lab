import { useEffect, useEffectEvent, useRef, type ComponentProps } from 'react';

type Props = Omit<ComponentProps<'input'>, 'value' | 'defaultValue' | 'onChange'> & {
  value: string | number;
  /** Returns false to put the last good value back. */
  onCommit: (input: HTMLInputElement) => boolean;
};

/**
 * A field that takes effect when you finish with it: on Enter, on leaving it, or on each step of a
 * number field's arrows. That is the browser's own `change` event. React's `onChange` fires on every
 * key instead, which would add an undo step per letter.
 */
export function CommitField({ value, onCommit, ...props }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const commit = useEffectEvent((input: HTMLInputElement) => { if (!onCommit(input)) input.value = String(value); });
  useEffect(() => { ref.current!.value = String(value); }, [value]);
  useEffect(() => {
    const input = ref.current!;
    const finish = () => commit(input);
    input.addEventListener('change', finish);
    return () => input.removeEventListener('change', finish);
  }, []);
  return <input ref={ref} defaultValue={value} {...props} />;
}
