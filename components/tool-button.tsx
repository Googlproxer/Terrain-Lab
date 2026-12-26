import type { ReactNode } from 'react';
import type { Tool } from '@/lib/tools';
import { useEditor } from './editor-context';

/** Picks what a click or drag on the map does. */
export function ToolButton({ tool, className, children }: { tool: Tool; className?: string; children: ReactNode }) {
  const { tool: current, pickTool, disabled } = useEditor();
  return (
    <button type="button" className={className} data-tool={tool} aria-pressed={tool === current} disabled={disabled}
      onClick={() => pickTool(tool)}>
      {children}
    </button>
  );
}
