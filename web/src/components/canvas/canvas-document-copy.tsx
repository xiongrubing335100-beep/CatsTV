import { App } from "antd";
import { Copy } from "lucide-react";
import { copyCanvasDocument } from "@/lib/canvas/canvas-text-document";

type Props = { getDocument: () => Parameters<typeof copyCanvasDocument>[0]; className?: string };

export function CanvasDocumentCopy({ getDocument, className }: Props) {
    const { message } = App.useApp();

    const copy = async () => {
        const doc = getDocument();
        if (!doc.content && !doc.richText) return message.warning("暂无可复制的正文");
        try {
            const result = await copyCanvasDocument(doc);
            message.success(result === "formatted" ? "已复制排版后的文档" : "已复制纯文本");
        } catch {
            message.error("复制失败，请选择正文后手动复制");
        }
    };

    return (
        <button type="button" className={className} title="复制全文，保留排版" aria-label="复制全文" data-tooltip="复制全文" onClick={() => void copy()}>
            <Copy />
        </button>
    );
}
