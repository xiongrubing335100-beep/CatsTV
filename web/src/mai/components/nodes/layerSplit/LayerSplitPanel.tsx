import { useCallback, useId, useRef, useState } from 'react';
import { App } from 'antd';
import { bboxToRelative, clientPointToLocal, normalizeBox, LAYER_SPLIT_MAX_REGIONS, LAYER_SPLIT_PROMPT_MAX, insertToken,
    buildLayerSplitPrompt, stripRegionToken, type SplitBBox, type SplitRegion } from '../../../utils/layerSplit';
import type { ImageToolProps } from '../../../ImageTools';
import { NodeToolDock } from '../../../NodeToolDock';
import { useImageToolModel } from '../../../useImageToolModel';
import { routeFor } from '@/services/tool-generation/visual-routing';
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';
import { NodeParamDropdown, type NodeDropdownActive } from '../../UI/NodeParamDropdown';


const T = {
    panelTitle: '拆分图层',
    promptPlaceholder: '例如：拆出人物、文字和背景。留空则自动拆分主要元素。',
    pickRegion: '框选内容',
    pickHint: '框选你想拆分的区域',
    submit: '拆分',
    cancel: '取消',
    regionLimit: (n: number) => `最多 ${n} 个区域`,
} as const;

export function LayerSplitPanel(props: ImageToolProps & {image:HTMLImageElement;isDark:boolean}) {
    const { node, image, isDark, close:exit, run } = props;
    const imageUrl = image.src;
    const { message } = App.useApp();
    const { options, model, id:channel, choose:setChannel } = useImageToolModel("layers");
    const [regions,setRegions]=useState<SplitRegion[]>([]);
    const [prompt,setPrompt]=useState("");
    const [isPicking,setPicking]=useState(false);
    const [progress,setProgress]=useState("");
    const [isSubmitting,submitting]=useState(false);
    const pending=useRef(false);
    const seq=useRef(0);
    const addRegion=(bbox:SplitBBox)=>{
        if(regions.length>=LAYER_SPLIT_MAX_REGIONS || pending.current) return;
        const refId="rg"+(++seq.current);
        setRegions(prev=>[...prev,{bbox,refId}]);
        setPrompt(prev=>insertToken(prev,"[@region:"+refId+"]",caretRef.current));
        caretRef.current=undefined;
    };
    const removeRegion=(id:string)=>{
        setRegions(prev=>prev.filter(r=>r.refId!==id));
        setPrompt(prev=>stripRegionToken(prev,id));
    };
    const submitCustom=async()=>{
        if(pending.current || !channel) return;
        if(!model && (regions.length || prompt.trim())) {
            message.warning("本机分层仅支持自动拆分，请选择支持框选要求的拆分模型。");
            return;
        }
        pending.current=true;
        submitting(true);
        setPicking(false);
        const width=image.naturalWidth, height=image.naturalHeight;
        try{
            const result=await run(node,{
                width,height,left:0,top:0,action:"layers",engine:channel,marks:[],limit:6,resolution:0,
                route:model ? routeFor(model,"layers",width,height) : undefined,
                prompt:buildLayerSplitPrompt(prompt,regions),
            },setProgress);
            if(result.length) exit();
        }catch(e){message.error(e instanceof Error ? e.message:"图层分解失败");}
        finally{pending.current=false;submitting(false);setProgress("");}
    };
    const promptRef = useRef<HTMLTextAreaElement>(null);
    const caretRef = useRef<number | undefined>(undefined);
    const [hint, setHint] = useState(true);
    const modelScopeId = useId();
    const [activeDropdown, setActiveDropdown] = useState<NodeDropdownActive>(null);
    const canSubmit = Boolean(channel) && !isSubmitting;

    return (
        <NodeToolDock {...props} image={image} title="图层分解" side busy={isSubmitting} overlay={
            <LayerSplitMarqueeOverlay regions={regions} isPicking={isPicking} onRegionAdd={addRegion}/>
        }>
        <div
            data-testid="layer-split-panel"
            data-layer-split-panel
            className={`nodrag nowheel pointer-events-auto flex w-[320px] flex-col items-start gap-3 rounded-2xl border shadow-xl ${
                isDark
                    ? 'border-white/10 bg-[#1c1c1e] text-zinc-100'
                    : 'border-zinc-200 bg-white text-zinc-900'
            }`}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
            }}
        >
            <div className="flex h-12 w-full items-center justify-between px-4">
                <span className="text-sm font-semibold"> {tUi(T.panelTitle)}</span>
                <span className={`text-xs ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                    {T.regionLimit(LAYER_SPLIT_MAX_REGIONS)}
                </span>
            </div>

            <div className="flex w-full flex-col gap-2 px-4">
                <div className="flex flex-col gap-2 text-xs" data-testid="layer-split-model-select">
                    <span className={isDark ? 'text-zinc-400' : 'text-zinc-500'}>{tUi('拆分模型')}</span>
                    <NodeParamDropdown scopeId={modelScopeId} dropdownType="layer-split-model" ariaLabel="拆分模型"
                        value={channel} options={options.length ? options : [{value:"",label:"暂无可用的拆分模型"}]}
                        activeDropdown={activeDropdown} setActiveDropdown={setActiveDropdown}
                        isDark={isDark} disabled={!options.length||isSubmitting} onSelect={setChannel} menuPlacement="auto"
                        buttonClassName="h-10 rounded-lg" />
                </div>
                <p className="text-[11px] leading-relaxed opacity-65">{progress || (model ? "使用已配置的图片分层渠道" : channel ? "本机自动分层 · 最多 6 层" : "请在设置中启用支持图层分解的模型")}</p>
            </div>

            {regions.length > 0 && (
                <div className="flex max-h-36 w-full flex-col gap-1.5 overflow-y-auto px-4">
                    {regions.map((r, i) => {
                        const rel = bboxToRelative(r.bbox);
                        const rw = Math.max(rel[2] - rel[0], 0.01);
                        const rh = Math.max(rel[3] - rel[1], 0.01);
                        return (
                            <div
                                key={r.refId}
                                data-testid={`layer-split-region-${i + 1}`}
                                className={`flex h-9 items-center gap-2 rounded-lg border px-2 ${
                                    isDark ? 'border-white/10' : 'border-zinc-200'
                                }`}
                            >
                                {imageUrl ? (
                                    <span className="relative h-6 w-6 shrink-0 overflow-hidden rounded">
                                        <img
                                            src={imageUrl}
                                            alt=""
                                            className="absolute max-w-none"
                                            style={{
                                                left: `${-rel[0] * 100}%`,
                                                top: `${-rel[1] * 100}%`,
                                                width: `${100 / rw}%`,
                                                height: `${100 / rh}%`,
                                            }}
                                        />
                                    </span>
                                ) : null}
                                <span className="min-w-0 flex-1 truncate text-xs">{tUi("区域 ")}{i + 1}</span>
                                <button
                                    type="button"
                                    data-testid="layer-split-region-delete"
                                    aria-label={`${tUi('删除区域')} ${i + 1}`}
                                    disabled={isSubmitting}
                                    className={isDark ? 'text-zinc-400 hover:text-white' : 'text-zinc-500 hover:text-zinc-900'}
                                    onClick={() => removeRegion(r.refId)}
                                >
                                    ×
                                </button>
                            </div>
                        );
                    })}
                </div>
            )}

            <div className="flex w-full items-center justify-between gap-2 px-4">
                <button
                    type="button"
                    data-testid="layer-split-pick-toggle"
                    disabled={isSubmitting}
                    onClick={() => {
                        setPicking(!isPicking);
                        setHint(true);
                    }}
                    className={`flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs ${
                        isPicking
                            ? isDark
                                ? 'border-white/40 bg-white/10'
                                : 'border-zinc-900 bg-zinc-100'
                            : isDark
                              ? 'border-white/10 hover:bg-white/5'
                              : 'border-zinc-200 hover:bg-zinc-50'
                    }`}
                >
                    {isPicking ? tUi("停止框选") : T.pickRegion}
                </button>
                <span className="text-[11px] text-zinc-500">
                    {tUi('已框选')} {regions.length}/{LAYER_SPLIT_MAX_REGIONS}
                </span>
            </div>
            {hint ? (
                <p className={`px-4 text-[11px] ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{tUi(T.pickHint)}</p>
            ) : null}

            <div className="w-full px-4">
                <textarea
                    data-testid="layer-split-prompt-input"
                    aria-label={tUi('拆分要求')}
                    disabled={isSubmitting}
                    ref={promptRef}
                    maxLength={LAYER_SPLIT_PROMPT_MAX}
                    placeholder={tUi(T.promptPlaceholder)}
                    value={prompt}
                    onChange={(e) => {
                        caretRef.current = e.target.selectionStart;
                        setPrompt(e.target.value);
                    }}
                    onKeyUp={(e) => {
                        caretRef.current = e.currentTarget.selectionStart ?? undefined;
                    }}
                    onClick={(e) => {
                        caretRef.current = e.currentTarget.selectionStart ?? undefined;
                    }}
                    className={`min-h-[96px] w-full resize-none rounded-lg border p-3 text-xs leading-relaxed outline-none ${
                        isDark
                            ? 'border-white/10 bg-black/30 focus:border-white/30'
                            : 'border-zinc-200 bg-zinc-50 focus:border-zinc-400'
                    }`}
                />
            </div>

            <div className="flex w-full items-center gap-2 px-4 pb-4">
                <button
                    type="button"
                    data-testid="layer-split-cancel"
                    disabled={isSubmitting}
                    onClick={() => exit()}
                    className={`min-w-15 flex-1 rounded-lg border py-2 text-xs ${
                        isDark ? 'border-white/10 hover:bg-white/5' : 'border-zinc-200 hover:bg-zinc-50'
                    }`}
                >
                    {tUi(T.cancel)}
                </button>
                <button
                    type="button"
                    data-testid="layer-split-submit"
                    disabled={!canSubmit}
                    onClick={() => {
                        const el = promptRef.current;
                        if (el) caretRef.current = el.selectionStart;
                        submitCustom();
                    }}
                    className={`min-w-15 flex-1 rounded-lg py-2 text-xs font-medium disabled:opacity-50 ${
                        isDark ? 'bg-white text-zinc-900' : 'bg-zinc-900 text-white'
                    }`}
                >
                    {isSubmitting ? tUi("拆分中…") : T.submit}
                </button>
            </div>
        </div>
        </NodeToolDock>
    );
}

export function LayerSplitMarqueeOverlay({
    regions,
    isPicking,
    onRegionAdd,
    className,
}: {
    regions: SplitRegion[];
    isPicking: boolean;
    onRegionAdd: (bbox: SplitBBox) => void;
    className?: string;
}) {
    useUiLanguage();
    const boxRef = useRef<HTMLDivElement>(null);
    const [drag, setDrag] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
    const start = useRef<{ x: number; y: number } | null>(null);
    const dragRef = useRef(drag);
    dragRef.current = drag;

    const localPoint = useCallback((e: React.PointerEvent) => {
        const el = boxRef.current;
        if (!el) return { x: 0, y: 0 };
        return clientPointToLocal(
            e.clientX,
            e.clientY,
            el.getBoundingClientRect(),
            el.offsetWidth,
            el.offsetHeight,
        );
    }, []);

    const onPointerDown = useCallback((e: React.PointerEvent) => {
        if (!isPicking || !boxRef.current) return;
        e.stopPropagation();
        e.preventDefault();
        start.current = localPoint(e);
        setDrag({ x: start.current.x, y: start.current.y, w: 0, h: 0 });
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }, [isPicking, localPoint]);

    const onPointerMove = useCallback((e: React.PointerEvent) => {
        if (!start.current || !boxRef.current) return;
        const p = localPoint(e);
        setDrag({
            x: Math.min(start.current.x, p.x),
            y: Math.min(start.current.y, p.y),
            w: Math.abs(p.x - start.current.x),
            h: Math.abs(p.y - start.current.y),
        });
    }, [localPoint]);

    const onPointerUp = useCallback(() => {
        const current = dragRef.current;
        const el = boxRef.current;
        if (start.current && current && current.w >= 4 && current.h >= 4 && el) {
            onRegionAdd(normalizeBox(
                { left: current.x, top: current.y, width: current.w, height: current.h },
                el.offsetWidth || 1,
                el.offsetHeight || 1,
            ));
        }
        start.current = null;
        setDrag(null);
    }, [onRegionAdd]);

    return (
        <div
            ref={boxRef}
            data-testid="layer-split-marquee-overlay"
            data-layer-split-marquee-overlay
            data-crop-select-mode={isPicking ? 'true' : undefined}
            data-crop-select-overlay={isPicking ? '' : undefined}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            className={`absolute z-[80] overflow-hidden rounded-2xl ${className || 'inset-0'} ${
                isPicking ? 'cursor-crosshair pointer-events-auto' : 'pointer-events-none'
            }`}
        >
            {isPicking ? <div className="pointer-events-none absolute inset-0 bg-black/10" /> : null}
            {regions.map((r, i) => {
                const [x1, y1, x2, y2] = r.bbox;
                return (
                    <div
                        key={r.refId}
                        data-testid={`layer-split-region-${i + 1}`}
                        className="pointer-events-none absolute border border-solid border-white bg-white/[0.12]"
                        style={{
                            left: `${x1 / 10}%`,
                            top: `${y1 / 10}%`,
                            width: `${(x2 - x1) / 10}%`,
                            height: `${(y2 - y1) / 10}%`,
                            mixBlendMode: 'plus-lighter',
                        }}
                    />
                );
            })}
            {drag ? (
                <div
                    className="pointer-events-none absolute border border-dashed border-white bg-black/20"
                    style={{ left: drag.x, top: drag.y, width: drag.w, height: drag.h }}
                />
            ) : null}
        </div>
    );
}
