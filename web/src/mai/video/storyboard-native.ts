import type { LocalCreationProvider } from "@/services/api/local-creation";
import type { CanvasCreationSettings, StoryboardRow } from "@/types/canvas";

// Board model keys include the channel. Submit the provider-specific model
// from the selected local option instead, never the encoded picker value.
export function storyboardNativeSettings(settings: CanvasCreationSettings, row: Pick<StoryboardRow, "boardSettings"> & Partial<Pick<StoryboardRow, "durationSeconds">>, kind: "image" | "video", provider: LocalCreationProvider): CanvasCreationSettings {
    const values = row.boardSettings;
    const webOnly = provider === "gemini-web";
    return {
        ...settings,
        model: settings.model === "@default" ? undefined : settings.model,
        ratio: webOnly ? undefined : (values?.ratio ?? settings.ratio),
        resolution: webOnly ? undefined : ((kind === "video" ? values?.resolution : values?.imageResolution) ?? settings.resolution),
        durationSeconds: webOnly || kind === "image" ? undefined : (row.durationSeconds ?? settings.durationSeconds),
    };
}
