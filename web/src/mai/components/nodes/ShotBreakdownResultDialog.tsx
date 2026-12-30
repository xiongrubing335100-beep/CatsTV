import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ClipboardCopy, FileText, MessageSquare, Table2, WrapText, X } from 'lucide-react';
import {
    fmtShotDuration,
    fmtShotTimecode,
    padShotNo,
    shotBreakdownResultToMarkdown,
    shotCardToMarkdown,
    type ShotBreakdownDimKey,
    type ShotBreakdownResult,
} from '../../utils/shotBreakdown';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';
import './ShotBreakdownResultDialog.css';

const SPEED_LABEL: Record<string, string> = { slow: '缓慢', medium: '中等', fast: '快速' };
const MIN_COLUMN_WIDTH = 64;
const MAX_COLUMN_WIDTH = 1200;
const clampColumnWidth = (width: number) => Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, width));
export type ShotBreakdownTableWidths = Partial<Record<ShotBreakdownDimKey, number[]>>;
type TableRow = { id: string; cells: string[]; copy?: string };

export function ShotBreakdownResultDialog({ result, tab, tabs, isDark, columnWidths, onColumnWidthsChange, onTabChange, onCopy, onCreateBoard, onWriteToText, onSendToChat, onClose }: {
    result: ShotBreakdownResult;
    tab: ShotBreakdownDimKey;
    tabs: Array<readonly [ShotBreakdownDimKey, string]>;
    isDark: boolean;
    columnWidths?: ShotBreakdownTableWidths;
    onColumnWidthsChange: (tab: ShotBreakdownDimKey, widths: number[]) => void;
    onTabChange: (tab: ShotBreakdownDimKey) => void;
    onCopy: (text: string) => void;
    onCreateBoard?: () => void;
    onWriteToText: () => void;
    onSendToChat: () => void;
    onClose: () => void;
}) {
    useUiLanguage();
    const dialogRef = useRef<HTMLDialogElement>(null);
    const tableRef = useRef<HTMLTableElement>(null);
    const resizeRef = useRef<{
        tab: ShotBreakdownDimKey; index: number; startX: number; initialWidths: number[]; widths: number[];
        handle: HTMLSpanElement; pointerId: number;
    } | null>(null);
    const backdropPressed = useRef(false);
    const titleId = useId();
    const [wrapText, setWrapText] = useState(false);
    const [resizeWidths, setResizeWidths] = useState<number[] | null>(null);
    useEffect(() => {
        const dialog = dialogRef.current!;
        const previousFocus = document.activeElement as HTMLElement | null;
        dialog.showModal();
        return () => {
            dialog.close();
            if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
        };
    }, []);

    let columns: Array<[string, number]>;
    let rows: TableRow[];
    if (tab === 'storyboard') {
        columns = [['镜头', 76], ['时间段', 208], ['时长', 76], ['场景', 160], ['内容', 320],
            ['景别', 100], ['机位', 140], ['光线', 180], ['美术风格', 180], ['转场', 140],
            ['中文提示词', 340], ['英文提示词', 340]];
        rows = result.storyboard.map(shot => ({ id: String(shot.shotNo), copy: shotCardToMarkdown(shot), cells: [
            `S${padShotNo(shot.shotNo)}`, `${shot.shotTime.tcStart} – ${shot.shotTime.tcEnd}`,
            fmtShotDuration(shot.shotTime.endSec - shot.shotTime.startSec), shot.scene, shot.content,
            shot.shotSize, shot.camera, shot.lighting, shot.artStyle, shot.transition, shot.promptZh, shot.promptEn,
        ] }));
    } else if (tab === 'cameraMoves') {
        columns = [['镜头', 76], ['时间段', 208], ['时长', 76], ['运镜', 180], ['速度', 84],
            ['主体动作', 280], ['镜头意图', 260], ['视差与景深', 220]];
        rows = result.cameraMoves.map(move => ({ id: String(move.shotNo), cells: [
            `M${padShotNo(move.shotNo)}`, `${move.shotTime.tcStart} – ${move.shotTime.tcEnd}`,
            fmtShotDuration(move.shotTime.endSec - move.shotTime.startSec), move.cameraMove,
            tUi(SPEED_LABEL[move.moveSpeed] || move.moveSpeed), move.subjectAction, move.intention, move.parallaxDepth || '',
        ] }));
    } else {
        columns = [['类型', 116], ['时间', 208], ['描述', 700]];
        rows = [
            ...(result.musicRef?.segments || []).map((segment, index) => ({ id: `segment-${index}`, cells: [
                tUi('音乐段落'), `${segment.time.tcStart} – ${segment.time.tcEnd}`, segment.desc,
            ] })),
            ...(result.musicRef?.sfx || []).map((sfx, index) => ({ id: `sfx-${index}`, cells: [
                tUi('音效'), fmtShotTimecode(sfx.atSec), sfx.desc,
            ] })),
        ];
    }
    const music = tab === 'musicRef' ? result.musicRef?.overall : null;
    const copyColumn = tab === 'storyboard';
    const label = tabs.find(([key]) => key === tab)?.[1] || '';
    const customWidths = resizeWidths || columnWidths?.[tab];
    const widths = columns.map(([, width], index) => Number.isFinite(customWidths?.[index])
        ? clampColumnWidth(customWidths![index]) : width);
    const readRenderedWidths = () => Array.from(tableRef.current!.querySelectorAll<HTMLElement>('th[data-column]'))
        .map(header => header.getBoundingClientRect().width);
    const finishResize = (save: boolean) => {
        const resize = resizeRef.current;
        if (!resize) return;
        resizeRef.current = null;
        setResizeWidths(null);
        if (resize.handle.hasPointerCapture(resize.pointerId)) resize.handle.releasePointerCapture(resize.pointerId);
        if (save && resize.widths[resize.index] !== resize.initialWidths[resize.index]) {
            onColumnWidthsChange(resize.tab, resize.widths);
        }
    };
    const moveResize = (event: React.PointerEvent<HTMLSpanElement>) => {
        const resize = resizeRef.current;
        if (!resize || resize.pointerId !== event.pointerId) return;
        event.stopPropagation();
        const next = [...resize.initialWidths];
        next[resize.index] = clampColumnWidth(resize.initialWidths[resize.index] + event.clientX - resize.startX);
        resize.widths = next;
        setResizeWidths(next);
    };
    const changeColumnWidth = (index: number, width: number) => {
        const next = readRenderedWidths();
        next[index] = clampColumnWidth(width);
        onColumnWidthsChange(tab, next);
    };

    const metaSubtitle = [
        result.meta.videoName,
        result.meta.durationSec > 0 ? fmtShotDuration(result.meta.durationSec) : '',
        result.meta.model || '',
    ].filter(Boolean).join(' · ');
    return createPortal(
        <dialog ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId}
            className={`shot-result-dialog ${isDark ? 'is-dark' : ''}`}
            data-resizing={!!resizeWidths}
            onCancel={event => { event.preventDefault(); if (resizeRef.current) finishResize(false); else onClose(); }}
            onPointerDown={event => { event.stopPropagation(); backdropPressed.current = event.target === event.currentTarget; }}
            onMouseDown={event => event.stopPropagation()} onMouseUp={event => event.stopPropagation()}
            onDoubleClick={event => event.stopPropagation()} onWheel={event => event.stopPropagation()}
            onKeyDown={event => {
                event.stopPropagation();
                if (event.key !== 'Tab') return;
                const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]'))
                    .filter(element => element.tabIndex >= 0);
                const first = controls[0], last = controls[controls.length - 1];
                if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault(); last?.focus();
                } else if (!event.shiftKey && document.activeElement === last) {
                    event.preventDefault(); first?.focus();
                }
            }}
            onClick={event => {
                event.stopPropagation();
                if (event.target === event.currentTarget && backdropPressed.current) onClose();
                backdropPressed.current = false;
            }}>
            <div className="shot-result-panel">
                <header className="shot-result-header">
                    <div className="shot-result-heading-icon"><Table2 size={22} /></div>
                    <div className="shot-result-heading">
                        <h2 id={titleId}>{tUi('拉片结果')}</h2>
                        {metaSubtitle ? <p className="shot-result-subtitle" title={metaSubtitle}>{metaSubtitle}</p> : null}
                    </div>
                    <button type="button" className="shot-result-icon-button" aria-label={tUi('关闭拉片结果')} onClick={onClose} autoFocus><X size={20} /></button>
                </header>
                <div className="shot-result-toolbar">
                    <div className="shot-result-tabs" role="tablist" aria-label={tUi('分析维度')}
                        onKeyDown={event => {
                            if (!tabs.length || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                            event.preventDefault();
                            const index = tabs.findIndex(([key]) => key === tab);
                            const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                                : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
                            onTabChange(tabs[next][0]);
                            event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
                        }}>
                        {tabs.map(([key, name]) => <button type="button" role="tab" id={`${titleId}-${key}`} key={key}
                            aria-selected={tab === key} aria-controls={`${titleId}-panel`} tabIndex={tab === key ? 0 : -1}
                            onClick={() => onTabChange(key)}>{name}</button>)}
                    </div>
                    <div className="shot-result-actions">
                        {onCreateBoard && result.storyboard.length > 0 && <button type="button" onClick={onCreateBoard}>创建分镜工作台</button>}
                        <button type="button" onClick={onWriteToText}><FileText size={14} />{tUi('写入文本')}</button>
                        <button type="button" onClick={onSendToChat}><MessageSquare size={14} />{tUi('发送到对话')}</button>
                        <button type="button" onClick={() => onCopy(shotBreakdownResultToMarkdown(result))}><ClipboardCopy size={14} />{tUi('复制全部')}</button>
                    </div>
                </div>
                <div className="shot-result-view" role="tabpanel" id={`${titleId}-panel`} aria-labelledby={`${titleId}-${tab}`}>
                    {music && <dl className="shot-result-music-overview">
                        {[[tUi('情绪'), music.mood], [tUi('曲风'), music.genre], [tUi('节奏 / BPM'), music.bpmHint],
                            [tUi('配器'), music.instruments.join('、')]].map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value || '—'}</dd></div>)}
                    </dl>}
                    <div className="shot-result-table-scroll custom-scrollbar" tabIndex={0} role="region" aria-label={tUi('{0}结果表格', label)}>
                        <table ref={tableRef} key={tab} className="shot-result-table" data-wrap={wrapText} data-sized={!!customWidths}
                            style={{ width: widths.reduce((sum, width) => sum + width, copyColumn ? 48 : 0) }}>
                            <colgroup>{columns.map(([name], index) => <col key={name} style={{ width: widths[index] }} />)}{copyColumn && <col style={{ width: 48 }} />}</colgroup>
                            <thead><tr>{columns.map(([name, defaultWidth], index) => <th key={name} scope="col" data-column={index}>
                                <span className="shot-result-column-label">{tUi(name)}</span>
                                <span className="shot-result-resize-handle" role="separator" aria-orientation="vertical" tabIndex={0}
                                    aria-label={tUi('调整{0}列宽', tUi(name))} aria-valuemin={MIN_COLUMN_WIDTH} aria-valuemax={MAX_COLUMN_WIDTH} aria-valuenow={widths[index]}
                                    title={tUi('拖动调整列宽，双击恢复默认；方向键微调，Home 恢复默认')}
                                    data-active={resizeRef.current?.index === index}
                                    onPointerDown={event => {
                                        if (event.button !== 0) return;
                                        event.preventDefault(); event.stopPropagation();
                                        backdropPressed.current = false;
                                        const initialWidths = readRenderedWidths();
                                        resizeRef.current = { tab, index, startX: event.clientX, initialWidths, widths: initialWidths,
                                            handle: event.currentTarget, pointerId: event.pointerId };
                                        event.currentTarget.setPointerCapture(event.pointerId);
                                        event.currentTarget.focus({ preventScroll: true });
                                        setResizeWidths(initialWidths);
                                    }}
                                    onPointerMove={moveResize}
                                    onPointerUp={event => { event.stopPropagation(); moveResize(event); finishResize(true); }}
                                    onPointerCancel={() => finishResize(false)} onLostPointerCapture={() => finishResize(false)}
                                    onDoubleClick={event => { event.stopPropagation(); changeColumnWidth(index, defaultWidth); }}
                                    onKeyDown={event => {
                                        if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
                                        event.preventDefault(); event.stopPropagation();
                                        changeColumnWidth(index, event.key === 'Home' ? defaultWidth
                                            : readRenderedWidths()[index] + (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 50 : 10));
                                    }} />
                            </th>)}{copyColumn && <th scope="col" className="shot-result-copy-cell">{tUi('复制')}</th>}</tr></thead>
                            <tbody>{rows.map(row => <tr key={row.id}>
                                {row.cells.map((value, index) => <td key={columns[index][0]}><div className="shot-result-cell" title={value || undefined}>{value || '—'}</div></td>)}
                                {copyColumn && <td className="shot-result-copy-cell"><button type="button" className="shot-result-icon-button" aria-label={tUi('复制镜头 {0}', row.id)} onClick={() => onCopy(row.copy!)}><ClipboardCopy size={14} /></button></td>}
                            </tr>)}</tbody>
                        </table>
                        {!rows.length && <div className="shot-result-empty"><Table2 size={28} /><p>{music ? tUi('暂无音乐分段或音效记录') : tUi('本次暂无该维度的分析结果')}</p></div>}
                    </div>
                </div>
                <footer className="shot-result-footer">
                    <span>{tUi('共 {0} 条记录', rows.length)}<span className="shot-result-scroll-hint"> · {tUi('拖动调整列宽，双击恢复默认；横向滚动查看所有字段')}</span></span>
                    <button type="button" aria-pressed={wrapText} onClick={() => setWrapText(value => !value)}><WrapText size={14} />{wrapText ? tUi('收起长文本') : tUi('展开长文本')}</button>
                </footer>
            </div>
        </dialog>, document.body,
    );
}

