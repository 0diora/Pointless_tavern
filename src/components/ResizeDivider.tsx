import { createSignal, Show } from 'solid-js';
import { ChevronDown, ChevronUp, GripHorizontal } from 'lucide-solid';

export function ResizeDivider(props: {
  ratio: number;
  containerRef: () => HTMLElement | undefined;
  onChange: (nextRatio: number) => void;
}) {
  const [dragging, setDragging] = createSignal(false);

  const onPointerDown = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const container = props.containerRef();
    if (!container) return;
    e.preventDefault();
    setDragging(true);

    const rect = container.getBoundingClientRect();
    const usable = Math.max(100, rect.height - 9);

    const onMove = (ev: PointerEvent) => {
      const y = ev.clientY - rect.top - 4;
      let next = y / usable;
      if (next < 0.04) next = 0;
      if (next > 0.96) next = 1;
      props.onChange(next);
    };

    const onUp = () => {
      setDragging(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const resetSplit = () => props.onChange(0.44);

  return (
    <div
      class={`split-divider ${dragging() ? 'dragging' : ''}`}
      onPointerDown={onPointerDown}
      onDblClick={resetSplit}
      title="Drag to resize panes · Double-click to reset split"
    >
      <div class="divider-handle">
        <Show when={props.ratio === 0}>
          <button
            class="divider-restore-btn"
            onClick={() => props.onChange(0.44)}
            title="Restore Editor / Subagents pane"
          >
            <ChevronDown size={11} /> Restore Editor
          </button>
        </Show>

        <GripHorizontal size={13} />

        <Show when={props.ratio === 1}>
          <button
            class="divider-restore-btn"
            onClick={() => props.onChange(0.44)}
            title="Restore Roleplay Chat pane"
          >
            <ChevronUp size={11} /> Restore Chat
          </button>
        </Show>

        <Show when={props.ratio > 0 && props.ratio < 1}>
          <button
            class="divider-restore-btn"
            onClick={() => props.onChange(0)}
            title="Collapse Editor pane to zero"
          >
            <ChevronUp size={10} />
          </button>
          <button
            class="divider-restore-btn"
            onClick={() => props.onChange(1)}
            title="Collapse Roleplay pane to zero"
          >
            <ChevronDown size={10} />
          </button>
        </Show>
      </div>
    </div>
  );
}
