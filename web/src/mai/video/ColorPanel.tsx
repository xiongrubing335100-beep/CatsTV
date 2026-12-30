import { useEffect, useState, useRef } from "react";
import { LutColorPanel } from "../components/UI/LutColorPanel";
import { createIdentityLut, type Lut3DData } from "../utils/lut3dCore";
import { serializeCubeFile } from "../utils/lutCubeSerialize";
import { applyColorAdjustToImageData } from "../utils/colorAdjustProcessor";
import { applyLutToImageData, manualToColorAdjust, resolveLutData, type LutColorState } from "../utils/lutProcessor";
import { useVideoJob, type VideoPanelProps } from "./VideoDock";
import { extractFrameFromVideo } from "./extractFrames";
import { convertVideo } from "./convertVideo";

// Bake the same preset strength and manual tonal controls as the image preview.
// A vignette is spatial, so it is applied after the colour transform.
export async function videoCube(state: LutColorState, custom: Lut3DData | null) {
    const preset = await resolveLutData(state, custom);
    const cube = createIdentityLut(Math.min(65, Math.max(33, preset?.size || 0)));
    const pixels = new Uint8ClampedArray(cube.size ** 3 * 4);
    for (let i = 0, j = 0; i < pixels.length; i += 4) {
        for (let channel = 0; channel < 3; channel++) pixels[i + channel] = 255 * cube.data[j++];
        pixels[i + 3] = 255;
    }
    if (preset) applyLutToImageData(pixels, preset, state.strength);
    applyColorAdjustToImageData(pixels, cube.size * cube.size, cube.size, manualToColorAdjust({ ...state.manual, vignette: 0 }));
    for (let i = 0, j = 0; i < pixels.length; i += 4) for (let channel = 0; channel < 3; channel++) cube.data[j++] = pixels[i + channel] / 255;
    return serializeCubeFile(cube);
}
export default function ColorPanel(props: VideoPanelProps) {
    const { media, videoUrl, node, close } = props;
    const [urls, setUrls] = useState<string[]>([]);
    const [progress, setProgress] = useState("");
    const { abortRef, showAppToast } = useVideoJob();
    const handlers = useRef({ notify: showAppToast, close });
    handlers.current = { notify: showAppToast, close };
    useEffect(() => {
        let active = true;
        void (async () => {
            for (const factor of [0.1, 0.5, 0.9]) {
                const url = await extractFrameFromVideo(videoUrl, media.duration * factor, { preserveOriginal: false, maxSide: 1280 });
                if (!active) return;
                setUrls((current) => [...current, url]);
            }
        })().catch((reason) => {
            if (active) {
                handlers.current.notify("error", reason instanceof Error ? reason.message : "预览帧读取失败");
                handlers.current.close();
            }
        });
        return () => {
            active = false;
        };
    }, [media, videoUrl, handlers]);
    const render = async (state: LutColorState, custom: Lut3DData | null) => {
        if (abortRef.current) return;
        const controller = new AbortController();
        abortRef.current = controller;
        try {
            setProgress("准备调色…");
            const cube = await videoCube(state, custom);
            await convertVideo(props, { kind: "lut", cube, vignette: state.manual.vignette || 0 }, controller.signal, (p, t) => setProgress(`${t} ${p}%`));
            showAppToast("success", `${node.title || "视频"} · LUT 调色完成，已添加到画布`);
            close();
        } catch (reason) {
            if (!controller.signal.aborted) showAppToast("error", reason instanceof Error ? reason.message : "调色失败");
        } finally {
            abortRef.current = null;
            setProgress("");
        }
    };
    return (
        <>
            <LutColorPanel isDark imageUrls={urls} imageLoading={urls.length < 3} onClose={close} onApply={() => undefined} onApplyVideo={render} />
            {progress && (
                <div data-mai-ui="" role="status" className="fixed bottom-6 left-1/2 z-[100500] flex -translate-x-1/2 gap-4 rounded-xl bg-black/90 px-4 py-3 text-xs text-white">
                    {progress}
                    <button onClick={() => abortRef.current?.abort()}>取消</button>
                </div>
            )}
        </>
    );
}
