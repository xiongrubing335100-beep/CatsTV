import {useRef,useState,useEffect} from 'react';
import {Undo2,Redo2,Image as ImageIcon,Scissors,PenTool,Eraser,Move,Loader2,ArrowUp,Plus,Scan,X,Maximize2,Minimize2} from 'lucide-react';
import {EditImageEraserToolbar} from './inputImageEditImagePrimitives';
import {editImagePanelShellClass} from './utils/inputImageEditImageHelpers';
import {EDIT_IMAGE_MAX_REFERENCES} from './editor/editImageDomain';
import {tUi} from '../../../i18n/uiLanguage';
import type {CanvasNodeData} from '@/types/canvas';
import {editSource} from '@/services/canvas-image-edit';
import {ImageToolControls,type useToolParams} from './ImageToolControls';

type RefImage={blob:Blob;url:string};
type SetFlag=React.Dispatch<React.SetStateAction<boolean>>;
type Props={
    sources:CanvasNodeData[];isDark:boolean;closeEditImageTool:()=>void; editImageMode:"whole"|"region";
    setEditImageMode:(mode:"whole"|"region")=>void;editImageRegionConfirmed:boolean;setEditImageRegionConfirmed:(v:boolean)=>void;
    isEditImageLayerMoveMode:boolean;setIsEditImageLayerMoveMode:SetFlag;isEditImageEraserPainting:boolean;
    setIsEditImageEraserPainting:SetFlag;editLayersCanUndo:boolean;editLayersCanRedo:boolean;undoEditImageLayers:()=>void;
    redoEditImageLayers:()=>void;editImageExtraLayers:readonly unknown[];editImageError:string|null;setEditImageError:(error:string|null)=>void;
    isEditingImage:boolean;params:ReturnType<typeof useToolParams>;resetLayer:()=>void;
    eraserBrushWidth:number;editImageEraserOpacity:number;editImageEraserFeather:number;
    setEraserBrushWidth:(n:number)=>void;setEditImageEraserOpacity:(n:number)=>void;setEditImageEraserFeather:(n:number)=>void;
    onSubmit:(text:string,refs:Blob[])=>Promise<void>;onPick:(choose:((node:CanvasNodeData)=>void)|null)=>void;
};
export function InputImageEditBottomPanel(props:Props){
    const {isDark,closeEditImageTool,editImageMode,setEditImageMode,editImageRegionConfirmed,setEditImageRegionConfirmed,
        isEditImageLayerMoveMode,setIsEditImageLayerMoveMode,isEditImageEraserPainting,setIsEditImageEraserPainting,
        editLayersCanUndo,editLayersCanRedo,undoEditImageLayers,redoEditImageLayers,editImageExtraLayers,
        editImageError,setEditImageError,resetLayer,eraserBrushWidth,editImageEraserOpacity,editImageEraserFeather,
        setEraserBrushWidth,setEditImageEraserOpacity,setEditImageEraserFeather,isEditingImage,params,onSubmit}=props;
    const editImageCanvasWorkspace=true;
    const [files,setFiles]=useState<RefImage[]>([]);
    const [expanded,expand]=useState(false);
    const [text,write]=useState("");
    const editImageRefFileInputRef=useRef<HTMLInputElement>(null);
    const fileUrls=useRef(new Set<string>());
    const cancel=useRef<AbortController|null>(null);
    useEffect(()=>{
        cancel.current=new AbortController();
        return ()=>{
            cancel.current?.abort();
            fileUrls.current.forEach(url=>URL.revokeObjectURL(url));
            fileUrls.current.clear();
        };
    },[]);
    const add=(blobs:Blob[])=>{
        const next=blobs.filter(b=>b.type.startsWith("image/")).slice(0,EDIT_IMAGE_MAX_REFERENCES-files.length).map(blob=>{
            const url=URL.createObjectURL(blob);
            fileUrls.current.add(url);
            return {url,blob};
        });
        setFiles(list=>[...list,...next].slice(0,EDIT_IMAGE_MAX_REFERENCES));
    };
    const pick=(node:CanvasNodeData)=>{
        const signal=cancel.current!.signal;
        void editSource(node,signal).then(blob=>{if(!signal.aborted)add([blob])})
            .catch(e=>{if(!signal.aborted)setEditImageError(String(e))});
    };
    const handleEditImageUse=()=>onSubmit(text,files.map(f=>f.blob));
    const editImageSubmitDisabled=isEditingImage || !params.id;
    const showComposer =
        !isEditImageEraserPainting &&
        !isEditImageLayerMoveMode &&
        (editImageMode === 'whole' || editImageRegionConfirmed);
    const activeToolHint = isEditImageEraserPainting
        ? '在当前图层上涂抹要移除的区域'
        : isEditImageLayerMoveMode
          ? '按住图片中的当前图层拖动位置'
          : editImageMode === 'region' && !editImageRegionConfirmed
            ? '在图片上拖拽框选需要修改的区域'
            : '';
    const toolBtnClass = (active: boolean) =>
        `flex h-8 items-center justify-center gap-1 rounded-xl text-xs transition-colors ${
            editImageCanvasWorkspace ? 'w-8 px-0' : 'px-2'
        } ${
            active
                ? isDark
                    ? 'bg-white/12 text-white'
                    : 'bg-[#1f1f1f] text-white'
                : isDark
                  ? 'text-zinc-300 hover:bg-white/10'
                  : 'text-zinc-600 hover:bg-zinc-100'
        }`;

    const toolsRow = (
        <div
            className={`flex min-h-11 items-center gap-1 px-2 py-1 overflow-x-auto rh-scroll-minimal ${
                editImageCanvasWorkspace
                    ? `w-max max-w-[calc(100vw-24px)] rounded-full border ${
                          isDark ? 'border-zinc-800 bg-[#1f1f1f]' : 'border-[rgba(0,0,0,0.18)] bg-white'
                      }`
                    : `${showComposer || isEditImageEraserPainting ? 'border-b' : ''} ${
                          isDark ? 'border-white/[0.08] bg-black/10' : 'border-zinc-200 bg-zinc-50'
                      }`
            }`}
        >
            {!editImageCanvasWorkspace || !showComposer ? (
                <button
                    type="button"
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm transition-colors ${
                        isDark ? 'hover:bg-white/10 text-zinc-300' : 'hover:bg-zinc-100 text-zinc-500'
                    }`}
                    onClick={() => void closeEditImageTool()}
                    title={tUi("关闭改图")}
                >
                    ×
                </button>
            ) : null}
            {editImageCanvasWorkspace ? (
                <>
                    <button
                        type="button"
                        disabled={!editLayersCanUndo}
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors ${
                            editLayersCanUndo
                                ? isDark
                                    ? 'text-zinc-200 hover:bg-white/10'
                                    : 'text-zinc-700 hover:bg-zinc-100'
                                : 'cursor-not-allowed opacity-30'
                        }`}
                        title={tUi("撤销图层操作")}
                        onClick={undoEditImageLayers}
                    >
                        <Undo2 size={14} />
                    </button>
                    <button
                        type="button"
                        disabled={!editLayersCanRedo}
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors ${
                            editLayersCanRedo
                                ? isDark
                                    ? 'text-zinc-200 hover:bg-white/10'
                                    : 'text-zinc-700 hover:bg-zinc-100'
                                : 'cursor-not-allowed opacity-30'
                        }`}
                        title={tUi("重做图层操作")}
                        onClick={redoEditImageLayers}
                    >
                        <Redo2 size={14} />
                    </button>
                </>
            ) : null}
            <div className={`mr-1 h-6 w-px ${isDark ? 'bg-white/10' : 'bg-zinc-200'}`} />
            <button
                type="button"
                className={toolBtnClass(
                    editImageMode === 'whole' && !isEditImageEraserPainting && !isEditImageLayerMoveMode,
                )}
                onClick={() => {
                    setIsEditImageEraserPainting(false);
                    setIsEditImageLayerMoveMode(false);
                    setEditImageMode('whole');
                }}
                title={tUi("整图改图")}
            >
                <ImageIcon size={14} />
                <span className={editImageCanvasWorkspace ? 'sr-only' : ''}>{tUi("整图")}</span>
            </button>
            <button
                type="button"
                className={toolBtnClass(editImageMode === 'region')}
                onClick={() => {
                    if (editImageMode === 'region') {
                        setEditImageMode('whole');
                        setEditImageRegionConfirmed(false);
                    } else {
                        setEditImageMode('region');
                        setEditImageRegionConfirmed(false);
                    }
                }}
                title={editImageMode === 'region' ? tUi("退出局部框选（切回整图）") : tUi("局部框选改图：在图片上拖出选区")}
            >
                <Scissors size={14} />
                <span className={editImageCanvasWorkspace ? 'sr-only' : ''}>{tUi("局部")}</span>
            </button>
            <button
                type="button"
                className={`flex h-8 items-center justify-center gap-1 rounded-xl text-xs ${editImageCanvasWorkspace ? 'w-8 px-0' : 'px-2'} ${
                    isDark ? 'text-zinc-400 hover:bg-white/10' : 'text-zinc-500 hover:bg-zinc-100'
                }`}
                onClick={() => setEditImageMode('region')}
                title={tUi("画笔蒙版后续接入；当前会切到局部选区")}
            >
                <PenTool size={14} />
                <span className={editImageCanvasWorkspace ? 'sr-only' : ''}>{tUi("画笔")}</span>
            </button>
            <button
                type="button"
                className={toolBtnClass(isEditImageEraserPainting)}
                title={
                    editImageExtraLayers.length
                        ? tUi("在选中的改图图层上涂抹并补缺")
                        : tUi("请先生成改图结果图层")
                }
                disabled={!editImageExtraLayers.length}
                onClick={() => {
                    if (!editImageExtraLayers.length) {
                        setEditImageError('请先生成改图结果图层后再使用橡皮');
                        return;
                    }
                    setEditImageError(null);
                    setIsEditImageLayerMoveMode(false);
                    setIsEditImageEraserPainting((v) => !v);
                }}
            >
                <Eraser size={14} />
                <span className={editImageCanvasWorkspace ? 'sr-only' : ''}>{tUi("橡皮")}</span>
            </button>
            <button
                type="button"
                className={toolBtnClass(isEditImageLayerMoveMode)}
                title={
                    editImageExtraLayers.length
                        ? tUi("在图片区域内拖动移动当前选中图层")
                        : tUi("请先生成改图结果图层")
                }
                disabled={!editImageExtraLayers.length}
                onClick={() => {
                    if (!editImageExtraLayers.length) {
                        setEditImageError('请先生成改图结果图层后再使用移动');
                        return;
                    }
                    setEditImageError(null);
                    setIsEditImageEraserPainting(false);
                    setIsEditImageLayerMoveMode((v) => !v);
                }}
            >
                <Move size={14} />
                <span className={editImageCanvasWorkspace ? 'sr-only' : ''}>{tUi("移动")}</span>
            </button>
            {!editImageCanvasWorkspace ? (
                <div className={`mx-1 h-6 w-px ${isDark ? 'bg-white/10' : 'bg-zinc-200'}`} />
            ) : null}
            <span
                className={`${editImageCanvasWorkspace ? 'sr-only' : ''} whitespace-nowrap text-[11px] ${
                    isDark ? 'text-zinc-500' : 'text-zinc-400'
                }`}
            >
                {activeToolHint || tUi("生成结果输出为新节点，不覆盖原图")}
            </span>
            {editImageCanvasWorkspace ? (
                <>
                    <div className={`mx-1 h-6 w-px shrink-0 ${isDark ? 'bg-white/10' : 'bg-zinc-200'}`} />
                    <EditImageEraserToolbar
                        isDark={isDark}
                        compact
                        brushWidth={eraserBrushWidth}
                        brushOpacity={editImageEraserOpacity}
                        brushFeather={editImageEraserFeather}
                        onBrushWidth={setEraserBrushWidth}
                        onBrushOpacity={setEditImageEraserOpacity}
                        onBrushFeather={setEditImageEraserFeather}
                        onClear={resetLayer}
                    />
                </>
            ) : null}
        </div>
    );
    const errorBanner = editImageError ? (
        <div
            className={`mx-auto mt-2 max-w-[560px] rounded-lg px-3 py-1.5 text-xs shadow-lg ${
                isDark
                    ? 'bg-red-950/95 text-red-200 border border-red-500/30'
                    : 'bg-red-50 text-red-700 border border-red-200'
            }`}
        >
            {editImageError}
        </div>
    ) : null;

    return <div className="flex flex-col items-center gap-9 w-full">
        <div data-edit-image-tools-toolbar="true">{toolsRow}</div>
        {showComposer&&<div data-edit-image-bottom-panel="true" className="w-full">
            <div data-edit-image-composer className={editImagePanelShellClass(isDark)}>
                <div className="flex gap-1.5 items-center px-2 pt-2">
                    <input hidden type="file" multiple accept="image/*" ref={editImageRefFileInputRef} onChange={e=>{
                        add(Array.from(e.target.files??[]));e.target.value="";
                    }}/>
                    {files.map(f=><div key={f.url} className="group relative">
                        <img src={f.url} className="w-[38px] h-[38px] object-cover rounded-lg" alt="参考图"/>
                        <button aria-label="移除参考图" className="absolute -top-1 -right-1 bg-black text-white rounded-full"
                            onClick={()=>{setFiles(list=>list.filter(v=>v!==f));URL.revokeObjectURL(f.url);fileUrls.current.delete(f.url)}}><X size={12}/></button>
                    </div>)}
                    {files.length<EDIT_IMAGE_MAX_REFERENCES&&<>
                        <button type="button" title="上传参考图" onClick={()=>editImageRefFileInputRef.current?.click()}
                            className="flex items-center justify-center border border-current/20 border-dashed rounded-lg w-[38px] h-[38px] opacity-75"><Plus size={16}/></button>
                        <button type="button" title="从画布选择可连接的参考节点" className="opacity-70 p-1.5 rounded-md hover:bg-zinc-500/20" disabled={!props.sources.length}
                            onClick={()=>props.onPick(pick)}><Scan size={16}/></button>
                    </>}
                    <button className="ml-auto opacity-70 p-1.5 rounded-md hover:bg-zinc-500/20" title={expanded?"收起输入框":"展开输入框"} onClick={()=>expand(!expanded)}>
                        {expanded?<Minimize2 size={14}/>:<Maximize2 size={14}/>}
                    </button>
                </div>
                            <div className="flex min-h-0 w-full min-w-0 flex-col px-2 pb-2.5 pt-0">
                                <div
                                    data-edit-image-prompt
                                    className="group/prompt relative mb-1 min-w-0 w-full shrink-0 overflow-hidden px-0.5"
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onWheel={(e) => e.stopPropagation()}
                                >

                                    <textarea className="w-full resize-none border-0 px-1 py-2 bg-transparent text-[13px] leading-5 outline-none"
                                        style={{height:expanded?"min(32vh,270px)":66}}
                                        disabled={isEditingImage} aria-label="改图提示词" placeholder="输入提示词..." value={text}
                                        onChange={e=>write(e.target.value)} onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();add(Array.from(e.clipboardData.files))}}}
                                        onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"&&!e.nativeEvent.isComposing&&!editImageSubmitDisabled){
                                            e.preventDefault();void handleEditImageUse();
                                        }}}/>
                                </div>
                                <div
                                    data-qiaodoumayi-gen-toolbar="true"
                                    className="qiaodoumayi-gen-toolbar flex items-center justify-start shrink-0 relative min-h-[34px] w-full min-w-0 overflow-visible px-0.5 gap-2 rounded-b-[18px]"
                                >
                                    {editImageCanvasWorkspace ? (
                                        <button
                                            type="button"
                                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm transition-colors ${
                                                isDark
                                                    ? 'hover:bg-white/10 text-zinc-300'
                                                    : 'hover:bg-zinc-100 text-zinc-500'
                                            }`}
                                            onClick={() => void closeEditImageTool()}
                                            title={tUi("关闭改图")}
                                        >
                                            ×
                                        </button>
                                    ) : null}

                                    <ImageToolControls params={params} label="改图模型" isDark={isDark} disabled={isEditingImage}/>

                                    <span className="qiaodoumayi-gen-submit-wrap inline-flex items-center shrink-0 ml-auto">
                                        <button
                                            type="button"
                                            aria-label={tUi("开始改图")}
                                            className="inline-flex items-center justify-center h-8 w-8 rounded-full bg-white text-black disabled:opacity-40 shrink-0 active:scale-95"
                                            disabled={editImageSubmitDisabled}
                                            onMouseDown={(e) => e.stopPropagation()}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                if (!editImageSubmitDisabled) void handleEditImageUse();
                                            }}
                                            title={isEditingImage ? tUi("改图生成中") : tUi("开始改图（Ctrl+Enter）")}
                                        >
                                            {isEditingImage ? (
                                                <Loader2 size={16} className="animate-spin" aria-hidden />
                                            ) : (
                                                <ArrowUp size={16} strokeWidth={2.5} aria-hidden />
                                            )}
                                        </button>
                                    </span>
                                </div>
                            </div>

            </div>
        </div>}
        {errorBanner}
    </div>;
}
