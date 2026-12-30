// Adapted from Atelier Canvas MinimalModelList (MIT, see ../../LICENSE).
import { useMemo, useState, type ReactNode } from "react";
import { Check, Star } from "lucide-react";
import { DROPDOWN_OPTION_KEY_ATTR, DROPDOWN_OPTION_SELECTED_ATTR } from "../../utils/dropdownScrollToSelected";
import { filterAndSortModelItems, type ModelGroupableItem } from "./MaiModelGrouping";
import { tUi } from "../../i18n/uiLanguage";

export interface MinimalModelListItem<T> extends ModelGroupableItem<T> {
    title?: string;
    subtitle?: string;
    isCustom?: boolean;
}

interface MinimalModelListProps<T> {
    items: readonly MinimalModelListItem<T>[];
    isDark: boolean;
    /** 跨渠道「全部已启用」模式下在行尾轻标来源渠道 */
    showChannelBadge?: boolean;
    searchQuery?: string;
    isSelected: (id: string) => boolean;
    onSelect: (id: string, item: T) => void;
    renderLogo: (item: T) => ReactNode;
    emptyText?: string;
    rowClassName?: string;
}

export function MinimalModelList<T>({ items, isDark, showChannelBadge = false, searchQuery = "", isSelected, onSelect, renderLogo, emptyText, rowClassName = "" }: MinimalModelListProps<T>) {
    const [favoriteModelIds, setFavorites] = useState<string[]>(() => {
        try {
            return JSON.parse(localStorage.getItem("mai-storyboard-favorites") || "[]");
        } catch {
            return [];
        }
    });
    const toggleFavoriteModelId = (id: string) => {
        const next = favoriteModelIds.includes(id) ? favoriteModelIds.filter((x) => x !== id) : [...favoriteModelIds, id];
        setFavorites(next);
        try {
            localStorage.setItem("mai-storyboard-favorites", JSON.stringify(next));
        } catch {}
    };
    const visibility = { favoriteModelIds };
    const favoriteSet = useMemo(() => new Set(visibility.favoriteModelIds), [visibility.favoriteModelIds]);

    const { favorites, rest, all } = useMemo(() => filterAndSortModelItems(items, searchQuery, favoriteSet), [items, searchQuery, favoriteSet]);

    if (all.length === 0) {
        return <div className={`px-2 py-6 text-center text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>{searchQuery.trim() ? tUi("未找到匹配模型") : emptyText || tUi("当前渠道下没有模型")}</div>;
    }

    const renderSingleRow = (entry: MinimalModelListItem<T>) => {
        const selected = isSelected(entry.id);
        const starred = favoriteSet.has(entry.id);
        return (
            <button
                key={entry.id}
                type="button"
                title={entry.title || entry.label}
                {...(selected ? { [DROPDOWN_OPTION_SELECTED_ATTR]: "true" as const } : {})}
                {...{ [DROPDOWN_OPTION_KEY_ATTR]: entry.id }}
                onClick={(event) => {
                    event.stopPropagation();
                    onSelect(entry.id, entry.item);
                }}
                className={`group model-minimal-row w-full flex items-center gap-2 ${entry.isCustom ? "min-h-8 py-1.5" : "h-8"} px-2.5 rounded-lg text-left transition-colors ${
                    isDark ? "hover:bg-white/[0.06] text-zinc-100" : "hover:bg-black/[0.04] text-zinc-800"
                } ${selected ? (isDark ? "bg-white/[0.09] text-white" : "bg-black/[0.06] text-zinc-900") : ""} ${rowClassName}`}
            >
                <span className="flex min-w-0 flex-1 items-center gap-2 leading-normal">
                    <span className="shrink-0 flex items-center">{renderLogo(entry.item)}</span>
                    <span className={`min-w-0 text-[12px] self-center ${selected ? "font-medium" : ""} ${entry.isCustom ? "break-all leading-snug" : "truncate leading-normal"}`}>
                        {entry.label}
                        {entry.subtitle ? <span className="block text-[10px] opacity-55 truncate">{entry.subtitle}</span> : null}
                    </span>
                </span>
                {showChannelBadge && entry.channelLabel ? <span className={`model-minimal-channel-badge${isDark ? " is-dark" : ""}`}>{entry.channelLabel}</span> : null}
                <span
                    role="button"
                    tabIndex={-1}
                    title={starred ? tUi("取消常用置顶") : tUi("设为常用置顶")}
                    aria-label={starred ? tUi("取消常用置顶") : tUi("设为常用置顶")}
                    onClick={(event) => {
                        event.stopPropagation();
                        event.preventDefault();
                        toggleFavoriteModelId(entry.id);
                    }}
                    className={`model-minimal-star${starred ? " is-starred" : ""}`}
                >
                    <Star size={11} fill={starred ? "currentColor" : "none"} />
                </span>
                {selected ? <Check size={13} className="shrink-0 opacity-90" aria-hidden /> : null}
            </button>
        );
    };

    const showFavDivider = !searchQuery.trim() && favorites.length > 0 && rest.length > 0;

    return (
        <div className="space-y-0.5">
            {!searchQuery.trim() && favorites.length > 0 ? <div className={`px-2.5 pt-1 pb-0.5 text-[10px] font-medium ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>{tUi("常用")}</div> : null}
            {favorites.map((entry) => renderSingleRow(entry as MinimalModelListItem<T>))}
            {showFavDivider ? <div className={`my-1 mx-2 border-t ${isDark ? "border-white/[0.07]" : "border-black/[0.06]"}`} /> : null}
            {rest.map((entry) => renderSingleRow(entry as MinimalModelListItem<T>))}
        </div>
    );
}
