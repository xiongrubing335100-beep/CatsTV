import { Button, Popconfirm } from "antd";
import { useRef, useState } from "react";
import { probeChannelModel, type ModelProbeKind } from "@/services/api/model-probe";
import type { ModelChannel } from "@/stores/use-config-store";
import { currentModelConnectionReceipt, useModelConnectionTests } from "@/stores/use-model-connection-tests";

const checks = [
    ["chat", "普通对话", "发送一条简短的文字消息"],
    ["vision", "看图", "识别随机色块，不上传画布素材"],
    ["tools", "工具调用", "校验函数名和参数，不执行工具"],
] as const;

export function ModelCapabilityChecks({ channel, model, protocol, disabled, onBusy }: {
    channel: ModelChannel; model: string; protocol: string; disabled: boolean; onBusy: (busy: boolean) => void;
}) {
    const { receipts, record } = useModelConnectionTests();
    const receipt = currentModelConnectionReceipt(receipts, channel, model);
    const [pending, setPending] = useState<ModelProbeKind>();
    const running = useRef(false);
    async function run(kind: ModelProbeKind) {
        if (disabled || running.current) return;
        running.current = true;
        setPending(kind);
        onBusy(true);
        try {
            record(channel, model, await probeChannelModel(channel, model, protocol, kind), kind);
        } catch (error) {
            record(channel, model, { success: false, detail: error instanceof Error ? error.message : "测试失败，请检查连接。" }, kind);
        } finally {
            running.current = false;
            setPending(undefined);
            onBusy(false);
        }
    }
    return <section aria-label="能力测试" className="space-y-2">
        <div className="text-xs font-medium">能力测试</div>
        <p className="text-xs leading-5 text-foreground/60">每项单独发出一次请求，可能计费。结果仅在本次启动期间保留。</p>
        {checks.map(([kind, title, hint]) => {
            const result = receipt?.checks[kind];
            return <div key={kind} className="flex items-center justify-between gap-3 rounded-lg bg-foreground/[.04] px-3 py-2">
                <div className="min-w-0 text-xs leading-5">
                    <strong>{title}</strong>
                    <span className={result?.success ? "ml-2 text-[var(--status-success)]" : "ml-2 text-foreground/60"}>{pending === kind ? "测试中" : !result ? "未测试" : result.success ? "通过" : "未通过"}</span>
                    <div role="status" className="text-foreground/65">{result?.detail || hint}</div>
                </div>
                <Popconfirm title={`测试${title}？`} description={`${hint}。将向服务商发送 1 次请求，可能产生费用。`}
                    okText="开始测试" cancelText="取消" disabled={disabled || !!pending} onConfirm={() => void run(kind)}>
                    <Button size="small" aria-label={`测试${title}`} loading={pending === kind} disabled={disabled || !!pending}>{result ? "重测" : "测试"}</Button>
                </Popconfirm>
            </div>;
        })}
    </section>;
}
