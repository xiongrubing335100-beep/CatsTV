import React, { useRef } from 'react';
import { ChevronDown } from 'lucide-react';
import { GenRatioShapeTriggerIcon } from '../../UI/GenRatioShapeTriggerIcon';
import { GenNodePortalDropdownMenu } from '../../UI/GenNodePortalDropdownMenu';
import {
    EXPAND_SCALE_PRESETS,
    isExpandScaleAvailable,
    listVisibleExpandRatioPills,
    type ExpandAspectPreset,
} from './expandGeometry';
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';


interface ExpandRatioBarProps {
    aspect: ExpandAspectPreset;
    scale: number;
    baseWidth: number;
    baseHeight: number;
    isDark: boolean;
    scaleMenuOpen: boolean;
    onToggleScaleMenu: () => void;
    onSelectScale: (scale: number) => void;
    onSelectAspect: (preset: ExpandAspectPreset) => void;
}

function pillClass(isDark: boolean, selected: boolean, compact = false): string {
    return `inline-flex items-center ${compact ? 'gap-1 px-2' : 'gap-1.5 px-2.5'} h-8 rounded-full text-[11px] font-medium whitespace-nowrap transition-colors ${
        selected
            ? isDark
                ? 'bg-white/14 text-white'
                : 'bg-black/10 text-zinc-950'
            : isDark
              ? 'text-white/78 hover:bg-white/8'
              : 'text-zinc-600 hover:bg-black/5'
    }`;
}

export const ExpandRatioBar: React.FC<ExpandRatioBarProps> = ({
    aspect,
    scale,
    baseWidth,
    baseHeight,
    isDark,
    scaleMenuOpen,
    onToggleScaleMenu,
    onSelectScale,
    onSelectAspect,
}) => {
    useUiLanguage();
    const scaleBtnRef = useRef<HTMLButtonElement>(null);
    const scaleEnabled = isExpandScaleAvailable(aspect);
    const visiblePills = listVisibleExpandRatioPills(baseWidth, baseHeight, scale);
    const scaleLabel = `${Number.isInteger(scale) ? scale.toFixed(0) : String(scale)}x`;

    return (
        <div className="flex min-w-0 flex-nowrap items-center gap-1" data-expand-ratio-bar>
            <div className="relative shrink-0">
                <button
                    ref={scaleBtnRef}
                    type="button"
                    aria-label={tUi("扩图倍数")}
                    aria-expanded={scaleMenuOpen}
                    aria-disabled={!scaleEnabled}
                    title={scaleEnabled ? tUi("按原图比例放大画布") : tUi("仅原比例可调整倍数")}
                    disabled={!scaleEnabled}
                    onClick={(event) => {
                        event.stopPropagation();
                        if (!scaleEnabled) return;
                        onToggleScaleMenu();
                    }}
                    onMouseDown={(event) => event.stopPropagation()}
                    className={`${pillClass(isDark, scaleEnabled && scaleMenuOpen, true)} ${
                        scaleEnabled ? '' : isDark ? 'cursor-not-allowed text-white/35' : 'cursor-not-allowed text-zinc-400'
                    }`}
                >
                    <span className="tabular-nums">{tUi(scaleLabel)}</span>
                    <ChevronDown size={12} className={scaleEnabled ? 'opacity-70' : 'opacity-40'} />
                </button>
                {scaleEnabled ? (
                    <GenNodePortalDropdownMenu
                        open={scaleMenuOpen}
                        anchorRef={scaleBtnRef}
                        isDark={isDark}
                        align="left"
                        minWidth={88}
                        menuWidth={88}
                        maxHeight={180}
                        placement="auto"
                    >
                        <div className="p-1" onMouseDown={(event) => event.stopPropagation()}>
                            {EXPAND_SCALE_PRESETS.map((item) => (
                                <button
                                    key={item}
                                    type="button"
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        onSelectScale(item);
                                    }}
                                    className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[11px] tabular-nums ${
                                        scale === item
                                            ? isDark
                                                ? 'bg-white/10 text-white'
                                                : 'bg-black/8 text-zinc-950'
                                            : isDark
                                              ? 'text-zinc-200 hover:bg-white/8'
                                              : 'text-zinc-700 hover:bg-black/5'
                                    }`}
                                >
                                    {`${Number.isInteger(item) ? item.toFixed(0) : String(item)}x`}
                                </button>
                            ))}
                        </div>
                    </GenNodePortalDropdownMenu>
                ) : null}
            </div>

            <div className={`mx-0.5 h-5 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />

            {visiblePills.map((item) => {
                const selected = aspect === item.value;
                return (
                    <button
                        key={item.value}
                        type="button"
                        aria-pressed={selected}
                        title={item.value === 'original' ? tUi("按原图比例扩展") : tUi("切换到 {0}", item.label)}
                        onClick={(event) => {
                            event.stopPropagation();
                            onSelectAspect(item.value);
                        }}
                        onMouseDown={(event) => event.stopPropagation()}
                        className={pillClass(isDark, selected)}
                    >
                        <GenRatioShapeTriggerIcon
                            ratio={item.value === 'original' ? 'Auto' : item.value}
                            isDark={isDark}
                        />
                        <span>{tUi(item.label)}</span>
                    </button>
                );
            })}
        </div>
    );
};
