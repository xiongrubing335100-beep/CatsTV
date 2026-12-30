import { useState } from "react";
import { useImageToolModel } from "../../../useImageToolModel";
import { NodeParamDropdown, type NodeDropdownActive } from "../../UI/NodeParamDropdown";
import { routeFor } from "@/services/tool-generation/visual-routing";
import type { ImageEdit } from "@/lib/canvas/image-edit";

export function useToolParams(action: ImageEdit["action"], width: number, height: number) {
    const { id, model, options, choose } = useImageToolModel(action);
    const [resolution, setResolution] = useState("");
    const [activeDropdown, setActiveDropdown] = useState<NodeDropdownActive>(null);
    const resolutions = model?.resolutions ?? [];
    const route = model ? routeFor(model, action, width, height) : undefined;
    if (route && resolutions.includes(resolution)) route.resolution = resolution;
    return { id, model, options, choose, route, resolutions, setResolution, activeDropdown, setActiveDropdown };
}

export function ImageToolControls({
    params,
    isDark,
    label,
    disabled,
    hideResolution,
}: {
    params: ReturnType<typeof useToolParams>;
    isDark: boolean;
    label: string;
    disabled?: boolean;
    hideResolution?: boolean;
}) {
    const { id, options, choose, route, resolutions, setResolution, activeDropdown, setActiveDropdown } = params;
    const shared = { scopeId: label, activeDropdown, setActiveDropdown, isDark, menuPlacement: "auto" as const, maxMenuHeight: 280 };
    return (
        <>
            <div className="min-w-0 max-w-[9rem]">
                <NodeParamDropdown
                    {...shared}
                    ariaLabel={label}
                    dropdownType="model"
                    value={id}
                    options={options.length ? options : [{ value: "", label: "暂无可用模型" }]}
                    disabled={disabled || !options.length}
                    buttonClassName="h-7 rounded-[9px] px-2.5"
                    onSelect={choose}
                />
            </div>
            {!hideResolution && resolutions.length > 0 && (
                <div className="max-w-24 shrink-0">
                    <NodeParamDropdown
                        {...shared}
                        ariaLabel="输出分辨率"
                        dropdownType="resolution"
                        value={route?.resolution || resolutions[0]}
                        options={resolutions.map((value) => ({ value, label: value || "自动" }))}
                        disabled={disabled}
                        buttonClassName="h-7 rounded-[9px] px-2.5"
                        onSelect={setResolution}
                    />
                </div>
            )}
        </>
    );
}
