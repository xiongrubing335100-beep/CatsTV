import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { readAssistantGenerationPreferences, withMediaDefaults, type AssistantGenerationPreferences } from "@/lib/canvas/assistant-generation-preferences";
import { mediaKind, mediaSlots } from "@/lib/canvas/media-slots";
import { appQueryClient } from "@/lib/query-client";
import { isLocalMediaCLI, localCreationChannelId, localCreationProvidersByKind } from "@/lib/creation-channels";
import { decodeChannelModel } from "@/stores/use-config-store";
import { useCreationPreferencesStore } from "@/stores/use-creation-preferences-store";
import { getModelOptions, type LocalCreationKind, type LocalCreationProvider, type NativeModelOptions } from "@/services/api/local-creation";
import { resolveNativeSettings, settingsSummary } from "@/lib/canvas/native-model-settings";
import type { ImagePromptOptions } from "@/lib/canvas/image-prompt-ratio";
import type { CanvasCreationSettings, CanvasNodeMetadata } from "@/types/canvas";

const imageRatios = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"];
export function staticOptions(provider: LocalCreationProvider | undefined, kind: LocalCreationKind): NativeModelOptions | undefined {
    if (kind === "image" && (provider === "codex" || provider === "google-flow")) {
        return { ratios: imageRatios, resolutions: ["1K", "2K", "4K"] };
    }
    if (provider === "google-flow" && kind === "video") {
        return { ratios: ["16:9", "9:16"], resolutions: ["360p", "480p", "720p", "1080p", "4K"], durations: Array.from({length: 60}, (_, i) => i+1) };
    }
}

// The computed API config also includes fallback values for an unconfigured node.
// Only the node's own parameters represent choices we should carry to a new route.
export function nodeMediaSettings(kind: LocalCreationKind, metadata?: CanvasNodeMetadata): CanvasCreationSettings {
    const size = metadata?.size ?? "";
    const seconds = Number(metadata?.seconds);
    return {
        ratio: size.match(/\b(?:\d+(?:\.\d+)?:\d+(?:\.\d+)?|adaptive|auto)\b/i)?.[0],
        resolution: kind === "video" ? metadata?.vquality : (size + " " + metadata?.quality).match(/\b\d{1,2}K\b/i)?.[0],
        durationSeconds: kind === "video" && Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
    };
}

export function settingsForNativeModel(provider: LocalCreationProvider, kind: LocalCreationKind, model: string | undefined,
    previous: CanvasCreationSettings, previousProvider = provider): CanvasCreationSettings {
    if (provider === previousProvider && model && previous.model === model) return previous;
    if (kind !== "image" && kind !== "video") return { model };
    return {
        model,
        ratio: previous.ratio,
        resolution: previous.resolution,
        durationSeconds: kind === "video" ? previous.durationSeconds : undefined,
        thinking: provider === previousProvider && provider === "google-flow" && kind === "image" ? previous.thinking : undefined,
    };
}

export type NativeOptionsProps = {
    provider: LocalCreationProvider | undefined;
    kind: LocalCreationKind;
    settings: CanvasCreationSettings;
    allowVoice: boolean;
    hasFirstFrame?: boolean;
    hasImageReference?: boolean;
    flags?: ImagePromptOptions;
    onPromptOptionChange?: (key: string, value?: string) => void;
    onChange: (settings: CanvasCreationSettings) => void;
    enabled?: boolean;
};

const optionsKey = (provider: NativeOptionsProps["provider"], kind: LocalCreationKind, model: string) => ["model-options", provider, kind, model] as const;
const optionsLifetime = 300_000;

export function modelOptionsQuery(provider: NativeOptionsProps["provider"], kind: LocalCreationKind, model: string, hasImageReference = false) {
    const edit = hasImageReference && provider === "dreamina" && kind === "image";
    return {
        queryKey: edit ? [...optionsKey(provider, kind, model), "image-edit"] : optionsKey(provider, kind, model),
        staleTime: optionsLifetime, retry: false, refetchOnWindowFocus: false,
        queryFn: ({ signal }: { signal: AbortSignal }) => {
            if (!provider || !isLocalMediaCLI(provider) || kind === "text") throw new Error("该渠道没有模型规格");
            return getModelOptions(provider, edit ? "image-edit" : kind, model, signal);
        },
    };
}

export function useNativeModelOptions(provider: NativeOptionsProps["provider"], kind: LocalCreationKind, model = "", enabled = true, hasImageReference = false) {
    const dynamic = !!provider && isLocalMediaCLI(provider);
    const query = useQuery({
        ...modelOptionsQuery(provider, kind, model, hasImageReference),
        enabled: enabled && dynamic && kind !== "text" && (!!model || provider === "dreamina"),
    });
    const options = dynamic ? query.data : staticOptions(provider, kind);
    return { query, options, dynamic };
}

// An existing conversation may only have recorded the controls the user
// changed. Warm the same options as the picker without delaying a send.
function selectedSpecs(prefs: AssistantGenerationPreferences) {
    return mediaSlots.flatMap(slot => {
        const choice = prefs[slot];
        const selected = choice && decodeChannelModel(choice.model);
        if (!selected?.model || selected.model === "@default") return [];
        const kind = mediaKind(slot);
        const provider = localCreationProvidersByKind[kind].find(item => localCreationChannelId(item) === selected.channelId);
        return provider && isLocalMediaCLI(provider) ? [{ slot, query: modelOptionsQuery(provider, kind, selected.model) }] : [];
    });
}

export function useAssistantMediaDefaults(canvasId: string, sessionId: string | null, enabled: boolean) {
    const defaults = useCreationPreferencesStore(state => state.preferences.chatDefaults);
    useEffect(() => {
        if (!enabled || !canvasId) return;
        const prefs = { ...defaults, ...readAssistantGenerationPreferences(canvasId, sessionId) };
        for (const { query } of selectedSpecs(prefs)) void appQueryClient.prefetchQuery(query);
    }, [canvasId, sessionId, enabled, defaults]);
}

export function resolvedTurnPreferences(prefs: AssistantGenerationPreferences) {
    let resolved = prefs;
    for (const { slot, query } of selectedSpecs(prefs)) {
        const state = appQueryClient.getQueryState<NativeModelOptions>(query.queryKey);
        if (state?.status !== "success" || state.isInvalidated || Date.now() - state.dataUpdatedAt >= optionsLifetime) continue;
        resolved = withMediaDefaults(resolved, slot, state.data);
    }
    return resolved;
}

export function useNativeModelSettings(props: NativeOptionsProps) {
    const { provider, kind, settings: raw, flags, onChange, onPromptOptionChange, enabled } = props;
    const model = raw.model || "";
    const { query, options, dynamic } = useNativeModelOptions(provider, kind, model, enabled, props.hasImageReference);
    const resolved = resolveNativeSettings(raw, provider === "gemini-web" ? {} : options, flags, props.hasFirstFrame);
    const voiceInput = props.allowVoice && options?.voiceInput !== false;
    if (provider === "libtv" && !voiceInput) resolved.settings.voice = undefined;
    const loading = query.isFetching && !options;
    const unavailable = query.isError && !options;
    const summary = dynamic && !options && enabled !== false ? "" : settingsSummary(resolved, options);
    const caption = summary || (loading ? "读取规格中…" : unavailable ? "重新读取规格" :
        dynamic && !model && !options ? "先选模型" : options ? "设置参数" : "网页设置");

    function update(key: string, value?: string) {
        const next = { ...raw };
        if (key === "size" && value) next.ratio = undefined;
        if (key === "ratio" && value && next.modelParams?.size) {
            next.modelParams = { ...next.modelParams };
            delete next.modelParams.size;
        }
        if (key === "durationSeconds") next.durationSeconds = value ? Number(value) : undefined;
        else if (key === "ratio" || key === "resolution" || key === "voice" || (key === "thinking" && provider === "google-flow")) next[key] = value;
        else {
            const params = { ...next.modelParams };
            if (value) params[key] = value;
            else delete params[key];
            next.modelParams = Object.keys(params).length ? params : undefined;
        }
        const fromPrompt = key === "ratio" ? flags?.ratio : flags?.modelParams?.[key];
        if (fromPrompt) onPromptOptionChange?.(key, value);
        // Keep requested common values even if this model temporarily cannot use them.
        // Only discard model-specific choices hidden by a parent change.
        const nextFlags = { ...flags, modelParams: { ...flags?.modelParams } };
        if (key === "ratio") delete nextFlags.ratio;
        else delete nextFlags.modelParams[key];
        const cleaned = resolveNativeSettings(next, options, nextFlags, props.hasFirstFrame);
        if (next.modelParams) {
            next.modelParams = { ...next.modelParams };
            for (const k of Object.keys(next.modelParams)) {
                if (!cleaned.settings.modelParams?.[k]) delete next.modelParams[k];
            }
            if (!Object.keys(next.modelParams).length) delete next.modelParams;
        }
        onChange(next);
    }
    return { ...resolved, provider, kind, voiceInput, flags, loading, unavailable, options, caption, summary, update,
        refresh: () => void query.refetch(), dynamic, refreshing: query.isFetching };
}
export type NativeModelControls = ReturnType<typeof useNativeModelSettings>;
