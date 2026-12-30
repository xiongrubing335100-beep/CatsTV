import { useRef, useState } from "react";
import { Button } from "antd";

type Stroke = { points: [number, number][]; size: number; feather: number; restore: boolean };
type Props = { image: HTMLImageElement; save?: (url: string) => Promise<void>; onMask?: (url: string) => void };
export function ImageBrush({ image, save, onMask }: Props) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [size, resize] = useState(5),
        [feather, soften] = useState(0),
        [restore, toggle] = useState(false);
    const [error, fail] = useState(""),
        [busy, setBusy] = useState(false);
    const history = useRef<Stroke[]>([]),
        active = useRef<number | null>(null);
    const [drawing, setDrawing] = useState(false);
    const [index, setIndex] = useState(0);
    const w = image.naturalWidth,
        h = image.naturalHeight;
    function paint(end: number, commit = true) {
        const c = canvas.current!,
            g = c.getContext("2d")!;
        g.clearRect(0, 0, w, h);
        for (const s of history.current.slice(0, end)) {
            g.save();
            g.globalCompositeOperation = s.restore ? "destination-out" : "source-over";
            g.strokeStyle = "#ff537f";
            g.lineWidth = Math.max(1, (s.size * Math.min(w, h)) / 100);
            if (s.feather) g.filter = "blur(" + (g.lineWidth * s.feather) / 400 + "px)";
            g.lineCap = g.lineJoin = "round";
            g.beginPath();
            const [x, y] = s.points[0];
            g.moveTo(x, y);
            g.lineTo(x + 0.01, y);
            for (const p of s.points) g.lineTo(...p);
            g.stroke();
            g.restore();
        }
        if (!onMask) {
            g.save();
            g.globalCompositeOperation = "source-out";
            g.drawImage(image, 0, 0);
            g.restore();
        } else if (commit) {
            if (!end) onMask("");
            else {
                const mask = document.createElement("canvas");
                mask.width = w;
                mask.height = h;
                const ctx = mask.getContext("2d")!;
                ctx.fillStyle = "#fff";
                ctx.fillRect(0, 0, w, h);
                ctx.globalCompositeOperation = "destination-out";
                ctx.drawImage(c, 0, 0);
                onMask(mask.toDataURL());
            }
        }
        if (commit) setIndex(end);
    }
    function point(e: React.PointerEvent<HTMLCanvasElement>): [number, number] {
        const r = e.currentTarget.getBoundingClientRect();
        return [((e.clientX - r.left) * w) / r.width, ((e.clientY - r.top) * h) / r.height];
    }
    return (
        <div className="mai-layout" data-canvas-no-zoom>
            <div className="mai-stage">
                <div style={{ position: "relative", width: "100%", maxWidth: (54 * w) / h + "vh", aspectRatio: String(w / h) }}>
                    {(onMask || (!index && !drawing)) && <img src={image.src} draggable={false} style={{ position: "absolute", width: "100%" }} />}
                    <canvas
                        ref={canvas}
                        width={w}
                        height={h}
                        aria-label={onMask ? "涂抹改图区域" : "擦除区域"}
                        style={{ position: "absolute", width: "100%", cursor: "crosshair", touchAction: "none", opacity: onMask ? 0.55 : 1 }}
                        onPointerDown={(e) => {
                            if (busy || active.current !== null || e.button !== 0) return;
                            setDrawing(true);
                            active.current = e.pointerId;
                            e.currentTarget.setPointerCapture(e.pointerId);
                            history.current.splice(index, Infinity, { size, feather, restore, points: [point(e)] });
                            paint(index + 1, false);
                        }}
                        onPointerMove={(e) => {
                            if (active.current !== e.pointerId) return;
                            history.current[index].points.push(point(e));
                            paint(index + 1, false);
                        }}
                        onLostPointerCapture={(e) => {
                            if (active.current !== e.pointerId) return;
                            setDrawing(false);
                            active.current = null;
                            paint(index + 1);
                        }}
                    />
                </div>
            </div>
            <fieldset disabled={busy} className="mai-column">
                <div className="flex gap-2">
                    <Button type={!restore ? "primary" : "default"} onClick={() => toggle(false)}>
                        {onMask ? "涂抹选区" : "擦除"}
                    </Button>
                    <Button type={restore ? "primary" : "default"} onClick={() => toggle(true)}>
                        恢复
                    </Button>
                </div>
                <label>
                    笔刷大小 · {size}%<input type="range" min="1" max="40" value={size} onChange={(e) => resize(+e.target.value)} />
                </label>
                <label>
                    羽化 · {feather}%<input type="range" value={feather} onChange={(e) => soften(+e.target.value)} />
                </label>
                <div className="flex gap-2">
                    <Button disabled={!index} onClick={() => paint(index - 1)}>
                        撤销
                    </Button>
                    <Button disabled={index >= history.current.length} onClick={() => paint(index + 1)}>
                        重做
                    </Button>
                    <Button disabled={!index} onClick={() => paint(0)}>
                        重置
                    </Button>
                </div>
                {save && (
                    <Button
                        loading={busy}
                        disabled={!index}
                        onClick={async () => {
                            setBusy(true);
                            try {
                                await save(canvas.current!.toDataURL());
                            } catch {
                                fail("保存失败，请重试");
                            } finally {
                                setBusy(false);
                            }
                        }}
                    >
                        保存为新节点
                    </Button>
                )}
                {error && <span role="alert">{error}</span>}
            </fieldset>
        </div>
    );
}
