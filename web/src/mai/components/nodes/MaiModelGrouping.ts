// Adapted from Atelier Canvas modelFamilyGrouping (MIT, see ../../LICENSE).
export interface ModelGroupableItem<T> {
    item: T;
    id: string;
    label: string;
    searchText?: string;
    channelKey?: string;
    channelLabel?: string;
}

export function filterAndSortModelItems<T>(entries: readonly ModelGroupableItem<T>[], query: string, favoriteIds: ReadonlySet<string>): { favorites: ModelGroupableItem<T>[]; rest: ModelGroupableItem<T>[]; all: ModelGroupableItem<T>[] } {
    const q = query.trim().toLowerCase();
    const matched = q
        ? entries.filter((entry) => {
              const hay = `${entry.label} ${entry.searchText || ""} ${entry.channelLabel || ""}`.toLowerCase();
              return hay.includes(q);
          })
        : entries.slice();

    const favorites: ModelGroupableItem<T>[] = [];
    const rest: ModelGroupableItem<T>[] = [];
    for (const entry of matched) {
        if (favoriteIds.has(entry.id)) favorites.push(entry);
        else rest.push(entry);
    }

    return {
        favorites,
        rest,
        all: [...favorites, ...rest],
    };
}
