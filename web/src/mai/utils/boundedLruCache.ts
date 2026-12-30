/**
 * 有上限的 LRU 缓存：按条目数和可选的总权重（字节数等）淘汰最久未用的条目。
 * 模块级缓存用它代替裸 Map，避免长时间使用后无限增长；onEvict 用于释放 blob URL 等资源。
 */
export interface BoundedLruCacheOptions<V> {
    maxEntries: number;
    /** 总权重上限（例如字节数）；不传则只按条目数限制 */
    maxWeight?: number;
    weigh?: (value: V) => number;
    onEvict?: (key: string, value: V) => void;
}

export class BoundedLruCache<V> {
    private readonly map = new Map<string, { value: V; weight: number }>();
    private totalWeight = 0;

    constructor(private readonly options: BoundedLruCacheOptions<V>) {}

    get size(): number {
        return this.map.size;
    }

    get(key: string): V | undefined {
        const entry = this.map.get(key);
        if (!entry) return undefined;
        // 访问即刷新为最新
        this.map.delete(key);
        this.map.set(key, entry);
        return entry.value;
    }

    has(key: string): boolean {
        return this.map.has(key);
    }

    set(key: string, value: V): void {
        const previous = this.map.get(key);
        if (previous) {
            this.map.delete(key);
            this.totalWeight -= previous.weight;
            if (previous.value !== value) this.options.onEvict?.(key, previous.value);
        }
        const weight = this.options.weigh ? Math.max(0, this.options.weigh(value)) : 0;
        // 单条超过总上限：不缓存，避免把其它条目全挤掉
        if (this.options.maxWeight != null && weight > this.options.maxWeight) {
            this.options.onEvict?.(key, value);
            return;
        }
        this.map.set(key, { value, weight });
        this.totalWeight += weight;
        this.trim();
    }

    delete(key: string): boolean {
        const entry = this.map.get(key);
        if (!entry) return false;
        this.map.delete(key);
        this.totalWeight -= entry.weight;
        this.options.onEvict?.(key, entry.value);
        return true;
    }

    clear(): void {
        for (const [key, entry] of this.map) this.options.onEvict?.(key, entry.value);
        this.map.clear();
        this.totalWeight = 0;
    }

    private trim(): void {
        const { maxEntries, maxWeight } = this.options;
        while (
            this.map.size > maxEntries ||
            (maxWeight != null && this.totalWeight > maxWeight && this.map.size > 0)
        ) {
            const oldest = this.map.keys().next().value as string | undefined;
            if (oldest === undefined) break;
            this.delete(oldest);
        }
    }
}
