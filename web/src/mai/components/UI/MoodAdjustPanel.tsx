import { useEffect, useRef, useState } from 'react';
import { UserRound } from 'lucide-react';
import { MediaAdjustPanelChrome } from './mediaAdjust/MediaAdjustPanelChrome';
import { NodeParamDropdown, type NodeDropdownActive } from "./NodeParamDropdown";
import { MoodPad } from './moodPad/MoodPad';
import { MoodFaceSketch } from './moodPad/MoodFaceSketch';
import { MOOD_ANALYZE_STATUS, MoodFaceBoxOverlay } from './MoodFaceBoxOverlay';
import { buildMoodAdjustPrompt, normalizeMoodAdjustSettings, addMoodFaceFromBox, resolveMoodLabel, selectedMoodFace, type MoodFace } from '../../utils/moodAdjust';
import { tUi } from '../../i18n/uiLanguage';
import { NodeToolDock, type DockTarget } from '../../NodeToolDock';
import type { CanvasNodeData } from '@/types/canvas';

export function MoodAdjustPanel({ image, isDark, onClose, onGenerate, ...dock }: DockTarget & {
    node: CanvasNodeData; image: HTMLImageElement; isDark: boolean; onClose: () => void; onGenerate: (prompt: string) => void;
}) {
    const [activeDropdown, setActiveDropdown] = useState<NodeDropdownActive>(null);
    const [draft, commit] = useState(()=>normalizeMoodAdjustSettings({}));
    const [status, setStatus] = useState('');
    const [analyzing, setAnalyzing] = useState(false);
    const [picking, setPicking] = useState(false);
    const abortRef = useRef<AbortController | null>(null);
    useEffect(() => () => abortRef.current?.abort(), []);
    const current = selectedMoodFace(draft);
    const handleAnalyze = async () => {
        if (abortRef.current) return;
        const controller = new AbortController();
        abortRef.current = controller;
        setAnalyzing(true);
        setPicking(false);
        setStatus(MOOD_ANALYZE_STATUS.detecting);
        try {
            const { detectFaces } = await import('../../features/faceRetouch/detect');
            controller.signal.throwIfAborted();
            const faces = await detectFaces(image, controller.signal);
            controller.signal.throwIfAborted();
            if (!faces.length) {
                setStatus('未识别到人脸，请在图片上框选人物');
                setPicking(true);
                return;
            }
            let next = normalizeMoodAdjustSettings({});
            for (const {box} of faces) {
                next = addMoodFaceFromBox(next,{x:box.x,y:box.y,w:box.width,h:box.height},image.naturalWidth,image.naturalHeight);
            }
            commit({...next, selectedFaceId:next.faces[0].id});
            setStatus('已识别 ' + faces.length + ' 个人物');
        } catch (error) {
            if (!controller.signal.aborted) {
                setStatus(error instanceof Error ? error.message : '识别失败，请手动框选');
                setPicking(true);
            }
        } finally {
            if (!controller.signal.aborted) setAnalyzing(false);
            abortRef.current = null;
        }
    };
    const roleOptions = draft.faces.length
        ? draft.faces.map((face) => ({ value: face.id, label: face.name }))
        : [{ value: '', label: '未添加角色' }];

    const patchFace = (faceId: string, patch: Partial<MoodFace>) => {
        commit({
            ...draft,
            faces: draft.faces.map((face) => (face.id === faceId ? { ...face, ...patch } : face)),
        });
    };

    const generate = () => {
        if (!draft.faces.length) {
            setStatus('请先添加人物后再进行情绪调节和生成');
            return;
        }
        onGenerate(buildMoodAdjustPrompt({ ...draft, isActive: true }));
    };

    return (
        <NodeToolDock {...dock} image={image} close={onClose} title="情绪调节" overlay={
            <MoodFaceBoxOverlay faces={draft.faces} selectedFaceId={draft.selectedFaceId}
                imageWidth={image.naturalWidth} imageHeight={image.naturalHeight}
                objectFit="contain" picking={picking} analyzing={analyzing}
                onSelectFace={selectedFaceId=>commit({...draft, selectedFaceId})}
                onPickBox={(bbox, size)=>{
                    commit(addMoodFaceFromBox(draft, bbox, size.width, size.height));
                    setStatus('');
                    setPicking(false);
                }} />
        }>
        <MediaAdjustPanelChrome
            title={tUi("情绪调节")}
            testId="mood-adjust-panel"
            dataAttr="data-mood-adjust-panel"
            isDark={isDark}
            width={700}
            generatePlacement="footer"
            bodyClassName="px-5 pb-2"
            onClose={onClose}
            onGenerate={generate}
            generateTitle="创建下游绘画节点"
            headerExtra={
                <>

                    <span className="shrink-0 text-xs opacity-70">本机人脸检测</span>
                    <div className="flex items-center gap-1 text-xs opacity-80">
                        <UserRound size={14} className="shrink-0"/>
                        <NodeParamDropdown
                            scopeId={dock.node.id}
                            ariaLabel="选择角色"
                            dropdownType="mood-adjust-role"
                            value={draft.selectedFaceId}
                            options={roleOptions}
                            isDark={isDark}
                            activeDropdown={activeDropdown}
                            setActiveDropdown={setActiveDropdown}
                            onSelect={(faceId) => commit({ ...draft, selectedFaceId: faceId })}
                            menuPlacement="below"
                            maxMenuHeight={240}
                            buttonVariant="bare"
                            className="w-auto"
                        />
                    </div>
                    <button
                        type="button"
                        className={`h-8 px-1 text-[12px] transition-colors disabled:opacity-40 ${
                            isDark
                                ? `text-white/70 hover:text-white ${picking ? 'text-white' : ''}`
                                : `text-zinc-500 hover:text-zinc-900 ${picking ? 'text-zinc-900' : ''}`
                        }`}
                        onClick={() => {
                            const next = !picking;
                            setPicking(next);
                            setStatus(next ? '请在图片上框选人物' : '');
                        }}
                    >
                        {picking ? tUi("框选中…") : tUi("手动添加")}
                    </button>
                    <button
                        type="button"
                        disabled={analyzing}
                        className={`h-8 px-1 text-[12px] transition-colors disabled:opacity-40 ${
                            isDark ? 'text-white/70 hover:text-white' : 'text-zinc-500 hover:text-zinc-900'
                        }`}
                        onClick={() => void handleAnalyze()}
                    >
                        {analyzing ? tUi("识别中…") : tUi("分析人像")}
                    </button>
                </>
            }
            footer={
                <div className="min-w-0">
                    <div className={`truncate text-[12px] ${isDark ? 'text-white/45' : 'text-zinc-500'}`}>
                        {tUi("情绪定位")}<span className={`ml-2 ${isDark ? 'text-white/85' : 'text-zinc-800'}`}>
                            {current ? resolveMoodLabel(current) : tUi("请先添加人物")}
                        </span>
                    </div>
                    {status && status !== MOOD_ANALYZE_STATUS.detecting ? (
                        <div className={`mt-0.5 truncate text-[11px] ${isDark ? 'text-white/40' : 'text-zinc-400'}`}>{status}</div>
                    ) : null}
                </div>
            }
        >
            <div className="flex items-center gap-8 px-1 pt-1">
                <div className={`flex h-[220px] min-w-0 flex-1 items-center justify-center rounded-2xl border ${
                    isDark ? 'border-white/5 bg-[#1d1d1e]' : 'border-black/8 bg-zinc-100'
                }`}>
                    <MoodFaceSketch
                        x={current?.x ?? 0}
                        y={current?.y ?? 0}
                        isDark={isDark}                    />
                </div>
                <MoodPad
                    isDark={isDark}
                    disabled={!current}
                    busy={analyzing}
                    value={
                        current
                            ? { x: current.x, y: current.y, presetName: current.presetName || null }
                            : { x: 0, y: 0, presetName: null }
                    }
                    onChange={(next) => {
                        if (!current) return;
                        patchFace(current.id, {
                            x: next.x,
                            y: next.y,
                            presetName: next.presetName || '',
                        });
                    }}
                />
            </div>
        </MediaAdjustPanelChrome></NodeToolDock>
    );
};
