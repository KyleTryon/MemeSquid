import { ArrowDown, ArrowRight, Copy, Plus } from 'lucide-react';
import { canInsertPanel, type PanelAction, type PanelFrame } from './comicPanels';
import type { ComicLayout } from './types';

interface Props {
  layout: ComicLayout;
  active: string;
  onAdd: (action: PanelAction) => void;
  onSelect?: (id: string) => void;
}

export function ComicPanelControls({ layout, active, onAdd, onSelect }: Props) {
  const ids = layout.rows.flat();
  return (
    <div
      role="group"
      aria-label="Comic panels"
      className="flex shrink-0 flex-wrap items-center justify-center gap-1 border-b border-border bg-background px-2 py-1"
    >
      {onSelect && ids.length > 1 ? (
        <select
          aria-label="Active comic panel"
          value={active}
          onChange={(e) => onSelect(e.target.value)}
          className="min-h-11 max-w-full rounded-md bg-surface px-2 text-xs font-medium"
        >
          {ids.map((id, i) => (
            <option key={id} value={id}>
              Panel {i + 1}
            </option>
          ))}
        </select>
      ) : (
        <span className="px-1 text-xs font-semibold">Comic panel</span>
      )}
      {(
        [
          ['right', 'Right', ArrowRight],
          ['below', 'Below', ArrowDown],
          ['duplicate', 'Duplicate right', Copy],
        ] as const
      ).map(([action, label, Icon]) => {
        const disabled = !canInsertPanel(layout, active, action);
        return (
          <button
            key={action}
            type="button"
            disabled={disabled}
            aria-label={action === 'duplicate' ? 'Duplicate panel right' : `Add panel ${action}`}
            title={disabled ? 'Page dimension limit reached' : label}
            className="flex min-h-11 items-center gap-1 rounded-md border border-border px-2 text-xs font-medium hover:bg-surface disabled:opacity-40"
            onClick={() => onAdd(action)}
          >
            <Icon size={15} />
            {label}
          </button>
        );
      })}
    </div>
  );
}

export function ComicPanelEdges({
  layout,
  frame,
  zoom,
  onAdd,
}: Pick<Props, 'layout' | 'onAdd'> & { frame: PanelFrame; zoom: number }) {
  return (['right', 'below'] as const).map((action) => (
    <button
      key={action}
      type="button"
      aria-label={`Insert comic panel ${action}`}
      title={`Add panel ${action}`}
      disabled={!canInsertPanel(layout, frame.id, action)}
      onClick={() => onAdd(action)}
      className="absolute z-20 hidden h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-background shadow-md disabled:opacity-40 md:pointer-fine:flex"
      style={{
        left: (frame.x + frame.width * (action === 'right' ? 1 : 0.5)) * zoom,
        top: (frame.y + frame.height * (action === 'below' ? 1 : 0.5)) * zoom,
      }}
    >
      <Plus size={18} />
    </button>
  ));
}
