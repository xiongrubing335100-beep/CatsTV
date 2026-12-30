import React from 'react';
import type { ExpandHandle } from './expandGeometry';
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';


export interface ExpandFrameShellProps {
    width: number;
    height: number;
    showGrid: boolean;
    onHandleMouseDown: (event: React.MouseEvent, handle: ExpandHandle) => void;
    children: React.ReactNode;
    className?: string;
    /** 智能扩图保留投影；画布改图按产品要求去投影 */
    elevated?: boolean;
}

interface ExpandFrameProps {
    width: number;
    height: number;
    baseWidth: number;
    baseHeight: number;
    imageUrl: string;
    imageOffset: { x: number; y: number };
    resolving: boolean;
    showGrid: boolean;
    onImageMouseDown: (event: React.MouseEvent) => void;
    onImageLoad?: (event: React.SyntheticEvent<HTMLImageElement>) => void;
    onImageError: () => void;
    onHandleMouseDown: (event: React.MouseEvent, handle: ExpandHandle) => void;
}

const HANDLE_STYLES: ReadonlyArray<{
    type: ExpandHandle;
    hitboxClass: string;
    visualClass: string;
    cursorClass: string;
}> = [
    {
        type: 'top',
        hitboxClass: 'left-1/2 top-0 h-5 w-12 -translate-x-1/2 -translate-y-1/2',
        visualClass: 'left-1/2 top-1/2 h-[3px] w-8 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white',
        cursorClass: 'resize-handle-top-bottom cursor-ns-resize',
    },
    {
        type: 'right',
        hitboxClass: 'right-0 top-1/2 h-12 w-5 translate-x-1/2 -translate-y-1/2',
        visualClass: 'left-1/2 top-1/2 h-8 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white',
        cursorClass: 'resize-handle-side cursor-ew-resize',
    },
    {
        type: 'bottom',
        hitboxClass: 'bottom-0 left-1/2 h-5 w-12 -translate-x-1/2 translate-y-1/2',
        visualClass: 'left-1/2 top-1/2 h-[3px] w-8 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white',
        cursorClass: 'resize-handle-top-bottom cursor-ns-resize',
    },
    {
        type: 'left',
        hitboxClass: 'left-0 top-1/2 h-12 w-5 -translate-x-1/2 -translate-y-1/2',
        visualClass: 'left-1/2 top-1/2 h-8 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white',
        cursorClass: 'resize-handle-side cursor-ew-resize',
    },
    {
        type: 'top-left',
        hitboxClass: 'left-[-8px] top-[-8px] h-10 w-10',
        visualClass: 'left-2 top-2 h-6 w-6 rounded-tl-sm border-l-[3px] border-t-[3px] border-white',
        cursorClass: 'resize-handle-corner cursor-nwse-resize',
    },
    {
        type: 'top-right',
        hitboxClass: 'right-[-8px] top-[-8px] h-10 w-10',
        visualClass: 'right-2 top-2 h-6 w-6 rounded-tr-sm border-r-[3px] border-t-[3px] border-white',
        cursorClass: 'resize-handle-corner-rb cursor-nesw-resize',
    },
    {
        type: 'bottom-left',
        hitboxClass: 'bottom-[-8px] left-[-8px] h-10 w-10',
        visualClass: 'bottom-2 left-2 h-6 w-6 rounded-bl-sm border-b-[3px] border-l-[3px] border-white',
        cursorClass: 'resize-handle-corner-rb cursor-nesw-resize',
    },
    {
        type: 'bottom-right',
        hitboxClass: 'bottom-[-8px] right-[-8px] h-10 w-10',
        visualClass: 'bottom-2 right-2 h-6 w-6 rounded-br-sm border-b-[3px] border-r-[3px] border-white',
        cursorClass: 'resize-handle-corner cursor-nwse-resize',
    },
];

/** 智能扩图 / 画布改图共用的 L 角标外框 */
export const ExpandFrameShell: React.FC<ExpandFrameShellProps> = ({
    width,
    height,
    showGrid,
    onHandleMouseDown,
    children,
    className = '',
    elevated = true,
}) => { useUiLanguage(); return ((
    <div
        className={`relative overflow-visible outline outline-1 outline-white/55 ${className}`}
        style={{ width, height, boxShadow: elevated ? '0 26px 80px rgba(0,0,0,.55)' : 'none' }}
    >
        <div
            aria-hidden
            className="absolute inset-0 overflow-hidden bg-black/70 backdrop-blur-2xl"
            style={{ backdropFilter: 'blur(22px) saturate(.72)', WebkitBackdropFilter: 'blur(22px) saturate(.72)' }}
        >
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,rgba(38,34,29,.18),rgba(0,0,0,.42)_72%)]" />
        </div>
        {children}
        <div
            aria-hidden
            className={`pointer-events-none absolute inset-0 z-[5] transition-opacity duration-150 ${showGrid ? 'opacity-100' : 'opacity-0'}`}
        >
            <div className="absolute inset-y-0 left-1/3 w-px bg-white/20" />
            <div className="absolute inset-y-0 left-2/3 w-px bg-white/20" />
            <div className="absolute inset-x-0 top-1/3 h-px bg-white/20" />
            <div className="absolute inset-x-0 top-2/3 h-px bg-white/20" />
        </div>
        {HANDLE_STYLES.map((handle) => (
            <div
                key={handle.type}
                role="slider"
                aria-label={tUi("调整外框 {0}", handle.type)}
                onMouseDown={(event) => onHandleMouseDown(event, handle.type)}
                className={`group absolute z-10 ${handle.hitboxClass} ${handle.cursorClass}`}
            >
                <span
                    aria-hidden
                    className={`pointer-events-none absolute shadow-[0_0_0_1px_rgba(0,0,0,.12)] transition-[filter,opacity] duration-100 group-hover:brightness-90 ${handle.visualClass}`}
                />
            </div>
        ))}
    </div>
)); };

export const ExpandFrame: React.FC<ExpandFrameProps> = ({
    width,
    height,
    baseWidth,
    baseHeight,
    imageUrl,
    imageOffset,
    resolving,
    showGrid,
    onImageMouseDown,
    onImageLoad,
    onImageError,
    onHandleMouseDown,
}) => { useUiLanguage(); return ((
    <ExpandFrameShell
        width={width}
        height={height}
        showGrid={showGrid}
        onHandleMouseDown={onHandleMouseDown}
    >
        {imageUrl ? (
            <img
                src={imageUrl}
                alt={tUi("扩图原图")}
                draggable={false}
                onMouseDown={onImageMouseDown}
                onLoad={onImageLoad}
                onError={onImageError}
                className="absolute left-1/2 top-1/2 cursor-move select-none"
                style={{
                    width: baseWidth,
                    height: baseHeight,
                    objectFit: 'contain',
                    transform: `translate(calc(-50% + ${imageOffset.x}px), calc(-50% + ${imageOffset.y}px))`,
                    opacity: resolving ? 0.45 : 1,
                    boxShadow: '0 10px 42px rgba(0,0,0,.42)',
                }}
            />
        ) : (
            <div className="absolute inset-0 grid place-items-center text-xs text-white/45">{tUi("正在读取原图…")}</div>
        )}
    </ExpandFrameShell>
)); };
