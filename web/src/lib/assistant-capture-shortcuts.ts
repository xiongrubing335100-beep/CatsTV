import { isApplePlatform } from "@/lib/keyboard-shortcuts";

export type AssistantCaptureAction = "screenshot" | "recording";

type ShortcutEvent = Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;

/**
 * Apple keeps the three-modifier capture chord. Windows/Linux use Ctrl+Alt so
 * the shortcut does not collide with browser Tab Search or hard reload.
 */
export function assistantCaptureShortcutLabel(action: AssistantCaptureAction, apple = isApplePlatform()): string {
    if (apple) return action === "screenshot" ? "⌃⇧⌘A" : "⌃⇧⌘R";
    return action === "screenshot" ? "Ctrl+Alt+A" : "Ctrl+Alt+R";
}

export function matchesAssistantCaptureShortcut(event: ShortcutEvent, apple = isApplePlatform()): boolean {
    return apple
        ? event.metaKey && event.ctrlKey && event.shiftKey && !event.altKey
        : event.ctrlKey && event.altKey && !event.metaKey && !event.shiftKey;
}
