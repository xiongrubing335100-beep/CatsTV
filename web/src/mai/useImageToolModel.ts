import { useState } from "react";
import { useVisualToolModels } from "@/services/tool-generation/visual-models";
import { useLocalImageTools } from "@/hooks/use-local-image-tools";
import { engines, availableEditEngines, type ImageEdit } from "@/lib/canvas/image-edit";

export function useImageToolModel(action: ImageEdit["action"]) {
    const [selected, choose] = useState("");
    const remote = useVisualToolModels(action);
    const local = useLocalImageTools(action === "layers" || action === "cutout");
    const installed = local.data?.engines ?? [];
    const enginesForAction =
        action === "layers"
            ? availableEditEngines("自动分层", installed)
            : action === "cutout"
              ? availableEditEngines("智能抠图", installed)
              : [];
    const models = remote.models.filter((m) => !m.previewOnly);
    const options = [
        ...models.map((m) => ({ value: m.id, label: m.label })),
        ...enginesForAction.map((value) => ({ value, label: engines[value] })),
    ];
    const id = options.some((o) => o.value === selected) ? selected : options[0]?.value || "";
    return { options, id, model: models.find((m) => m.id === id), choose, models };
}
