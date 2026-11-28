import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { useSpeechRecognition } from "@/hooks/use-speech-recognition";
import { hasCanvasKeyboardHost } from "@/lib/canvas/canvas-keyboard-scope";

type State = "idle" | "listening" | "transcribing";

export function useCanvasAssistantDictation(scope: RefObject<HTMLElement | null>, enabled: boolean, allowEmptyEditor: boolean, onTranscript: (text: string) => void) {
    const speech = useSpeechRecognition();
    const [state, setState] = useState<State>("idle");
    const [notice, setNotice] = useState("");
    const current = useRef<State>("idle");
    const sequence = useRef(0);
    const held = useRef(false);
    const holdTimer = useRef<number | undefined>(undefined);
    const limitTimer = useRef<number | undefined>(undefined);
    const setPhase = (phase: State) => { current.current = phase; setState(phase); };
    const clearHold = () => { window.clearTimeout(holdTimer.current); holdTimer.current = undefined; };
    const cancel = () => {
        sequence.current += 1;
        clearHold();
        window.clearTimeout(limitTimer.current);
        held.current = false;
        speech.cancel();
        setPhase("idle");
    };
    const finish = async () => {
        if (current.current !== "listening") return;
        const attempt = sequence.current;
        setPhase("transcribing");
        window.clearTimeout(limitTimer.current);
        const text = (await speech.stop()).trim();
        if (attempt !== sequence.current) return;
        setPhase("idle");
        if (text) onTranscript(text);
        else setNotice("未识别到语音");
    };
    const start = () => {
        if (!enabled || current.current !== "idle") return;
        setNotice("");
        if (!speech.supported) { setNotice("当前浏览器不支持听写"); return; }
        try {
            sequence.current += 1;
            speech.start();
            setPhase("listening");
            limitTimer.current = window.setTimeout(() => void finish(), 60_000);
        } catch {
            setNotice("无法启动麦克风");
        }
    };
    const finishLatest = useEffectEvent(() => { void finish(); });
    const startLatest = useEffectEvent(start);
    const cancelLatest = useEffectEvent(cancel);
    const canHoldInEditor = useEffectEvent((target: Element) =>
        allowEmptyEditor && speech.supported && Boolean(target.closest(".canvas-assistant-launcher-input")));
    const showSpeechError = useEffectEvent((message: string) => {
        if (current.current === "idle") return;
        cancel();
        setNotice(message);
    });
    useEffect(() => { if (speech.error) showSpeechError(speech.error.message); }, [speech.error]);
    useEffect(() => {
        if (!enabled) { cancelLatest(); return; }
        const down = (event: KeyboardEvent) => {
            if (event.key === "Escape" && (held.current || current.current !== "idle")) {
                event.stopPropagation();
                event.preventDefault();
                cancelLatest();
                return;
            }
            if (event.code !== "Space" || event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || hasCanvasKeyboardHost()) return;
            const target = event.target;
            const emptyEditor = target instanceof Element && canHoldInEditor(target);
            if (target instanceof Element && target !== document.body && target !== document.documentElement &&
                (!scope.current?.contains(target) || (!emptyEditor && target.closest("input,textarea,select,button,[contenteditable],[role='menu'],[data-canvas-keyboard-scope]")))) return;
            if (emptyEditor) event.preventDefault();
            if (event.repeat) return;
            if (current.current !== "idle") return;
            held.current = true;
            holdTimer.current = window.setTimeout(() => {
                holdTimer.current = undefined;
                startLatest();
            }, 280);
        };
        const up = (event: KeyboardEvent) => {
            if (event.code !== "Space" || !held.current) return;
            held.current = false;
            clearHold();
            finishLatest();
        };
        const pointer = (event: PointerEvent) => {
            if (held.current && event.target instanceof Element && event.target.closest("[data-canvas-viewport]")) cancelLatest();
        };
        const blur = () => cancelLatest();
        window.addEventListener("keydown", down, true);
        window.addEventListener("keyup", up, true);
        window.addEventListener("pointerdown", pointer, true);
        window.addEventListener("blur", blur);
        return () => {
            sequence.current += 1;
            held.current = false;
            clearHold();
            window.clearTimeout(limitTimer.current);
            speech.cancel();
            window.removeEventListener("keydown", down, true);
            window.removeEventListener("keyup", up, true);
            window.removeEventListener("pointerdown", pointer, true);
            window.removeEventListener("blur", blur);
        };
    }, [enabled, scope, speech.cancel]);

    return { state, notice, supported: speech.supported, cancel, toggle: state === "listening" ? finish : start };
}
