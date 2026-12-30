import React from 'react';
import { ArrowUp, X } from 'lucide-react';
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';


function GenerateButton({
    title,
    onGenerate,
    isDark,
}: {
    title: string;
    onGenerate: () => void;
    isDark: boolean;
}) {
    useUiLanguage();
    return (
        <button
            type="button"
            aria-label={title}
            title={title}
            className={`flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full transition-transform active:scale-95 ${
                isDark
                    ? 'bg-[#ececef] text-[#262629] hover:bg-white'
                    : 'bg-[#18181b] text-white hover:bg-black'
            }`}
            onClick={onGenerate}
        >
            <ArrowUp size={16} strokeWidth={2.5} />
        </button>
    );
}

export function MediaAdjustPanelChrome({
    title,
    testId,
    dataAttr,
    isDark = true,
    onClose,
    onGenerate,
    generateTitle,
    generatePlacement = 'header',
    width = 720,
    headerExtra,
    toolbar,
    footer,
    toolbarClassName = '',
    bodyClassName = '',
    children,
}: {
    title: string;
    testId: string;
    dataAttr: string;
    isDark?: boolean;
    onClose?: () => void;
    onGenerate: () => void;
    generateTitle: string;
    generatePlacement?: 'header' | 'footer';
    width?: number;
    headerExtra?: React.ReactNode;
    toolbar?: React.ReactNode;
    footer?: React.ReactNode;
    toolbarClassName?: string;
    bodyClassName?: string;
    children: React.ReactNode;
}) {
    useUiLanguage();
    const attr = { [dataAttr]: '' } as Record<string, string>;
    const generate = <GenerateButton title={generateTitle} onGenerate={onGenerate} isDark={isDark} />;
    return (
        <div
            className={`nodrag nowheel relative select-none border ${
                isDark
                    ? 'border-white/10 bg-[#1F1F1F] text-[#f5f5f5]'
                    : 'border-black/10 bg-white text-zinc-900'
            }`}
            style={{
                width,
                borderRadius: 20,
            }}
            data-testid={testId}
            {...attr}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
        >
            <div className="flex items-center gap-2 px-3 py-2">
                <button
                    type="button"
                    aria-label={tUi("关闭{0}", title)}
                    className={`p-1 transition-colors ${
                        isDark
                            ? 'text-white/40 hover:text-white'
                            : 'text-black/35 hover:text-black/75'
                    }`}
                    onClick={onClose}
                >
                    <X size={16} />
                </button>
                <span className="shrink-0 text-[13px] font-medium">{title}</span>
                {headerExtra ? <div className="ml-2 flex min-w-0 flex-1 items-center gap-3">{headerExtra}</div> : <span className="flex-1" />}
                {generatePlacement === 'header' ? generate : null}
            </div>
            {toolbar ? (
                <div className={toolbarClassName || 'flex flex-wrap items-center gap-2 px-3 pb-2'}>{toolbar}</div>
            ) : null}
            <div className={bodyClassName || 'px-3 pb-3'}>{children}</div>
            {generatePlacement === 'footer' || footer ? (
                <div className="flex items-center gap-3 px-4 pb-4">
                    <div className="min-w-0 flex-1">{footer}</div>
                    {generatePlacement === 'footer' ? generate : null}
                </div>
            ) : null}
        </div>
    );
}
