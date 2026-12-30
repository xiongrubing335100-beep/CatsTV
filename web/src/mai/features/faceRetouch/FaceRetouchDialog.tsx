import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Undo2, Redo2, X, Loader2 } from 'lucide-react';
import {
    MAKEUP_PRESETS,
    RETOUCH_SECTIONS,
    applyMakeupPreset,
    createDefaultParams,
    hasRetouchChanges,
    isControlActive,
    isMakeupPresetActive,
    normalizeParams,
    sliderReadout,
    type RetouchControl,
    type RetouchParams,
    type RetouchSection,
    type RetouchSlider,
    type RetouchTint,
} from './catalog';
import { detectBody, detectFaces } from './detect';
import { prepareFace, type PreparedFace } from './masks';
import { PortraitRetouchGl } from './renderer';
import { estimateYaw, type BodyModel } from './warp';

type Engine = {
    gl: PortraitRetouchGl;
    image: HTMLImageElement;
    faces: PreparedFace[];
    body: BodyModel | null;
};

const MERGE_MS = 1000;

function loadImage(url: string) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        if (/^https?:/i.test(url)) image.crossOrigin = 'anonymous';
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('图片加载失败'));
        image.src = url;
    });
}

export function FaceRetouchDialog({
    imageUrl,
    isDark,
    onClose,
    onExport,
}: {
    imageUrl: string;
    isDark: boolean;
    onClose: () => void;
    onExport: (dataUrl: string) => Promise<void>;
}) {
    const stageRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const engineRef = useRef<Engine | null>(null);
    const historyRef = useRef<RetouchParams[]>([createDefaultParams()]);
    const cursorRef = useRef(0);
    const lastEditRef = useRef({ key: '', at: 0 });
    const [params, setParams] = useState<RetouchParams>(createDefaultParams);
    const [historyTick, setHistoryTick] = useState(0);
    const [sectionId, setSectionId] = useState<RetouchSection['id']>('face');
    const [groupId, setGroupId] = useState('skin');
    const [clean, setClean] = useState(false);
    const [compare, setCompare] = useState(false);
    const [zoom, setZoom] = useState(1);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [focus, setFocus] = useState<'full' | 'face'>('full');
    const didFrame = useRef(false);
    const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
    const [message, setMessage] = useState('正在检测人脸…');
    const [faceCount, setFaceCount] = useState(0);
    const [yaw, setYaw] = useState(0);
    const [bodyKeys, setBodyKeys] = useState<string[]>([]);
    const [exporting, setExporting] = useState(false);
    const [stageSize, setStageSize] = useState({ width: 1, height: 1 });

    const section = RETOUCH_SECTIONS.find((item) => item.id === sectionId) ?? RETOUCH_SECTIONS[0];
    const group = section.groups.find((item) => item.id === groupId) ?? section.groups[0];
    const dirty = hasRetouchChanges(params);
    const canUndo = cursorRef.current > 0;
    const canRedo = cursorRef.current < historyRef.current.length - 1;
    void historyTick;

    const paint = useCallback(() => {
        const engine = engineRef.current;
        const canvas = canvasRef.current;
        const stage = stageRef.current;
        if (!engine || !canvas || !stage || phase !== 'ready') return;
        const fit = Math.min(stage.clientWidth / engine.image.width, stage.clientHeight / engine.image.height);
        const cssW = Math.max(1, engine.image.width * fit * zoom);
        const cssH = Math.max(1, engine.image.height * fit * zoom);
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        engine.gl.draw(canvas, normalizeParams(params), {
            compare,
            width: Math.min(engine.image.width, Math.max(1, Math.round(cssW * dpr))),
            height: Math.min(engine.image.height, Math.max(1, Math.round(cssH * dpr))),
        });
    }, [params, compare, zoom, phase]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctrl = new AbortController();
        let dead = false;
        didFrame.current = false;
        setPhase('loading');
        setMessage('正在检测人脸…');
        (async () => {
            const image = await loadImage(imageUrl);
            if (dead) return;
            const hits = await detectFaces(image, ctrl.signal);
            if (dead) return;
            const faces = hits.map((hit) => prepareFace(image, hit));
            let body: BodyModel | null = null;
            try {
                body = await detectBody(image, hits, ctrl.signal);
            } catch {
                body = null;
            }
            if (dead) return;
            const gl = new PortraitRetouchGl(canvas, image, faces);
            gl.setBody(body);
            engineRef.current?.gl.dispose();
            engineRef.current = { gl, image, faces, body };
            setFaceCount(faces.length);
            setYaw(faces[0] ? estimateYaw(faces[0].points) : 0);
            setBodyKeys(body?.available ?? []);
            if (!faces.length && body) {
                setSectionId('body');
                setGroupId('upper');
            }
            setPhase('ready');
            setMessage(faces.length ? `检测到 ${faces.length} 张脸` : '未检测到人脸');
        })().catch((error: unknown) => {
            if (dead || ctrl.signal.aborted) return;
            setPhase('error');
            setMessage(error instanceof Error ? error.message : '人像精修启动失败');
        });
        return () => {
            dead = true;
            ctrl.abort();
            engineRef.current?.gl.dispose();
            engineRef.current = null;
        };
    }, [imageUrl]);

    useEffect(() => { paint(); }, [paint, stageSize, clean]);

    useEffect(() => {
        const stage = stageRef.current;
        if (!stage) return;
        const observer = new ResizeObserver(() => setStageSize({ width: stage.clientWidth, height: stage.clientHeight }));
        observer.observe(stage);
        return () => observer.disconnect();
    }, [phase, clean]);

    const frameFace = useCallback((nextZoom?: number) => {
        const engine = engineRef.current;
        const stage = stageRef.current;
        const face = engine?.faces[0];
        if (!engine || !stage || !face) {
            setZoom(1);
            setPan({ x: 0, y: 0 });
            setFocus('full');
            return;
        }
        const contain = Math.min(stage.clientWidth / engine.image.width, stage.clientHeight / engine.image.height);
        const fitted = nextZoom ?? Math.min(
            stage.clientWidth / (face.region.width * contain),
            stage.clientHeight / (face.region.height * contain),
        ) * 0.86;
        const scale = contain * fitted;
        setZoom(fitted);
        setPan({
            x: -((face.region.x + face.region.width / 2) - engine.image.width / 2) * scale,
            y: -((face.region.y + face.region.height / 2) - engine.image.height / 2) * scale,
        });
        setFocus('face');
    }, []);

    useEffect(() => {
        if (phase !== 'ready' || didFrame.current || stageSize.width < 8) return;
        didFrame.current = true;
        if (faceCount > 0) frameFace();
    }, [phase, stageSize.width, faceCount, frameFace]);

    const writeParams = useCallback((key: string, next: RetouchParams) => {
        const now = performance.now();
        const history = historyRef.current;
        if (lastEditRef.current.key === key && now - lastEditRef.current.at < MERGE_MS && cursorRef.current === history.length - 1) {
            history[cursorRef.current] = next;
        } else {
            historyRef.current = history.slice(0, cursorRef.current + 1);
            historyRef.current.push(next);
            cursorRef.current = historyRef.current.length - 1;
        }
        lastEditRef.current = { key, at: now };
        setParams(next);
        setHistoryTick((tick) => tick + 1);
    }, []);

    const undo = useCallback(() => {
        if (cursorRef.current <= 0) return;
        cursorRef.current -= 1;
        setParams(historyRef.current[cursorRef.current]);
        setHistoryTick((tick) => tick + 1);
    }, []);
    const redo = useCallback(() => {
        if (cursorRef.current >= historyRef.current.length - 1) return;
        cursorRef.current += 1;
        setParams(historyRef.current[cursorRef.current]);
        setHistoryTick((tick) => tick + 1);
    }, []);

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            const typing = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';
            if (event.code === 'Space' && !typing) {
                event.preventDefault();
                setCompare(true);
            }
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
                event.preventDefault();
                if (event.shiftKey) redo();
                else undo();
            }
            if (event.key === 'Escape') onClose();
            if (event.key === 'Tab' && !typing) {
                event.preventDefault();
                setClean((value) => !value);
            }
        };
        const up = (event: KeyboardEvent) => {
            if (event.code === 'Space') setCompare(false);
        };
        window.addEventListener('keydown', onKey);
        window.addEventListener('keyup', up);
        return () => {
            window.removeEventListener('keydown', onKey);
            window.removeEventListener('keyup', up);
        };
    }, [onClose, redo, undo]);

    useEffect(() => {
        const stage = stageRef.current;
        if (!stage) return;
        const onWheel = (event: WheelEvent) => {
            event.preventDefault();
            const factor = event.deltaY > 0 ? 0.92 : 1.08;
            setZoom((value) => Math.min(8, Math.max(0.25, value * factor)));
        };
        stage.addEventListener('wheel', onWheel, { passive: false });
        return () => stage.removeEventListener('wheel', onWheel);
    }, [phase, clean]);

    const onStagePointerDown = (event: React.PointerEvent) => {
        event.stopPropagation();
        if (event.button !== 0) return;
        const startX = event.clientX;
        const startY = event.clientY;
        const origin = pan;
        const move = (ev: PointerEvent) => setPan({ x: origin.x + ev.clientX - startX, y: origin.y + ev.clientY - startY });
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    };

    const exportImage = async () => {
        const engine = engineRef.current;
        if (!engine || !dirty || exporting) return;
        setExporting(true);
        try {
            const url = await engine.gl.exportPng(normalizeParams(params));
            await onExport(url);
            paint();
        } catch (error) {
            setMessage(error instanceof Error ? error.message : '生成到画布失败');
        } finally {
            setExporting(false);
        }
    };

    const resetGroup = () => {
        const next = { ...params };
        for (const control of group.controls) {
            next[control.key] = control.default;
            if (control.kind === 'tint') next[control.colorKey] = control.swatches[0].color;
        }
        writeParams(`reset:${group.id}`, next);
    };

    const sectionEnabled = (item: RetouchSection) => (item.needs === 'face' ? faceCount > 0 : bodyKeys.length > 0);
    const verdict = faceCount === 0 ? '未检测到人脸' : yaw > 28 ? '侧脸，精修会弱一些' : '适合精修';

    const panel = isDark ? 'bg-white/[0.045] text-white/90' : 'bg-black/[0.04] text-zinc-900';
    const sub = isDark ? 'text-white/45' : 'text-zinc-500';
    const hover = isDark ? 'hover:bg-white/10' : 'hover:bg-black/5';
    const active = isDark ? 'bg-white/[0.14] text-white' : 'bg-black/10 text-zinc-950';

    const stopCanvasGesture = (event: React.SyntheticEvent) => event.stopPropagation();

    return createPortal(
        <div data-mai-ui="" data-canvas-keyboard-scope data-canvas-no-zoom data-canvas-wheel-scroll
            className="canvas-fullscreen-tool-modal fixed inset-0 z-[10050] flex items-center justify-center bg-black/30 p-5 backdrop-blur-md"
            data-face-retouch-modal=""
            onMouseDown={stopCanvasGesture}
            onPointerDown={stopCanvasGesture}
            onWheel={stopCanvasGesture}
            onClick={stopCanvasGesture}
        >
            <div
                role="dialog" aria-modal="true"
                aria-label="人像精修"
                className={`relative overflow-hidden rounded-[20px] shadow-[0_32px_90px_rgba(0,0,0,0.55)] ${
                    isDark ? 'bg-gradient-to-b from-[#1c1d22] to-[#111114] text-white' : 'bg-zinc-100 text-zinc-900'
                }`}
                style={{ width: 'min(1360px, 100vw - 48px)', height: 'min(820px, 100dvh - 40px)', fontSize: 13 }}
            >
                <div
                    ref={stageRef}
                    className="absolute overflow-hidden"
                    style={{ top: 16, bottom: 68, left: clean ? 16 : 208, right: clean ? 16 : 332 }}
                    onMouseDown={stopCanvasGesture}
                    onPointerDown={onStagePointerDown}
                    onDoubleClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); setFocus('full'); }}
                >
                    <canvas
                        ref={canvasRef}
                        className="absolute left-1/2 top-1/2 max-w-none"
                        style={{ transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px))` }}
                    />
                    {phase !== 'ready' && (
                        <div className="absolute inset-0 flex items-center justify-center">
                            <div className={`flex items-center gap-2 rounded-xl px-3 py-2 ${panel}`}>
                                {phase === 'loading' && <Loader2 size={14} className="animate-spin" />}
                                <span>{message}</span>
                            </div>
                        </div>
                    )}
                </div>

                {!clean && (
                    <aside className={`absolute bottom-[68px] left-3 top-3 flex w-[188px] flex-col gap-3 rounded-2xl p-3 ${panel}`}>
                        <div className="text-[17px] font-semibold tracking-wide">人像精修</div>
                        <div className={`text-[11px] leading-5 ${sub}`}>
                            <span className={faceCount && yaw <= 28 ? (isDark ? 'text-white/80' : 'text-zinc-800') : ''}>{verdict}</span>
                            {faceCount > 0 && <span className="ml-1.5 inline-block whitespace-nowrap tabular-nums">{message}</span>}
                        </div>
                        <PillColumn
                            isDark={isDark}
                            value={sectionId}
                            options={RETOUCH_SECTIONS.map((item) => {
                                const enabled = phase === 'ready' && sectionEnabled(item);
                                return {
                                    id: item.id,
                                    label: item.label,
                                    disabled: !enabled,
                                    title: enabled ? item.label : item.needs === 'face' ? '需要检测到人脸' : '需要检测到肩部',
                                };
                            })}
                            onChange={(id) => {
                                const item = RETOUCH_SECTIONS.find((section) => section.id === id);
                                if (!item || !(phase === 'ready' && sectionEnabled(item))) return;
                                setSectionId(item.id);
                                setGroupId(item.groups[0].id);
                            }}
                        />
                    </aside>
                )}

                {!clean && (
                    <aside className={`absolute bottom-3 right-3 top-3 flex w-[308px] flex-col rounded-2xl ${panel}`}>
                        <div className="px-3 pt-3">
                            <PillRow
                                isDark={isDark}
                                value={group.id}
                                options={section.groups.map((item) => ({ id: item.id, label: item.label }))}
                                onChange={setGroupId}
                            />
                        </div>
                        <div className="mt-2 flex-1 space-y-3 overflow-y-auto px-3 pb-3">
                            {group.presets && (
                                <PillRow
                                    isDark={isDark}
                                    value={group.presets.find((preset) => isMakeupPresetActive(params, preset))?.id ?? ''}
                                    options={group.presets.map((preset) => ({ id: preset.id, label: preset.label }))}
                                    onChange={(id) => {
                                        const preset = group.presets?.find((item) => item.id === id);
                                        if (preset) writeParams(`preset:${preset.id}`, applyMakeupPreset(params, preset));
                                    }}
                                />
                            )}
                            {group.controls.map((control) => (
                                <ControlRow
                                    key={control.key}
                                    control={control}
                                    params={params}
                                    disabled={section.id === 'body' && control.kind === 'slider' && !bodyKeys.includes(control.key)}
                                    isDark={isDark}
                                    onChange={(next) => writeParams(control.key, next)}
                                />
                            ))}
                        </div>
                        <div className={`border-t px-3 py-2 text-[11px] ${isDark ? 'border-white/10' : 'border-black/10'} ${sub}`}>
                            双击滑杆恢复默认 · 按住空格对比原图 · Tab 隐藏面板
                        </div>
                        <div className="flex items-center justify-between gap-2 px-3 pb-3">
                            <button type="button" className={`rounded-lg px-3 py-1.5 text-[12px] ${hover}`} onClick={resetGroup}>重置「{group.label}」</button>
                            <button
                                type="button"
                                className={`rounded-lg px-3 py-1.5 text-[12px] ${hover}`}
                                onClick={() => {
                                    const fresh = createDefaultParams();
                                    historyRef.current = [fresh];
                                    cursorRef.current = 0;
                                    setParams(fresh);
                                    setHistoryTick((tick) => tick + 1);
                                }}
                            >
                                全部重置
                            </button>
                        </div>
                        <div className="px-3 pb-3">
                            <button
                                type="button"
                                disabled={!dirty || exporting || phase !== 'ready' || (faceCount === 0 && bodyKeys.length === 0)}
                                className={`h-9 w-full rounded-[10px] text-[13px] font-semibold disabled:cursor-not-allowed ${
                                    isDark
                                        ? 'bg-white text-zinc-900 disabled:bg-white/15 disabled:text-white/35'
                                        : 'bg-zinc-900 text-white disabled:bg-black/10 disabled:text-zinc-400'
                                }`}
                                onClick={() => void exportImage()}
                            >
                                {exporting ? '正在生成…' : '生成到画布'}
                            </button>
                        </div>
                    </aside>
                )}

                <div
                    className={`absolute bottom-4 flex items-center gap-1 rounded-full px-1.5 py-1 ${panel}`}
                    style={{
                        left: clean ? '50%' : 'min(calc(50% - 62px), max(calc((100% - 320px) / 2), 100% - 532px))',
                        width: 'max-content',
                        maxWidth: clean ? 'calc(100% - 24px)' : 'calc(100% - 344px)',
                        transform: 'translateX(-50%)',
                        whiteSpace: 'nowrap',
                        overflowX: 'auto',
                    }}
                >
                    <IconButton label="撤销" disabled={!canUndo} onClick={undo}><Undo2 size={14} /></IconButton>
                    <IconButton label="重做" disabled={!canRedo} onClick={redo}><Redo2 size={14} /></IconButton>
                    <span className={`mx-1 h-4 w-px ${isDark ? 'bg-white/15' : 'bg-black/10'}`} />
                    <button
                        type="button"
                        className={`rounded-full px-2 py-1 text-[12px] ${compare ? active : hover}`}
                        onPointerDown={() => setCompare(true)}
                        onPointerUp={() => setCompare(false)}
                        onPointerLeave={() => setCompare(false)}
                    >
                        按住对比原图
                    </button>
                    <span className="min-w-12 px-1 text-center text-[12px] tabular-nums">{Math.round(zoom * 100)}%</span>
                    <button type="button" className={`rounded-full px-2 py-1 text-[12px] ${focus === 'full' ? active : hover}`} onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); setFocus('full'); }}>全图</button>
                    <button type="button" className={`rounded-full px-2 py-1 text-[12px] ${focus === 'face' ? active : hover}`} disabled={!faceCount} onClick={() => frameFace()}>脸部</button>
                    <button type="button" className={`rounded-full px-2 py-1 text-[12px] ${hover}`} onClick={() => setClean((value) => !value)}>隐藏面板</button>
                </div>

                <button
                    type="button"
                    aria-label="关闭"
                    className={`absolute top-3 z-10 rounded-full p-2 ${hover}`}
                    style={{ right: clean ? 12 : 344 }}
                    onClick={onClose}
                >
                    <X size={16} />
                </button>
                <style>{`
                  .fr-range::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 12px; height: 12px; border-radius: 999px; background: #fff; border: 0; box-shadow: 0 1px 4px rgba(0,0,0,.45); }
                  .fr-range::-moz-range-thumb { width: 12px; height: 12px; border-radius: 999px; background: #fff; border: 0; }
                  .fr-range::-webkit-slider-runnable-track { background: transparent; }
                  .fr-range::-moz-range-track { background: transparent; }
                `}</style>
            </div>
        </div>,
        document.body,
    );
}

function PillColumn({
    options,
    value,
    isDark,
    onChange,
}: {
    options: { id: string; label: string; disabled?: boolean; title?: string }[];
    value: string;
    isDark: boolean;
    onChange: (id: string) => void;
}) {
    const index = Math.max(0, options.findIndex((option) => option.id === value));
    const row = 36;
    return (
        <div className={`relative flex flex-col overflow-hidden rounded-2xl p-[3px] ${isDark ? 'bg-black/40' : 'bg-zinc-200/90'}`}>
            <div
                className={`pointer-events-none absolute left-[3px] right-[3px] rounded-xl ${isDark ? 'bg-white/90' : 'bg-white'}`}
                style={{
                    top: 3,
                    height: row,
                    transform: `translateY(${index * row}px)`,
                    transition: 'transform 320ms cubic-bezier(0.32, 0.72, 0, 1)',
                }}
            />
            {options.map((option, optionIndex) => (
                <button
                    key={option.id}
                    type="button"
                    disabled={option.disabled}
                    title={option.title}
                    className={`relative z-10 flex h-9 items-center justify-center rounded-xl px-2 text-[12px] font-medium transition-colors duration-200 disabled:cursor-not-allowed ${
                        optionIndex === index ? 'text-zinc-900' : isDark ? 'text-white/50 hover:text-white/80' : 'text-zinc-500 hover:text-zinc-800'
                    } ${option.disabled && optionIndex !== index ? 'opacity-35' : ''}`}
                    onClick={() => onChange(option.id)}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}

function PillRow({
    options,
    value,
    isDark,
    onChange,
}: {
    options: { id: string; label: string; disabled?: boolean; title?: string }[];
    value: string;
    isDark: boolean;
    onChange: (id: string) => void;
}) {
    const index = options.findIndex((option) => option.id === value);
    return (
        <div className={`relative flex min-w-0 items-center rounded-full p-[3px] ${isDark ? 'bg-black/40' : 'bg-zinc-200/90'}`}>
            {index >= 0 && (
                <div
                    className={`pointer-events-none absolute bottom-[3px] left-[3px] top-[3px] rounded-full ${isDark ? 'bg-white/90' : 'bg-white'}`}
                    style={{
                        width: `calc((100% - 6px) / ${options.length})`,
                        transform: `translateX(${index * 100}%)`,
                        transition: 'transform 320ms cubic-bezier(0.32, 0.72, 0, 1)',
                    }}
                />
            )}
            {options.map((option, optionIndex) => (
                <button
                    key={option.id}
                    type="button"
                    disabled={option.disabled}
                    title={option.title}
                    className={`relative z-10 flex h-7 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-full px-1 text-[11px] font-medium leading-none transition-colors duration-200 disabled:cursor-not-allowed ${
                        optionIndex === index ? 'text-zinc-900' : isDark ? 'text-white/50 hover:text-white/80' : 'text-zinc-500 hover:text-zinc-800'
                    } ${option.disabled && optionIndex !== index ? 'opacity-35' : ''}`}
                    onClick={() => onChange(option.id)}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}

function IconButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
    return (
        <button type="button" aria-label={label} disabled={disabled} className="rounded-full p-1.5 enabled:hover:bg-white/10 disabled:opacity-30" onClick={onClick}>
            {children}
        </button>
    );
}

function ControlRow({
    control,
    params,
    disabled,
    isDark,
    onChange,
}: {
    control: RetouchControl;
    params: RetouchParams;
    disabled: boolean;
    isDark: boolean;
    onChange: (next: RetouchParams) => void;
}) {
    const gated = Boolean(control.kind !== 'choice' && control.requires && !Number(params[control.requires]));
    const off = disabled || gated;
    if (control.kind === 'choice') {
        const current = Number(params[control.key]);
        return (
            <div className={off ? 'pointer-events-none opacity-35' : ''}>
                <div className={`mb-1.5 text-[11px] ${isDark ? 'text-white/45' : 'text-zinc-500'}`}>{control.label}</div>
                <PillRow
                    isDark={isDark}
                    value={String(control.options.find((option) => option.value === current)?.value ?? '')}
                    options={control.options.map((option) => ({ id: String(option.value), label: option.label }))}
                    onChange={(id) => onChange({ ...params, [control.key]: Number(id) })}
                />
            </div>
        );
    }
    if (control.kind === 'tint') {
        return <TintRow control={control} params={params} disabled={off} isDark={isDark} onChange={onChange} />;
    }
    return <SliderRow control={control} params={params} disabled={off} isDark={isDark} active={isControlActive(control, params)} onChange={onChange} />;
}

function SliderRow({
    control,
    params,
    disabled,
    isDark,
    active,
    onChange,
}: {
    control: RetouchSlider;
    params: RetouchParams;
    disabled: boolean;
    isDark: boolean;
    active: boolean;
    onChange: (next: RetouchParams) => void;
}) {
    const value = Number(params[control.key] ?? control.default);
    const [editing, setEditing] = useState(false);
    const ratio = (value - control.min) / (control.max - control.min);
    const origin = control.min < 0 ? (0 - control.min) / (control.max - control.min) : 0;
    const setValue = (next: number) => {
        const clamped = Math.min(control.max, Math.max(control.min, Math.round(next)));
        onChange({ ...params, [control.key]: clamped });
    };
    return (
        <label className={`block ${disabled ? 'opacity-35' : ''}`}>
            <div className="mb-1 flex items-center justify-between text-[12px]">
                <span className={active ? '' : 'opacity-70'}>{control.label}</span>
                {editing ? (
                    <input
                        autoFocus
                        className="w-14 rounded bg-white/10 px-1 text-right tabular-nums outline-none"
                        defaultValue={value}
                        onBlur={(event) => { setEditing(false); setValue(Number(event.target.value)); }}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
                            if (event.key === 'Escape') setEditing(false);
                        }}
                    />
                ) : (
                    <button type="button" className="tabular-nums opacity-70" onClick={() => setEditing(true)}>{sliderReadout(control, value)}</button>
                )}
            </div>
            <div className="relative h-4">
                <div className={`absolute left-0 right-0 top-1/2 h-px -translate-y-1/2 ${isDark ? 'bg-white/20' : 'bg-black/15'}`} />
                <div
                    className={`absolute top-1/2 h-px -translate-y-1/2 ${isDark ? 'bg-white/80' : 'bg-zinc-800'}`}
                    style={{ left: `${Math.min(origin, ratio) * 100}%`, width: `${Math.abs(ratio - origin) * 100}%` }}
                />
                <input
                    type="range"
                    min={control.min}
                    max={control.max}
                    value={value}
                    disabled={disabled}
                    className="fr-range absolute inset-0 w-full cursor-pointer appearance-none bg-transparent"
                    onChange={(event) => setValue(Number(event.target.value))}
                    onDoubleClick={() => setValue(control.default)}
                    onKeyDown={(event) => {
                        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                        event.preventDefault();
                        const step = event.shiftKey ? 10 : 1;
                        setValue(value + (event.key === 'ArrowRight' ? step : -step));
                    }}
                />
            </div>
        </label>
    );
}

function TintRow({
    control,
    params,
    disabled,
    isDark,
    onChange,
}: {
    control: RetouchTint;
    params: RetouchParams;
    disabled: boolean;
    isDark: boolean;
    onChange: (next: RetouchParams) => void;
}) {
    const amount = Number(params[control.key] ?? 0);
    const color = String(params[control.colorKey] || control.swatches[0].color);
    const ratio = amount / 100;
    return (
        <div className={disabled ? 'opacity-35' : ''}>
            <div className="mb-1.5 flex items-center justify-between text-[12px]">
                <span>{control.label}</span>
                <span className="tabular-nums opacity-70">{amount}</span>
            </div>
            <div className="mb-2 flex gap-1.5">
                {control.swatches.map((swatch) => {
                    const selected = color.toLowerCase() === swatch.color.toLowerCase() && amount > 0;
                    return (
                        <button
                            key={swatch.color}
                            type="button"
                            title={swatch.label}
                            aria-label={swatch.label}
                            className="h-5 w-5 rounded-full"
                            style={{ background: swatch.color, outline: selected ? '2px solid white' : '1px solid rgba(255,255,255,0.25)', outlineOffset: 2 }}
                            onClick={() => onChange({
                                ...params,
                                [control.colorKey]: swatch.color,
                                [control.key]: amount > 0 && color.toLowerCase() === swatch.color.toLowerCase() ? 0 : control.strength,
                            })}
                        />
                    );
                })}
            </div>
            <div className="relative h-4">
                <div className={`absolute left-0 right-0 top-1/2 h-px -translate-y-1/2 ${isDark ? 'bg-white/20' : 'bg-black/15'}`} />
                <div className={`absolute top-1/2 h-px -translate-y-1/2 ${isDark ? 'bg-white/80' : 'bg-zinc-800'}`} style={{ width: `${ratio * 100}%` }} />
                <input
                    type="range"
                    min={0}
                    max={100}
                    value={amount}
                    disabled={disabled}
                    className="fr-range absolute inset-0 w-full cursor-pointer appearance-none bg-transparent"
                    onChange={(event) => onChange({ ...params, [control.key]: Number(event.target.value) })}
                    onDoubleClick={() => onChange({ ...params, [control.key]: 0 })}
                />
            </div>
        </div>
    );
}
