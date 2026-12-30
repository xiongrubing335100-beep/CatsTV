import { useEffect, useRef, useState } from 'react';
import type { LightPosition3D } from './types';
import { slerpLightPosition } from './lightGeometry';

/**
 * 预设切换走球面插值；自由拖动时直接贴目标，避免每帧重启 80ms 动画造成拖影/卡手。
 */
export function useAnimatedLightPosition(
  target: LightPosition3D,
  directManipulation: boolean,
): LightPosition3D {
  const [displayPosition, setDisplayPosition] = useState(target);
  const displayRef = useRef(target);

  useEffect(() => {
    if (directManipulation) {
      displayRef.current = target;
      setDisplayPosition(target);
      return;
    }

    const start = displayRef.current;
    const duration = 420;
    const startedAt = performance.now();
    let frame = 0;

    const animate = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = slerpLightPosition(start, target, eased);
      displayRef.current = next;
      setDisplayPosition(next);
      if (progress < 1) frame = requestAnimationFrame(animate);
    };

    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [target.x, target.y, target.z, directManipulation]);

  return displayPosition;
}
