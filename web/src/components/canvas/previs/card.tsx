import { useEffect, useState } from "react";
import { ArrowUpRight, Boxes } from "lucide-react";
import type { CanvasNodeData } from "@/types/canvas";
import { resolveImageUrl } from "@/services/image-storage";
import styles from "./card.module.css";

export function PrevisCard({ node, readOnly, onOpen }: { node: CanvasNodeData; readOnly: boolean; onOpen: () => void }) {
    const project = node.metadata?.previs;
    const index = project?.revisions.findIndex(r => r.id === project.active) ?? -1;
    const active = project?.revisions[index];
    const key = active?.cover?.storageKey;
    const [cover, setCover] = useState<{ key: string; url: string }>();
    useEffect(() => {
        if (!key) return;
        let live = true;
        void resolveImageUrl(key, "", { renderable: true, cacheMiss: true })
            .then(url => { if (live && url) setCover({ key, url }); }).catch(() => {});
        return () => { live = false; };
    }, [key]);
    return (
        <div className={styles.card}>
            {cover && cover.key === key
                ? <img src={cover.url} alt="预演取景" draggable={false} />
                : <div className={styles.empty}>
                    <Boxes size={42} strokeWidth={1.25} />
                    <strong>AI 白模预演</strong>
                    <span>{active ? active.label : "连接剧本或在工作台内开始排演"}</span>
                </div>}
            {active && <div className={styles.badge}>{active.status === "pass" ? "复核通过" : active.status === "revise" ? "需要返修" : active.status === "unverified" ? "部分未检查" : "待复核"}</div>}
            <div className={styles.bar}>
                <span>{active ? "V" + (index + 1) + " · " + active.shots + " 镜 · " + Number(active.seconds.toFixed(2)) + "s" : "3D 预演工作台"}</span>
                {!readOnly && <button type="button" disabled={node.metadata?.locked} onMouseDown={e => e.stopPropagation()}
                    onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); onOpen(); }}>
                    打开工作台 <ArrowUpRight size={15} />
                </button>}
            </div>
        </div>
    );
}
