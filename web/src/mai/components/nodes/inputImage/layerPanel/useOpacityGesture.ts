import { useCallback, useEffect, useRef } from 'react';
import type { InputHTMLAttributes } from 'react';
const rangeKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']);

/** One pointer drag or keyboard repeat is one history group; no per-move React state. */
export function useOpacityGesture(id: string, begin?: (id: string) => void, end?: () => void): InputHTMLAttributes<HTMLInputElement> {
  const cleanup = useRef<(() => void) | null>(null);
  const finish = useCallback(() => { const stop = cleanup.current; cleanup.current = null; stop?.(); }, []);
  useEffect(() => finish, [id, begin, end, finish]);
  const start = () => {
    if (cleanup.current || !begin || !end) return;
    begin(id);
    const keyup = (event: KeyboardEvent) => { if (rangeKeys.has(event.key)) finish(); };
    cleanup.current = () => {
      window.removeEventListener('pointerup', finish, true);
      window.removeEventListener('pointercancel', finish, true);
      window.removeEventListener('blur', finish);
      window.removeEventListener('keyup', keyup, true);
      end();
    };
    window.addEventListener('pointerup', finish, true);
    window.addEventListener('pointercancel', finish, true);
    window.addEventListener('blur', finish);
    window.addEventListener('keyup', keyup, true);
  };
  return {
    onPointerDown: event => { if (event.button === 0) start(); },
    onKeyDown: event => { if (rangeKeys.has(event.key)) start(); },
    onBlur: finish,
  };
}
