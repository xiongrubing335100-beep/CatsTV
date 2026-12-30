import React, { useMemo, useState } from 'react';
import { MediaAdjustPanelChrome } from './mediaAdjust/MediaAdjustPanelChrome';
import { SlidingSegmentedRow } from './SlidingSegmentedRow';
import {
    normalizePortraitTextureSettings,
    PORTRAIT_TEXTURE_GROUPS,
    type PortraitTextureGroupKey,
    type PortraitTextureSettings,
} from '../../utils/portraitTexture';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


export interface PortraitTexturePanelProps {
    settings?: unknown;
    onChange?: (settings: PortraitTextureSettings) => void;
    previewImageUrl?: string;
    onClose?: () => void;
    onGenerate: (settings: PortraitTextureSettings) => void;
    isDark?: boolean;
}

export const PortraitTexturePanel: React.FC<PortraitTexturePanelProps> = ({
    settings,
    onChange,
    onClose,
    onGenerate,
    isDark = true,
}) => {
    useUiLanguage();
    const initial = useMemo(() => normalizePortraitTextureSettings(settings), [settings]);
    const [draft, setDraft] = useState(initial);

    const updateDraft = (patch: Partial<PortraitTextureSettings>) => {
        const next = normalizePortraitTextureSettings({ ...draft, ...patch });
        setDraft(next);
        onChange?.(next);
    };

    return (
        <MediaAdjustPanelChrome
            title={tUi("人像质感调节")}
            testId="portrait-texture-panel"
            dataAttr="data-portrait-texture-panel"
            isDark={isDark}
            width={436}
            generatePlacement="footer"
            bodyClassName="px-4 pb-3"
            onClose={onClose}
            onGenerate={() => onGenerate(normalizePortraitTextureSettings({ ...draft, isActive: true }))}
            generateTitle="创建下游绘画节点"
            footer={
                <input
                    type="text"
                    value={draft.note}
                    onChange={(event) => updateDraft({ note: event.target.value })}
                    placeholder={tUi("可选：补充质感要求，例如保留雀斑、发丝更利落")}
                    className={`h-[30px] w-full rounded-full border px-3 text-center outline-none placeholder:text-center ${
                        isDark
                            ? 'border-white/10 bg-black/25 text-white/90 placeholder:text-white/30 focus:border-white/20'
                            : 'border-black/10 bg-zinc-100 text-zinc-900 placeholder:text-zinc-400 focus:border-black/20'
                    }`}
                />
            }
        >
            <div className="flex flex-col gap-2">
                {PORTRAIT_TEXTURE_GROUPS.map((group) => (
                    <div key={group.key} className="flex items-center gap-3">
                        <div className={`w-[4.25rem] shrink-0 text-[11px] ${isDark ? 'text-white/45' : 'text-zinc-500'}`}>
                            {group.title}
                        </div>
                        <SlidingSegmentedRow
                            isDark={isDark}
                            options={group.options}
                            value={draft[group.key]}
                            onChange={(option) =>
                                updateDraft({ [group.key]: option } as Pick<
                                    PortraitTextureSettings,
                                    PortraitTextureGroupKey
                                >)
                            }
                        />
                    </div>
                ))}
            </div>
        </MediaAdjustPanelChrome>
    );
};
