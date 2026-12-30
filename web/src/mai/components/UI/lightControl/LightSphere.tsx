import React, { useId, useMemo, useRef, useState } from 'react';
import type { LightingSettings, LightPosition3D, LightViewMode } from './types';
import { getLightPosition, LIGHT_SPHERE_RADIUS } from './utils';
import {
  buildLightOrbitPaths,
  clampToRimLightZone,
  isValidRimLightPosition,
  projectLightPosition,
  resolveRimLightPosition,
  unprojectLightPointer,
} from './lightGeometry';
import { useAnimatedLightPosition } from './useAnimatedLightPosition';
import { useRelightPreviewThumb } from './useRelightPreviewThumb';
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';


interface LightSphereProps {
  settings: LightingSettings;
  viewMode: LightViewMode;
  previewImageUrl?: string;
  onSettingsChange: (patch: Partial<LightingSettings>) => void;
  isDark: boolean;
  glowColor?: string;
}

type DragTarget = 'main' | 'rim';

const starParticles = [
  [54, 72, 1.2], [82, 42, 0.8], [122, 30, 1.3], [171, 45, 0.7], [202, 73, 1.0],
  [220, 118, 0.8], [204, 173, 1.2], [177, 210, 0.7], [130, 224, 1.1], [83, 210, 0.8],
  [43, 178, 0.9], [32, 126, 0.7], [92, 92, 0.55], [165, 105, 0.6], [148, 185, 0.7],
] as const;

function beamPolygon(sourceX: number, sourceY: number, center: number, halfWidth: number) {
  const deltaX = center - sourceX;
  const deltaY = center - sourceY;
  const magnitude = Math.hypot(deltaX, deltaY) || 1;
  const perpendicularX = -deltaY / magnitude * halfWidth;
  const perpendicularY = deltaX / magnitude * halfWidth;
  return [
    `${sourceX.toFixed(2)},${sourceY.toFixed(2)}`,
    `${(center + perpendicularX).toFixed(2)},${(center + perpendicularY).toFixed(2)}`,
    `${(center - perpendicularX).toFixed(2)},${(center - perpendicularY).toFixed(2)}`,
  ].join(' ');
}

export const LightSphere: React.FC<LightSphereProps> = ({
  settings,
  viewMode,
  previewImageUrl,
  onSettingsChange,
  isDark,
  glowColor,
}) => {
    useUiLanguage();
  const lightColor = glowColor || settings.color;
  const rootRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<number | null>(null);
  const dragTargetRef = useRef<DragTarget>('main');
  const dragBackHemisphereRef = useRef(false);
  const pendingMainRef = useRef<LightPosition3D | null>(null);
  const pendingRimRef = useRef<LightPosition3D | null>(null);
  const commitRafRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);
  const [dragTarget, setDragTarget] = useState<DragTarget | null>(null);
  const [dragPosition, setDragPosition] = useState<LightPosition3D | null>(null);
  const [dragRimPosition, setDragRimPosition] = useState<LightPosition3D | null>(null);
  /** 拖动全程锁定前/后外观，避免透视下世界坐标 z 抖动导致黑白点来回切 */
  const [dragFrontStyle, setDragFrontStyle] = useState<boolean | null>(null);
  const gradientId = useId().replace(/:/g, '');
  const previewThumbUrl = useRelightPreviewThumb(previewImageUrl, 96);
  const rimEnabled = settings.rimLight === true;
  const targetPosition = useMemo(() => getLightPosition(settings), [settings]);
  const animatedPosition = useAnimatedLightPosition(
    targetPosition,
    settings.direction === 'custom' || dragTarget === 'main',
  );
  const lightPosition = dragPosition ?? animatedPosition;
  const rimPosition = dragRimPosition ?? resolveRimLightPosition(settings.rimLightPosition, viewMode);
  const projected = useMemo(
    () => projectLightPosition(lightPosition, viewMode),
    [lightPosition, viewMode],
  );
  const rimProjected = useMemo(
    () => projectLightPosition(rimPosition, viewMode),
    [rimPosition, viewMode],
  );
  const rimVisible = rimEnabled && isValidRimLightPosition(rimPosition, viewMode);
  const orbits = useMemo(
    () => buildLightOrbitPaths(lightPosition, viewMode, 128, isDragging ? 40 : 96),
    [lightPosition, viewMode, isDragging],
  );
  const center = 128;
  const lightX = center + projected.x;
  const lightY = center + projected.y;
  const rimX = center + rimProjected.x;
  const rimY = center + rimProjected.y;
  // 仅「明确背光」用白点；拖动中用按下时锁定的半球，杜绝拖动闪白。
  const backLightThreshold = -LIGHT_SPHERE_RADIUS * 0.55;
  const isFrontHemisphere = dragFrontStyle ?? (
    settings.direction === 'back'
      ? false
      : !(settings.direction === 'custom' && lightPosition.z < backLightThreshold)
  );
  const isInFrontOfCamera = projected.depth >= 0;
  const sourceSize = isFrontHemisphere ? 20 : 9;
  const mainBeam = beamPolygon(lightX, lightY, center, 25);
  const rimBeam = beamPolygon(rimX, rimY, center, 17);

  const flushPending = () => {
    const patch: Partial<LightingSettings> = {};
    if (pendingMainRef.current) {
      patch.direction = 'custom';
      patch.customPosition = pendingMainRef.current;
    }
    if (pendingRimRef.current) {
      patch.rimLightPosition = pendingRimRef.current;
      patch.rimLight = true;
    }
    if (Object.keys(patch).length) onSettingsChange(patch);
  };

  const scheduleCommit = () => {
    if (commitRafRef.current) return;
    commitRafRef.current = requestAnimationFrame(() => {
      commitRafRef.current = 0;
      flushPending();
    });
  };

  const updateMainFromPointer = (clientX: number, clientY: number) => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const pointerX = clientX - (rect.left + rect.width / 2);
    const pointerY = clientY - (rect.top + rect.height / 2);
    const position = unprojectLightPointer(
      pointerX,
      pointerY,
      Math.min(rect.width, rect.height) / 2 - 28,
      viewMode,
      dragBackHemisphereRef.current,
    );
    setDragPosition(position);
    pendingMainRef.current = position;
    scheduleCommit();
  };

  const updateRimFromPointer = (clientX: number, clientY: number) => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const pointerX = clientX - (rect.left + rect.width / 2);
    const pointerY = clientY - (rect.top + rect.height / 2);
    // 轮廓光优先落在背半球；光学无效区会钳回侧背可用带
    const raw = unprojectLightPointer(
      pointerX,
      pointerY,
      Math.min(rect.width, rect.height) / 2 - 28,
      viewMode,
      true,
    );
    const position = clampToRimLightZone(raw, viewMode);
    setDragRimPosition(position);
    pendingRimRef.current = position;
    scheduleCommit();
  };

  const endDrag = (pointerId: number) => {
    if (pointerRef.current !== pointerId) return;
    pointerRef.current = null;
    if (commitRafRef.current) {
      cancelAnimationFrame(commitRafRef.current);
      commitRafRef.current = 0;
    }
    flushPending();
    pendingMainRef.current = null;
    pendingRimRef.current = null;
    setIsDragging(false);
    setDragTarget(null);
    setDragPosition(null);
    setDragRimPosition(null);
    setDragFrontStyle(null);
  };

  const beginDrag = (target: DragTarget, event: React.PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    pointerRef.current = event.pointerId;
    dragTargetRef.current = target;
    setDragTarget(target);
    setIsDragging(true);
    rootRef.current?.setPointerCapture(event.pointerId);

    if (target === 'rim') {
      updateRimFromPointer(event.clientX, event.clientY);
      return;
    }

    const startAsBack = event.shiftKey
      || settings.direction === 'back'
      || (
        settings.direction === 'custom'
        && (settings.customPosition?.z ?? 0) < -LIGHT_SPHERE_RADIUS * 0.55
      );
    dragBackHemisphereRef.current = startAsBack;
    setDragFrontStyle(!startAsBack);
    updateMainFromPointer(event.clientX, event.clientY);
  };

  return (
    <div
      ref={rootRef}
      className={`relative h-64 w-64 touch-none select-none ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
      role="application"
      aria-label={tUi("拖拽调整主光源；开启轮廓光时可拖拽轮廓光（仅侧背有效区）")}
      onPointerDown={(event) => beginDrag('main', event)}
      onPointerMove={(event) => {
        if (pointerRef.current !== event.pointerId) return;
        if (dragTargetRef.current === 'rim') updateRimFromPointer(event.clientX, event.clientY);
        else updateMainFromPointer(event.clientX, event.clientY);
      }}
      onPointerUp={(event) => endDrag(event.pointerId)}
      onPointerCancel={(event) => endDrag(event.pointerId)}
    >
      <div
        className="absolute inset-[9px] rounded-full border"
        style={{
          borderColor: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.10)',
          background: isDark
            ? 'radial-gradient(circle at 40% 34%, #515151 0%, #414141 34%, #373737 61%, #2e2e2e 82%, #292929 100%)'
            : 'radial-gradient(circle at 40% 34%, #f5f5f5 0%, #d7d7d7 60%, #bdbdbd 100%)',
          boxShadow: 'inset 14px 10px 30px rgba(255,255,255,0.025), inset -18px -18px 38px rgba(0,0,0,0.24)',
        }}
      />

      <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 256 256" aria-hidden>
        <defs>
          <linearGradient
            id={`${gradientId}-main-beam`}
            gradientUnits="userSpaceOnUse"
            x1={lightX}
            y1={lightY}
            x2={center}
            y2={center}
          >
            <stop offset="0" stopColor="#ffffff" stopOpacity={isFrontHemisphere ? 0.96 : 0.60} />
            <stop offset="0.45" stopColor={lightColor} stopOpacity={isFrontHemisphere ? 0.72 : 0.34} />
            <stop offset="1" stopColor={lightColor} stopOpacity="0.08" />
          </linearGradient>
          <linearGradient
            id={`${gradientId}-rim-beam`}
            gradientUnits="userSpaceOnUse"
            x1={rimX}
            y1={rimY}
            x2={center}
            y2={center}
          >
            <stop offset="0" stopColor="#ffffff" stopOpacity="0.78" />
            <stop offset="1" stopColor={lightColor} stopOpacity="0.04" />
          </linearGradient>
          {!isDragging && (
            <filter id={`${gradientId}-soft-beam`} x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="2.2" />
            </filter>
          )}
        </defs>

        {starParticles.map(([x, y, radius], index) => (
          <circle
            key={`${x}-${y}`}
            cx={x}
            cy={y}
            r={radius}
            fill="rgba(255,255,255,0.25)"
            opacity={0.42 + (index % 3) * 0.13}
          />
        ))}

        <circle cx="128" cy="128" r="94" fill="none" stroke="rgba(255,255,255,0.045)" />
        {orbits.back.map((path, index) => (
          <path
            key={`back-${index}`}
            d={path}
            fill="none"
            stroke="rgba(255,255,255,0.10)"
            strokeWidth="1"
          />
        ))}

        {rimVisible && (
          <polygon
            points={rimBeam}
            fill={`url(#${gradientId}-rim-beam)`}
            filter={isDragging ? undefined : `url(#${gradientId}-soft-beam)`}
            opacity="0.82"
          />
        )}
        <polygon
          points={mainBeam}
          fill={`url(#${gradientId}-main-beam)`}
          filter={isDragging ? undefined : `url(#${gradientId}-soft-beam)`}
          opacity={0.58 + settings.brightness / 240}
        />
      </svg>

      <div
        className="pointer-events-none absolute left-1/2 top-1/2 z-20 overflow-hidden border border-white/20 bg-zinc-700 shadow-xl"
        style={{
          width: 48,
          height: 70,
          borderRadius: 10,
          transform: viewMode === 'perspective'
            ? 'translate(-50%, -50%) perspective(190px) rotateY(-47deg) rotateX(4deg)'
            : 'translate(-50%, -50%)',
          boxShadow: '8px 10px 16px rgba(0,0,0,0.30)',
        }}
      >
        {previewThumbUrl ? (
          <img
            src={previewThumbUrl}
            alt=""
            className="h-full w-full object-cover"
            draggable={false}
            decoding="async"
          />
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-zinc-500 via-zinc-700 to-zinc-900" />
        )}
      </div>

      <svg className="pointer-events-none absolute inset-0 z-[22] h-full w-full overflow-visible" viewBox="0 0 256 256" aria-hidden>
        {orbits.front.map((path, index) => (
          <path
            key={`front-${index}`}
            d={path}
            fill="none"
            stroke="rgba(220,225,226,0.34)"
            strokeWidth="1.35"
          />
        ))}
      </svg>

      {rimVisible && (
        <div
          data-testid="relight-rim-source"
          className={`absolute z-[28] rounded-full ${dragTarget === 'rim' ? 'cursor-grabbing' : 'cursor-grab'}`}
          style={{
            width: 14,
            height: 14,
            left: rimX,
            top: rimY,
            opacity: rimProjected.opacity,
            transform: `translate(-50%, -50%) scale(${rimProjected.scale})`,
            background: 'rgba(255,255,255,0.95)',
            boxShadow: `0 0 0 1px rgba(0,0,0,0.35), 0 0 10px ${lightColor}66`,
          }}
          onPointerDown={(event) => beginDrag('rim', event)}
        >
          <span className="pointer-events-none absolute inset-[-5px] rounded-full border border-white/15" />
        </div>
      )}

      <div
        data-testid="relight-main-source"
        className="pointer-events-none absolute rounded-full shadow-lg"
        style={{
          zIndex: isInFrontOfCamera ? 30 : 9,
          width: sourceSize,
          height: sourceSize,
          left: lightX,
          top: lightY,
          opacity: projected.opacity,
          transform: `translate(-50%, -50%) scale(${projected.scale})`,
          background: isFrontHemisphere ? '#050505' : 'rgba(241,244,244,0.92)',
          border: isFrontHemisphere ? '2px solid rgba(235,235,235,0.75)' : '1px solid rgba(0,0,0,0.25)',
          boxShadow: isFrontHemisphere
            ? `0 0 0 1px rgba(0,0,0,0.45), 0 0 ${8 + settings.brightness / 5}px ${lightColor}55`
            : `0 0 ${7 + settings.brightness / 7}px ${lightColor}88`,
          transition: isDragging ? 'none' : 'background-color 150ms, border-color 150ms',
        }}
      />
    </div>
  );
};
