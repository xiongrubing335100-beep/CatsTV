import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, X } from "lucide-react";
import type { WaveSpeedMultiAngleConfigLike as MultiAngleConfig } from "../../utils/qwenMultiangleCamera";
import { JIMENG_DEFAULT_POSE, JIMENG_MULTI_ANGLE_PRESETS, normalizeWaveSpeedMultiAngleConfig, toJimengViewControl } from "../../utils/qwenMultiangleCamera";
import { useRelightPreviewThumb } from "../UI/lightControl/useRelightPreviewThumb";
import { AngleControlRow, type AngleControlRowHandle } from "./multiAngle/AngleControlRow";
import {
  DraggableAnglePreview,
  type DraggableAnglePreviewHandle,
} from "./multiAngle/DraggableAnglePreview";
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


interface MultiAngleControllerProps {
  config: MultiAngleConfig;
  onConfigChange: (config: MultiAngleConfig) => void;
  onConfirm?: (config: MultiAngleConfig) => void;
  isDark: boolean;
  isVisible: boolean;
  isOpen?: boolean;
  onClose?: () => void;
  previewImageUrl?: string | null;
  embedded?: boolean;
  confirmToComposer?: boolean;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

export const DEFAULT_MULTI_ANGLE: MultiAngleConfig = {
  rotation: JIMENG_DEFAULT_POSE.yaw,
  tilt: JIMENG_DEFAULT_POSE.pitch,
  scale: 1,
  isActive: false,
  viewMode: "subject",
  angleProtocol: "wavespeed-v1",
};

const normalizeConfig = (value: MultiAngleConfig) =>
  normalizeWaveSpeedMultiAngleConfig(value);

const isSameAngleConfig = (a: MultiAngleConfig, b: MultiAngleConfig) =>
  a.rotation === b.rotation &&
  a.tilt === b.tilt &&
  a.scale === b.scale &&
  a.isActive === b.isActive &&
  a.viewMode === b.viewMode &&
  a.sceneMode === b.sceneMode &&
  a.angleProtocol === b.angleProtocol;

const formatDistanceLabel = (distance: number) =>
  distance === 0 ? "特写" : distance === 1 ? "中等" : "广角";

const stopPropagation = (event: React.SyntheticEvent) => {
  event.stopPropagation();
};

export const MultiAngleController: React.FC<MultiAngleControllerProps> = ({
  config,
  onConfigChange,
  onConfirm,
  isDark,
  isVisible: _isVisible,
  isOpen,
  onClose,
  previewImageUrl,
  embedded = false,
  confirmToComposer = false,
}) => {
    useUiLanguage();
  const [tempConfig, setTempConfig] = useState<MultiAngleConfig>(() =>
    normalizeConfig(config),
  );
  const tempConfigRef = useRef<MultiAngleConfig>(tempConfig);
  const lastSyncedConfigRef = useRef<MultiAngleConfig>(tempConfig);
  const dirtyRef = useRef(false);
  const interactingRef = useRef(false);
  const prevOpenRef = useRef(isOpen);
  const panelRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<DraggableAnglePreviewHandle>(null);
  const rotationRowRef = useRef<AngleControlRowHandle>(null);
  const tiltRowRef = useRef<AngleControlRowHandle>(null);
  const scaleRowRef = useRef<AngleControlRowHandle>(null);

  const onConfigChangeRef = useRef(onConfigChange);
  onConfigChangeRef.current = onConfigChange;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const flushDirtyDraft = useCallback(() => {
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    interactingRef.current = false;
    const next = normalizeConfig(tempConfigRef.current);
    if (isSameAngleConfig(next, lastSyncedConfigRef.current)) return;
    tempConfigRef.current = next;
    lastSyncedConfigRef.current = next;
    onConfigChangeRef.current(next);
  }, []);

  const normalizedPropConfig = useMemo(
    () => normalizeConfig(config),
    [
      config.rotation,
      config.tilt,
      config.scale,
      config.isActive,
      config.viewMode,
      config.sceneMode,
      config.angleProtocol,
    ],
  );

  useEffect(() => {
    // 拖拽期间或收到与已同步快照等值的新对象引用时，跳过回灌，避免重渲染与草稿回弹。
    if (interactingRef.current) return;
    if (isSameAngleConfig(normalizedPropConfig, lastSyncedConfigRef.current)) {
      return;
    }
    dirtyRef.current = false;
    lastSyncedConfigRef.current = normalizedPropConfig;
    tempConfigRef.current = normalizedPropConfig;
    setTempConfig(normalizedPropConfig);
  }, [normalizedPropConfig]);

  useEffect(() => {
    if (prevOpenRef.current && !isOpen) {
      flushDirtyDraft();
    }
    prevOpenRef.current = isOpen;
  }, [flushDirtyDraft, isOpen]);

  useEffect(() => {
    return () => {
      flushDirtyDraft();
    };
  }, [flushDirtyDraft]);

  const handleClose = useCallback(() => {
    flushDirtyDraft();
    onCloseRef.current?.();
  }, [flushDirtyDraft]);

  useEffect(() => {
    if (!isOpen || embedded) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") handleClose();
    };
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("keydown", handleEscape);
    };
  }, [isOpen, handleClose, embedded]);

  const commitConfig = useCallback(
    (patch: Partial<MultiAngleConfig>, activate = true) => {
      const current = normalizeConfig(tempConfigRef.current);
      const next: MultiAngleConfig = {
        ...current,
        ...patch,
        angleProtocol: "wavespeed-v1",
        isActive: activate ? true : current.isActive,
      };
      dirtyRef.current = false;
      tempConfigRef.current = next;
      const unchanged = isSameAngleConfig(next, lastSyncedConfigRef.current);
      if (unchanged) {
        return;
      }
      lastSyncedConfigRef.current = next;
      setTempConfig(next);
      onConfigChangeRef.current(next);
    },
    [],
  );

  const handleDragStart = useCallback(() => {
    interactingRef.current = true;
    previewRef.current?.setInstantMode(true);
  }, []);

  const handleCubeDragPreview = useCallback((rotation: number, tilt: number) => {
    const roundedRotation = Math.round(clamp(rotation, -90, 90));
    const roundedTilt = Math.round(clamp(tilt, -30, 60));
    const current = tempConfigRef.current;
    if (current.rotation === roundedRotation && current.tilt === roundedTilt) {
      return;
    }
    dirtyRef.current = true;
    tempConfigRef.current = {
      ...current,
      rotation: roundedRotation,
      tilt: roundedTilt,
      angleProtocol: "wavespeed-v1",
      isActive: true,
    };
    rotationRowRef.current?.setVisualValue(
      roundedRotation,
      `${roundedRotation}°`,
      true,
    );
    tiltRowRef.current?.setVisualValue(roundedTilt, `${roundedTilt}°`, true);
  }, []);

  const handleCubeDragCommit = useCallback(
    (rotation: number, tilt: number) => {
      interactingRef.current = false;
      const roundedRotation = Math.round(clamp(rotation, -90, 90));
      const roundedTilt = Math.round(clamp(tilt, -30, 60));
      if (
        !dirtyRef.current &&
        roundedRotation === lastSyncedConfigRef.current.rotation &&
        roundedTilt === lastSyncedConfigRef.current.tilt
      ) {
        return;
      }
      const nextPatch = { rotation: roundedRotation, tilt: roundedTilt };
      const current = normalizeConfig(tempConfigRef.current);
      if (
        roundedRotation === lastSyncedConfigRef.current.rotation &&
        roundedTilt === lastSyncedConfigRef.current.tilt &&
        current.scale === lastSyncedConfigRef.current.scale &&
        current.viewMode === lastSyncedConfigRef.current.viewMode
      ) {
        dirtyRef.current = false;
        tempConfigRef.current = lastSyncedConfigRef.current;
        return;
      }
      commitConfig(nextPatch);
    },
    [commitConfig],
  );

  const handleRotationDragChange = useCallback((value: number) => {
    const roundedRotation = Math.round(clamp(value, -90, 90));
    const current = tempConfigRef.current;
    dirtyRef.current = true;
    const next: MultiAngleConfig = {
      ...current,
      rotation: roundedRotation,
      angleProtocol: "wavespeed-v1",
      isActive: true,
    };
    tempConfigRef.current = next;
    rotationRowRef.current?.setVisualValue(
      roundedRotation,
      `${roundedRotation}°`,
      false,
    );
    previewRef.current?.setVisualTransform(
      roundedRotation,
      next.tilt,
      next.scale,
      false,
    );
  }, []);

  const handleRotationDragEnd = useCallback(
    (value: number) => {
      interactingRef.current = false;
      const roundedRotation = Math.round(clamp(value, -90, 90));
      if (
        !dirtyRef.current &&
        roundedRotation === lastSyncedConfigRef.current.rotation
      ) {
        return;
      }
      if (
        roundedRotation === lastSyncedConfigRef.current.rotation &&
        tempConfigRef.current.tilt === lastSyncedConfigRef.current.tilt &&
        tempConfigRef.current.scale === lastSyncedConfigRef.current.scale &&
        tempConfigRef.current.viewMode === lastSyncedConfigRef.current.viewMode
      ) {
        dirtyRef.current = false;
        tempConfigRef.current = lastSyncedConfigRef.current;
        return;
      }
      commitConfig({ rotation: roundedRotation });
    },
    [commitConfig],
  );

  const handleRotationDiscreteChange = useCallback(
    (value: number) => {
      previewRef.current?.setInstantMode(true);
      commitConfig({ rotation: Math.round(clamp(value, -90, 90)) });
    },
    [commitConfig],
  );

  const handleTiltDragChange = useCallback((value: number) => {
    const roundedTilt = Math.round(clamp(value, -30, 60));
    const current = tempConfigRef.current;
    dirtyRef.current = true;
    const next: MultiAngleConfig = {
      ...current,
      tilt: roundedTilt,
      angleProtocol: "wavespeed-v1",
      isActive: true,
    };
    tempConfigRef.current = next;
    tiltRowRef.current?.setVisualValue(roundedTilt, `${roundedTilt}°`, false);
    previewRef.current?.setVisualTransform(
      next.rotation,
      roundedTilt,
      next.scale,
      false,
    );
  }, []);

  const handleTiltDragEnd = useCallback(
    (value: number) => {
      interactingRef.current = false;
      const roundedTilt = Math.round(clamp(value, -30, 60));
      if (
        !dirtyRef.current &&
        roundedTilt === lastSyncedConfigRef.current.tilt
      ) {
        return;
      }
      if (
        roundedTilt === lastSyncedConfigRef.current.tilt &&
        tempConfigRef.current.rotation === lastSyncedConfigRef.current.rotation &&
        tempConfigRef.current.scale === lastSyncedConfigRef.current.scale &&
        tempConfigRef.current.viewMode === lastSyncedConfigRef.current.viewMode
      ) {
        dirtyRef.current = false;
        tempConfigRef.current = lastSyncedConfigRef.current;
        return;
      }
      commitConfig({ tilt: roundedTilt });
    },
    [commitConfig],
  );

  const handleTiltDiscreteChange = useCallback(
    (value: number) => {
      previewRef.current?.setInstantMode(true);
      commitConfig({ tilt: Math.round(clamp(value, -30, 60)) });
    },
    [commitConfig],
  );

  const handleScaleDragChange = useCallback((value: number) => {
    const nextScale = Math.round(clamp(value, 0, 2));
    const current = tempConfigRef.current;
    dirtyRef.current = true;
    const next: MultiAngleConfig = {
      ...current,
      scale: nextScale,
      angleProtocol: "wavespeed-v1",
      isActive: true,
    };
    tempConfigRef.current = next;
    scaleRowRef.current?.setVisualValue(
      nextScale,
      formatDistanceLabel(nextScale),
      false,
    );
    previewRef.current?.setVisualTransform(
      next.rotation,
      next.tilt,
      nextScale,
      false,
    );
  }, []);

  const handleScaleDragEnd = useCallback(
    (value: number) => {
      interactingRef.current = false;
      const nextScale = Math.round(clamp(value, 0, 2));
      if (
        !dirtyRef.current &&
        nextScale === lastSyncedConfigRef.current.scale
      ) {
        return;
      }
      if (
        nextScale === lastSyncedConfigRef.current.scale &&
        tempConfigRef.current.rotation === lastSyncedConfigRef.current.rotation &&
        tempConfigRef.current.tilt === lastSyncedConfigRef.current.tilt &&
        tempConfigRef.current.viewMode === lastSyncedConfigRef.current.viewMode
      ) {
        dirtyRef.current = false;
        tempConfigRef.current = lastSyncedConfigRef.current;
        return;
      }
      commitConfig({ scale: nextScale });
    },
    [commitConfig],
  );

  const handleScaleDiscreteChange = useCallback(
    (value: number) => {
      previewRef.current?.setInstantMode(true);
      commitConfig({ scale: Math.round(clamp(value, 0, 2)) });
    },
    [commitConfig],
  );

  const handleReset = useCallback(() => {
    interactingRef.current = false;
    previewRef.current?.setInstantMode(false);
    commitConfig(DEFAULT_MULTI_ANGLE);
  }, [commitConfig]);

  const handleViewModeChange = useCallback(
    (viewMode: "subject" | "camera") => {
      if (viewMode === tempConfigRef.current.viewMode) return;
      commitConfig({ viewMode });
    },
    [commitConfig],
  );

  const handleConfirm = useCallback(() => {
    interactingRef.current = false;
    dirtyRef.current = false;
    const confirmed: MultiAngleConfig = {
      ...normalizeConfig(tempConfigRef.current),
      isActive: true,
    };
    tempConfigRef.current = confirmed;
    lastSyncedConfigRef.current = confirmed;
    setTempConfig(confirmed);
    onConfigChangeRef.current(confirmed);
    onConfirm?.(confirmed);
    onCloseRef.current?.();
  }, [onConfirm]);

  // 立方体贴图只用小缩略图；未就绪前不回退原图，避免闪全分辨率
  const previewThumbUrl = useRelightPreviewThumb(
    previewImageUrl || undefined,
    128,
    { fallbackToSource: false },
  );

  if (!isOpen) return null;

  const normalizedConfig = normalizeConfig(tempConfig);
  const signedRotation = normalizedConfig.rotation;
  const tilt = normalizedConfig.tilt;
  const distance = normalizedConfig.scale;
  const viewMode = normalizedConfig.viewMode;
  const distanceLabel = formatDistanceLabel(distance);
  const view = toJimengViewControl(normalizedConfig);
  const modeSelector = <div data-angle-mode className="px-4 pb-3">
    <div className={`grid grid-cols-2 rounded-lg p-0.5 ${isDark ? 'bg-white/[0.06]' : 'bg-black/[0.05]'}`}
      role="group" aria-label={tUi("角度控制对象")}>
      {(['subject', 'camera'] as const).map(mode => <button key={mode} type="button"
        aria-pressed={viewMode === mode} onClick={() => handleViewModeChange(mode)}
        className={`h-7 rounded-md text-xs font-medium transition-colors ${viewMode === mode
          ? isDark ? 'bg-white/10 text-white' : 'bg-white text-zinc-900'
          : isDark ? 'text-white/40 hover:text-white/70' : 'text-zinc-500 hover:text-zinc-800'}`}>
        {mode === 'subject' ? tUi("主体") : tUi("摄像头")}
      </button>)}
    </div>
  </div>;
  const submitLabel = confirmToComposer ? tUi("填入对话") : tUi("应用角度设置");
  const submitButton = <button type="button" aria-label={submitLabel} data-angle-submit
    title={submitLabel} onClick={handleConfirm}
    className={`mt-auto flex h-[26px] w-[26px] items-center justify-center self-end rounded-full transition-all active:scale-95 ${
      isDark ? 'bg-white text-black hover:bg-white/70' : 'bg-zinc-900 text-white hover:bg-zinc-800'}`}>
    {embedded && <span>{confirmToComposer ? submitLabel : tUi("生成新视角")}</span>}<ArrowUp size={16} />
  </button>;

  return (
    <div
      ref={panelRef}
      data-multi-angle-panel
      data-angle-embedded={embedded || undefined}
      role={embedded ? 'group' : 'dialog'}
      aria-modal={embedded ? undefined : false}
      aria-label={tUi("拖拽方块调整角度")}
      className={`angle-panel-enter nodrag nowheel pointer-events-auto relative w-[600px] max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border ${
        isDark
          ? "border-white/10 bg-[#1a1a1a] text-white"
          : "border-black/10 bg-white text-zinc-900"
      }`}
      onClick={stopPropagation}
      onMouseDown={stopPropagation}
      onPointerDown={stopPropagation}
      onDoubleClick={stopPropagation}
      onWheel={stopPropagation}
    >
      {!embedded && <header className="flex items-center justify-between px-4 py-3">
        <h3 className="text-sm font-semibold tracking-tight">
          {tUi("拖拽方块调整角度")}</h3>
        <button
          type="button"
          aria-label={tUi("关闭角度面板")}
          title={tUi("关闭（Esc）")}
          onClick={handleClose}
          className={`rounded-md p-1 transition-colors ${
            isDark
              ? "text-white/40 hover:bg-white/10 hover:text-white/80"
              : "text-black/35 hover:bg-black/5 hover:text-black/75"
          }`}
        >
          <X className="h-4 w-4" />
        </button>
      </header>}

      {!embedded && modeSelector}

      <div data-angle-body className="flex gap-4 p-4 pt-0">
        <DraggableAnglePreview
          ref={previewRef}
          rotation={signedRotation}
          tilt={tilt}
          scale={distance}
          viewMode={viewMode}
          imageUrl={previewThumbUrl}
          isDark={isDark}
          onDragStart={handleDragStart}
          onAnglePreview={handleCubeDragPreview}
          onAngleCommit={handleCubeDragCommit}
          onAngleChange={handleCubeDragCommit}
          onReset={handleReset}
        />

        <div data-angle-controls className="flex min-h-[240px] min-w-0 flex-1 flex-col">
          {embedded && <>
            {modeSelector}
            <div data-angle-presets role="group" aria-label={tUi("快捷视角")}>
              {JIMENG_MULTI_ANGLE_PRESETS.map(preset => <button key={preset.key} type="button"
                aria-pressed={view.yaw === preset.yaw && view.pitch === preset.pitch}
                onClick={() => {
                  const rotation = preset.yaw > 180 ? preset.yaw - 360 : preset.yaw;
                  previewRef.current?.setInstantMode(false);
                  commitConfig({
                    rotation: Math.round(clamp(viewMode === 'subject' ? -rotation : rotation, -90, 90)),
                    tilt: Math.round(clamp(preset.pitch, -30, 60)),
                  });
                }}>{tUi(preset.zh)}</button>)}
            </div>
          </>}
          <div data-angle-sliders className="flex flex-1 flex-col justify-center space-y-4">
            <AngleControlRow
              ref={rotationRowRef}
              label={tUi("旋转")}
              value={signedRotation}
              displayValue={`${signedRotation}°`}
              min={-90}
              max={90}
              zeroValue={0}
              isDark={isDark}
              onDragStart={handleDragStart}
              onDragChange={handleRotationDragChange}
              onDragEnd={handleRotationDragEnd}
              onChange={handleRotationDiscreteChange}
            />
            <AngleControlRow
              ref={tiltRowRef}
              label={tUi("倾斜")}
              value={tilt}
              displayValue={`${tilt}°`}
              min={-30}
              max={60}
              zeroValue={0}
              isDark={isDark}
              onDragStart={handleDragStart}
              onDragChange={handleTiltDragChange}
              onDragEnd={handleTiltDragEnd}
              onChange={handleTiltDiscreteChange}
            />
            <AngleControlRow
              ref={scaleRowRef}
              label={tUi("缩放")}
              value={distance}
              displayValue={distanceLabel}
              min={0}
              max={2}
              step={1}
              zeroValue={1}
              isDark={isDark}
              onDragStart={handleDragStart}
              onDragChange={handleScaleDragChange}
              onDragEnd={handleScaleDragEnd}
              onChange={handleScaleDiscreteChange}
            />
          </div>

          {!embedded && submitButton}
        </div>
      </div>
      {embedded && <div data-angle-footer><span>{confirmToComposer ? tUi("填入对话后可调整模型，确认发送才会生成") : tUi("拖动预览或选择视角，生成后回到对话")}</span>{submitButton}</div>}
    </div>
  );
};

export function AngleTool(props: Pick<MultiAngleControllerProps, 'isDark' | 'previewImageUrl' | 'onClose' | 'onConfirm'>) {
  const [config, setConfig] = useState(DEFAULT_MULTI_ANGLE);
  return <MultiAngleController {...props} config={config} onConfigChange={setConfig} isOpen isVisible />;
}
