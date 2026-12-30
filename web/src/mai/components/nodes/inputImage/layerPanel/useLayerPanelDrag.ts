import { useCallback, useEffect, useRef, useState } from 'react';
import type { HTMLAttributes } from 'react';

/** Presentation-only drag state: never writes the document until a valid drop. */
export function useLayerPanelDrag(open: boolean, reorder: (source: string, target: string) => void) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const reset = useCallback(() => { cancelTimer(); setDragId(null); setOverId(null); }, [cancelTimer]);
  useEffect(() => { if (!open) reset(); return cancelTimer; }, [open, reset, cancelTimer]);
  const rowEvents = (id: string): HTMLAttributes<HTMLDivElement> => ({
    onDragEnd: reset,
    onDragOver: e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (dragId && dragId !== id) setOverId(id); },
    onDragLeave: () => { if (overId === id) setOverId(null); },
    onDrop: e => {
      e.preventDefault();
      const source = dragId || e.dataTransfer.getData('text/plain');
      reset();
      if (source) reorder(source, id);
    },
  });
  const thumbEvents = (id: string): HTMLAttributes<HTMLDivElement> => ({
    onDragStart: e => {
      cancelTimer(); setDragId(id); setOverId(null);
      e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id);
    },
    onPointerDown: e => {
      if (e.button !== 0) return;
      e.stopPropagation(); cancelTimer();
      timer.current = setTimeout(() => { timer.current = null; setDragId(id); }, 420);
    },
    onPointerUp: cancelTimer,
    onPointerLeave: cancelTimer,
    onPointerCancel: reset,
  });
  return { dragId, overId, rowEvents, thumbEvents };
}
