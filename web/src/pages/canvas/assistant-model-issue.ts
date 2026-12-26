import type { AssistantModelIssue } from "@/services/api/agent-assistant-turn";

const messages = new Map<string, [string, string]>([
    ["quota", ["API 额度不足", "请检查服务商余额或额度，或切换模型。"]],
    ["billing", ["API 计费受限", "请检查服务商的余额与计费状态。"]],
    ["auth", ["API 验证失败", "请在 API 接入中检查密钥与认证方式。"]],
    ["permission", ["API 拒绝访问", "请检查账号是否有该模型的使用权限。"]],
    ["model", ["找不到模型", "请核对模型 ID 和服务商开放的模型。"]],
    ["protocol", ["API 请求被拒绝", "请检查接口地址、协议和参数，并分别测试对话与工具调用。"]],
    ["context", ["对话超出模型长度限制", "请减少引用内容或新建会话。"]],
    ["tools", ["模型未接受工具调用", "请测试工具调用能力，或切换支持工具的模型。"]],
    ["rate_limited", ["请求过于频繁", "请稍后再试或切换模型。"]],
    ["timeout", ["模型响应超时", "请检查连接，确认已完成的操作后再继续。"]],
    ["network", ["无法连接模型服务", "请检查网络和接口地址。"]],
    ["provider_unavailable", ["模型服务暂时不可用", "请稍后再试或切换模型。"]],
]);

export function describeModelIssue(issue?: AssistantModelIssue) {
    const message = issue && messages.get(issue.kind);
    if (!message) return;
    const amount = /^\d{1,9}(?:\.\d{1,6})?$/;
    if (issue.kind === "quota" && issue.required && issue.available && amount.test(issue.required) && amount.test(issue.available)) {
        return { title: "API 积分不足", detail: `需要 ${issue.required} 积分，当前只有 ${issue.available} 积分。` };
    }
    return { title: message[0], detail: message[1] };
}
