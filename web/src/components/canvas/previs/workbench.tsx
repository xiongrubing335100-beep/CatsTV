import { SuperAgentAvatar } from "@/pages/canvas/super-agent-avatar";
import { decide, direct } from "./agent";
import { apply, engine } from "./live";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, SlidersHorizontal, Boxes, ChevronLeft, Download, Lock, Save, Upload, X } from "lucide-react";
import { resolveEmbeddedAssetUrl } from "@/lib/embedded-runtime";
import { AppModal } from "@/components/ui/product/app-modal";
import { adjustPrevisCamera, previsInputs } from "@/lib/canvas/previs-project";
import { usePrevisModels, type Change } from "./workflow";
import { StudioSession, type Published, type SessionOptions, type Studio } from "./session";
import { Production, owners } from "./production";
import { exportPrevisDrafts } from "./outputs";
import styles from "./workbench.module.css";

const tabs = ["排演", "复核与返修", "输出"] as const;
const formats = ["16:9", "9:16", "2.39:1", "1.85:1", "4:3"];
const items = [
    ["previs", "整场预演视频"], ["clips", "逐镜无字幕视频"], ["frames", "分镜图与总览"],
    ["views", "场景四视图"], ["overview", "场景微缩图"], ["script", "分镜脚本与字幕"],
];
const status = { pass: "复核通过", unverified: "有项目尚未检查", revise: "需要返修" };
const editorUrl = window.location.protocol === "file:"
    ? new URL("previs-studio/studio.html", window.document.baseURI).href
    : resolveEmbeddedAssetUrl("/previs-studio/studio.html");
const reason = (error: unknown) => (error as Error)?.message || String(error);

export default function PrevisWorkbench(props: SessionOptions) {
    const { node, document, onClose } = props;
    const inputs = previsInputs(node, document.nodesRef.current, document.connectionsRef.current);
    const original = node.metadata?.previs;
    const saved = original?.revisions.find(r => r.id === original.active);
    const [script, setScript] = useState(saved?.script || inputs.script);
    const [format, setFormat] = useState(saved?.format || "16:9");
    const [duration, setDuration] = useState("");
    const [direction, setDirection] = useState("");
    const [automatic, setAutomatic] = useState(false);
    const [look, setLook] = useState("");
    const [scope, setScope] = useState<Change["scope"]>("camera");
    const [target, setTarget] = useState(0);
    const [fix, setFix] = useState("");
    const [tab, setTab] = useState<typeof tabs[number]>("排演");
    const [sidebar, setSidebar] = useState(false);
    const [prompt, setPrompt] = useState(props.request?.node === node.id && props.request.canvas === props.canvasId ? props.request.text : "");
    const [history, setHistory] = useState(false);
    const consumed = useRef<string | undefined>(undefined);
    const frameRef = useRef<HTMLIFrameElement>(null);
    const [published, setPublished] = useState<Published>();
    const [ready, setReady] = useState(false);
    const [preview, setPreview] = useState("");
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("正在载入三维编辑器…");
    const [error, setError] = useState("");
    const [selection, setSelection] = useState(["frames", "script", "previs"]);
    const [resolution, setResolution] = useState(1280);
    const { models, visionModels, defaultModel, defaultVisionModel, loading } = usePrevisModels();
    const [language, setLanguage] = useState<string>();
    const [vision, setVision] = useState<string>();
    const model = models.find(m => m.value === language)?.value || defaultModel;
    const visionModel = vision === "" ? "" : visionModels.find(m => m.value === vision)?.value || defaultVisionModel;
    const session = useRef<StudioSession | null>(null);
    const task = useRef<AbortController | null>(null);
    const draft = useRef(script);
    const initialScript = useRef(script);
    const importFile = useRef<HTMLInputElement>(null);
    const { project, current, work } = published || {};
    const review = work?.review;
    const shots = work?.prepared?.plan.shots || [];
    const locked = current?.locked || [];
    const isLocked = target !== 0 && locked.includes(target);

    function updateScript(value: string) { draft.current = value; setScript(value); }
    useEffect(() => () => {
        task.current?.abort();
        session.current?.dispose();
        session.current = null;
    }, []);

    async function close(fromEditor = false) {
        if (task.current) return;
        const s = session.current;
        if (s && !s.disposed && (ready || fromEditor)) {
            try {
                setBusy(true);
                // A script entered before the first rehearsal is also user work.
                await s.checkpoint(draft.current === initialScript.current || !draft.current.trim());
                await s.opts.onFlush();
            } catch (e) {
                setBusy(false);
                setError(reason(e));
                return;
            }
        }
        onClose();
    }

    async function init(frame: HTMLIFrameElement) {
        setReady(false);
        try {
            const studio = (frame.contentWindow as (Window & {catstvStudio?: Studio}) | null)?.catstvStudio;
            if (!studio) throw new Error("三维编辑器加载失败，请检查本机安装文件");
            const s = new StudioSession(studio, props, {
                preview: setPreview, publish: setPublished, script: () => draft.current, progress: setMessage, close: () => void close(true),
            });
            session.current = s;
            await s.start();
            setReady(true);
            setMessage("");
        } catch (e) {
            session.current?.dispose();
            session.current = null;
            setError(reason(e));
        }
    }

    async function run(action: (job: Production, s: StudioSession) => Promise<void>) {
        const s = session.current;
        if (!s || !ready || task.current) return;
        const ac = new AbortController();
        task.current = ac;
        setBusy(true);
        setError("");
        setPreview("");
        setMessage("处理中…");
        const job = new Production(s, { script, format, duration: duration ? Number(duration) : undefined, style: look,
            model, visionModel, inputs, direction, automatic }, ac.signal);
        try {
            await action(job, s);
            await s.opts.onFlush();
        } catch (e) {
            setMessage(ac.signal.aborted ? "已取消" : "");
            if (!ac.signal.aborted) setError(reason(e));
        } finally {
            setBusy(false);
            task.current = null;
        }
    }

    function generate(local: boolean) {
        void run(async job => {
            await job.generate(local);
            setTarget(0);
            setTab("复核与返修");
        });
    }

    function shiftCamera(direction: "in" | "out") {
        void run(async (job, s) => {
            await s.checkpoint();
            if (!s.work) throw new Error("请先复核当前版本");
            const next = adjustPrevisCamera(s.work, target, locked, direction);
            const label = "第 " + target + " 镜 · " + (direction === "out" ? "机位拉远" : "机位推近");
            const document = await apply(s.studio, s.work.document, next.document, label, job.signal);
            s.save({ ...next, document }, label, locked);
            await job.inspect(false, false, true);
            await s.studio.seek(target);
        });
    }

    function save() {
        void run(async (_, s) => { await s.checkpoint(); setMessage("已保存到画布"); });
    }

    function loadVersion(id: string) {
        void run(async (_, s) => {
            await s.checkpoint(true);
            await s.restore(id);
            updateScript(s.current?.script ?? "");
            setFormat(s.current?.format ?? "16:9");
            setTarget(0);
            setMessage("已切换到所选版本");
        });
    }

    async function sendDrafts(job: Production, s: StudioSession, local: boolean) {
        await job.inspect(true, false, local);
        const n = await exportPrevisDrafts(s.outputs(), job.signal);
        setMessage((local ? "本地规则" : "AI") + " · 已回传 " + n + " 个节点，未提交视频生成");
    }

    const disabled = busy || !ready;
    const exchanges = project?.conversation ?? [];
    const intent = direct((props.request?.text ?? prompt).trim(), !!current?.shots);
    const waiting = loading && !model && (!intent || !["lock", "play", "local", "export", "reply"].includes(intent.op) && !intent.zoom);
    function ask(raw: string, request?: SessionOptions["request"]) {
        const text = raw.trim();
        if (!text || disabled || task.current) return;
        setHistory(false);
        setPrompt(text);
        void run(async (job, s) => {
            setMessage("Super Agent 正在安排预演…");
            const action = await decide(job, text, exchanges);
            job.signal.throwIfAborted();
            const selected = action.shots ?? [];
            if (selected.some(n => n < 1 || n > (s.current?.shots ?? 0))) throw new Error("请检查镜号，当前共 " + (s.current?.shots ?? 0) + " 镜");
            let reply = "";
            if (action.op === "reply") {
                reply = action.answer || "请补充希望调整的镜头或动作。";
            } else if (action.op === "export") {
                if (!s.current?.shots || !action.output) throw new Error("请先完成排演");
                await s.checkpoint();
                await s.studio.export([action.output], resolution, job.signal);
                reply = "已完成回传检查 · " + text;
            } else if (action.op === "play") {
                const result = await s.studio.live.run({op:"editorPlayback", args:{action:"preview"}});
                if (result.ok === false || result.error) throw new Error(result.error || "请先生成预演");
                reply = "已进入预览";
            } else if (action.op === "generate" || action.op === "local") {
                const local = action.op === "local";
                const source = text.replace(/^白模预演[，：: ]+/, "").replace(/^(?:使用|用|按)?本地规则排演[：:，, ]*/, "").trim();
                const nextScript = local && source ? source : script.trim() || source;
                if (!nextScript || /^(?:生成|制作|开始|创建)?(?:AI )?白模预演$/.test(nextScript)) throw new Error("说一段剧情，或在画布连接剧本后再排演。");
                if (!local && !model) throw new Error("请先连接 Super Agent 的对话模型，或输入「本地规则排演」和剧本。");
                const ratio = formats.find(f => text.includes(f)) || action.format || (/竖屏/.test(text) ? "9:16" : /横屏/.test(text) ? "16:9" : format);
                const seconds = text.match(/(?:总时长|时长|全片|做一段|制作一段)\s*(\d+)\s*秒/);
                const length = seconds ? Number(seconds[1]) : job.settings.duration;
                const plan = new Production(s, { ...job.settings, format:ratio, duration:length, script:nextScript,
                    direction:[direction, script.trim() ? text : ""].filter(Boolean).join("\n"), automatic:automatic || /并自动返修/.test(text) }, job.signal);
                updateScript(nextScript);
                setFormat(ratio);
                await plan.generate(local);
                setTarget(0);
                reply = (local ? "本地规则排演" : "排演完成") + " · " + s.current?.shots + " 镜";
            } else {
                await s.checkpoint(true);
                if (!s.current?.shots) throw new Error("请先提供剧本或故事，生成预演后就能调整镜头。");
                const shot = selected[0];
                if (action.op === "lock") {
                    if (s.current.locked.includes(shot) !== !action.unlock) s.toggleLock(shot);
                    reply = "第 " + shot + " 镜已" + (action.unlock ? "解锁" : "锁定");
                } else if (action.op === "inspect" || action.op === "repair") {
                    await job.inspect(false, action.op === "repair");
                    reply = "复核完成";
                } else {
                    if (selected.some(n => s.current!.locked.includes(n))) throw new Error("所选镜头已锁定，请先解锁");
                    if (action.zoom && s.work && !s.work.prepared) await job.inspect(false, false, true);
                    if (action.zoom && s.work) {
                        const next = adjustPrevisCamera(s.work, shot, s.current.locked, action.zoom);
                        const document = await apply(s.studio, s.work.document, next.document, text, job.signal);
                        s.save({ ...next, document }, text, s.current.locked);
                    } else {
                        await job.revise({scope:action.op, shots:selected, direction:text});
                    }
                    await job.inspect(false, false, !!action.zoom);
                    if (shot) await s.studio.seek(shot);
                    reply = "已调整" + (selected.length ? "第 " + selected.join("、") + " 镜" : "预演");
                }
            }
            const check = s.work?.review;
            if (check && !["reply","play","lock","export"].includes(action.op)) {
                reply += " · " + status[check.status];
                if (check.issues.length) reply += " · 第 " + check.issues[0].shot + " 镜 " + check.issues[0].problem;
            }
            s.record(text, reply, request);
            setMessage("");
            setPrompt("");
            if (action.op === "reply") setHistory(true);
        });
    }
    useEffect(() => {
        const request = props.request;
        if (!request) return;
        props.onProgress?.(error || message || (waiting ? "正在连接模型…" : "正在处理白模指令…"));
        if (!busy && ((!ready && error) || consumed.current === request.id)) props.onSettled?.();
    }, [props.request, props.onProgress, props.onSettled, ready, busy, waiting, message, error]);
    useEffect(() => {
        const request = props.request;
        if (disabled || waiting || !request || consumed.current === request.id || request.node !== node.id || request.canvas !== props.canvasId) return;
        consumed.current = request.id;
        ask(request.text, request);
    }, [disabled, waiting, props.request, props.canvasId, node.id, prompt, ask]);
    useEffect(() => {
        const doc = frameRef.current?.contentDocument;
        if (ready && doc) doc.documentElement.classList.toggle("agent-view", !sidebar && !props.docked);
    }, [ready, sidebar, props.docked]);
    const content = (
            <div className={styles.root} data-docked={props.docked || undefined} data-canvas-keyboard-scope="" data-previs-studio="">
                <header className={styles.top}>
                    <SuperAgentAvatar size={27} working={busy}/>
                    <strong>AI 白模预演</strong>
                    {ready && sidebar && <b>{engine.replace(/\s+P\d+$/, "")}</b>}
                    {sidebar && current && <select aria-label="工程版本" value={current.id} disabled={disabled} onChange={e => loadVersion(e.target.value)}>
                        {project?.revisions.map((r, i) => <option key={r.id} value={r.id}>V{i + 1} · {r.label} · {r.shots} 镜</option>)}
                    </select>}
                    <span role="status" title={message}>{message}</span>
                    {busy && task.current && <button onClick={() => task.current?.abort()}>取消</button>}
                    {!sidebar && !!current?.shots && <button disabled={disabled} onClick={() => ask("播放预演")}>播放预演</button>}
                    <button aria-pressed={sidebar} onClick={() => setSidebar(!sidebar)}><SlidersHorizontal size={15}/>{props.docked ? (sidebar ? "收起设置" : "工程设置") : sidebar ? "返回对话" : "手动编辑"}</button>
                    {sidebar && <button onClick={save} disabled={disabled}><Save size={15}/>保存</button>}
                    <button disabled={disabled} className={styles.primary} onClick={() => { setTab("输出"); setSidebar(true); }}><Download size={15}/>导出到画布</button>
                    <button disabled={busy} aria-label="关闭白模预演" onClick={() => void close()}><X size={18}/></button>
                </header>
                {error && <div className={styles.error} role="alert">{error}<button onClick={() => setError("")}><X size={14}/></button></div>}
                <div className={styles.body}>
                    <aside hidden={!sidebar}>
                        <nav>{tabs.map(t => <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>)}</nav>
                        {busy && preview && <img src={preview} alt="白模现场取帧" style={{ width: "100%", maxHeight: 160, objectFit: "contain" }}/>}
                        <fieldset disabled={disabled}>
                            {tab === "排演" && <>
                                <div className={styles.row}>
                                    <strong>剧本</strong>
                                    <button onClick={() => importFile.current?.click()}><Upload size={13}/>导入工程</button>
                                    <input hidden type="file" aria-label="导入白模工程" accept=".json" ref={importFile} onChange={event => {
                                        const file = event.target.files?.[0];
                                        event.target.value = "";
                                        if (file) void run(async (job, s) => {
                                            await job.load(file);
                                            setFormat(s.current?.format || "16:9");
                                            setTarget(0);
                                        });
                                    }}/>
                                </div>
                                <textarea aria-label="预演剧本" rows={8} value={script} onChange={e => updateScript(e.target.value)}
                                    placeholder={"粘贴剧本，或连接画布中的文本、分镜和参考图。\n\n用角色名和冒号标注对白。"} />
                                {inputs.inputs.length > 0 && <div className={styles.block}>
                                    <span>上游 · {inputs.inputs.length} 项</span>
                                    <p>{inputs.inputs.map(n => n.title).join("、")}</p>
                                    {inputs.script && script !== inputs.script && <button onClick={() => updateScript(inputs.script)}>使用上游最新剧本</button>}
                                </div>}
                                <div className={styles.pair}>
                                    <label>画幅<select aria-label="预演画幅" value={format} onChange={e => setFormat(e.target.value)}>{formats.map(f => <option key={f}>{f}</option>)}</select></label>
                                    <label>目标秒数<input type="number" min="0.3" max="3600" step="0.1" placeholder="自动" value={duration} onChange={e => setDuration(e.target.value)}/></label>
                                </div>
                                <label>导演要求<textarea value={direction} rows={2} onChange={e => setDirection(e.target.value)} placeholder="场景、角色、道具或运镜偏好"/></label>
                                <div className={styles.block}>
                                    <label>规划模型<select aria-label="规划模型" value={model} onChange={e => setLanguage(e.target.value)}>
                                        {!model && <option value="">{loading ? "正在读取本机模型…" : "暂无可用语言模型"}</option>}
                                        {models.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                                    </select></label>
                                    <label>视觉复核<select aria-label="视觉复核" value={visionModel} onChange={e => setVision(e.target.value)}>
                                        <option value="">仅几何检查</option>
                                        {visionModels.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                                    </select></label>
                                    <label className={styles.check}><input type="checkbox" disabled={!model} checked={automatic} onChange={e => setAutomatic(e.target.checked)}/>AI 自动返修，最多 2 轮</label>
                                </div>
                                <button className={styles.primary} disabled={!script.trim() || !model || Boolean(locked.length)} onClick={() => generate(false)}><Boxes size={16}/>生成预演</button>
                                <button disabled={!script.trim() || Boolean(locked.length)} onClick={() => generate(true)}>本地规则排演</button>
                                <p>{locked.length ? "已有锁定镜头，请在复核中局部返修。" : !model ? "连接本机对话渠道或启用 API 模型即可使用 AI 排演。可先用本地规则按对白节奏排演，或导入工程。" : "AI 排演将使用所选模型及连接的参考素材。本地规则按对白节奏排演，不调用模型。"}</p>
                            </>}
                            {tab === "复核与返修" && <>
                                <button className={styles.primary} onClick={() => void run(job => job.inspect(false, automatic))}>渲染并复核</button>
                                <p>{visionModel ? "使用实际抽帧和几何测量复核" : "仅几何检查，视觉复核尚未启用"}{automatic && model ? " · 最多自动返修两轮" : ""}</p>
                                <div className={styles.block}>
                                    <strong>{review ? status[review.status] : "尚未检查"}</strong>
                                    {!!work?.sampled && <details>
                                        <summary>已取样 {work.sampled} 帧 · {current?.shots} 镜</summary>
                                        <p>抽查每镜首、中、末帧和运镜路径的极值位置。通过投影和视线测量检查头部可见性。未确认的脚部支撑列在尚未检查中。</p>
                                    </details>}
                                    {review?.issues.map((issue, i) =>
                                        <button className={styles.issue} key={i} onClick={() => {
                                            setTarget(issue.shot);
                                            setScope(issue.owner === "acting-director" ? "acting" : issue.owner === "scene-designer" ? "scene" : issue.owner === "cinematography" ? "camera" : "plan");
                                            setFix(issue.problem + " " + issue.fix);
                                            void run(async (_, s) => { await s.studio.seek(issue.shot, issue.frame); setMessage("定位到第 " + issue.frame + " 帧"); });
                                        }}>
                                            <b>{issue.shot} 镜 · {issue.frame} 帧 · {owners[issue.owner]}</b>
                                            {issue.problem}<small>{issue.fix}</small>
                                        </button>)}
                                    {!!review?.unchecked.length && <details><summary>尚未检查 · {review.unchecked.length}</summary>
                                        {review.unchecked.map((item, i) => <p key={i}>{item}</p>)}</details>}
                                    {!!work?.notes.length && <details><summary>排演说明</summary>{work.notes.map((item, i) => <p key={i}>{item}</p>)}</details>}
                                </div>
                                <strong>镜头与锁定</strong>
                                {shots.map((shot, i) => <div key={i} className={styles.shot}>
                                    <button aria-pressed={target === i + 1} onClick={() => {
                                        setTarget(i + 1);
                                        void run(async (_, s) => { await s.studio.seek(i + 1); setMessage(""); });
                                    }}>{i + 1} · {shot.size} · {shot.move} · {shot.seconds}s</button>
                                    <button aria-pressed={locked.includes(i + 1)} aria-label={(locked.includes(i + 1) ? "解锁" : "锁定") + "第" + (i + 1) + "镜"}
                                        onClick={() => void run(async (_, s) => { s.toggleLock(i + 1); setMessage("已更新锁定"); })}><Lock size={14}/></button>
                                </div>)}
                                <div className={styles.pair}>
                                    <select aria-label="返修范围" value={target} onChange={e => setTarget(Number(e.target.value))}>
                                        <option value={0}>全部未锁定</option>
                                        {shots.map((_, i) => <option key={i} value={i + 1}>第 {i + 1} 镜</option>)}
                                    </select>
                                    <select aria-label="专业分工" value={scope} onChange={e => setScope(e.target.value as Change["scope"])}>
                                        <option value="camera">摄影指导</option><option value="acting">表演导演</option><option value="scene">场景设计师</option><option value="plan">总导演</option>
                                    </select>
                                </div>
                                {!!target && <div className={styles.pair}>
                                    <button disabled={isLocked} onClick={() => shiftCamera("in")}>机位推近</button>
                                    <button disabled={isLocked} onClick={() => shiftCamera("out")}>机位拉远</button>
                                </div>}
                                <textarea rows={3} aria-label="返修要求" value={fix} onChange={e => setFix(e.target.value)} placeholder="例如把机位拉远，保留台词和切点"/>
                                <button disabled={!model || isLocked || !shots.length || !fix.trim()} onClick={() => void run(async (job, s) => {
                                    await s.checkpoint();
                                    await job.revise({ scope, shots: target ? [target] : [], direction: fix });
                                    await job.inspect();
                                })}>重新生成并复核</button>
                                <p>{!model ? "AI 返修需要可用的语言模型。" : "已锁定的镜头不参与 AI 返修。"}可直接在右侧手动调整，再保存和复核。</p>
                            </>}
                            {tab === "输出" && <>
                                <strong>回传到当前画布</strong>
                                <div className={styles.block}>
                                    {items.map(([id, label]) => <label key={id} className={styles.check}>
                                        <input type="checkbox" checked={selection.includes(id)} onChange={e => setSelection(e.target.checked ? [...selection, id] : selection.filter(i => i !== id))}/>{label}
                                    </label>)}
                                    <select aria-label="导出长边" value={resolution} onChange={e => setResolution(Number(e.target.value))}>
                                        <option value={1280}>长边 1280 px</option><option value={1920}>长边 1920 px</option>
                                    </select>
                                </div>
                                <button className={styles.primary} disabled={!selection.length} onClick={() => void run(async (job, s) => {
                                    await s.checkpoint();
                                    setMessage("渲染并回传中…");
                                    await s.studio.export(selection, resolution, job.signal);
                                })}>回传所选内容</button>
                                <strong>正式视频草稿</strong>
                                <textarea aria-label="视频风格" rows={3} placeholder="输入正式视频的风格和连续性要求" value={look} onChange={e => setLook(e.target.value)}/>
                                <button disabled={!model} onClick={() => void run((job, s) => sendDrafts(job, s, false))}>AI 编写并回传视频草稿</button>
                                <button onClick={() => void run((job, s) => sendDrafts(job, s, true))}>按本地规则创建视频草稿</button>
                                <p>先回传分镜图或无字幕片段，草稿会按镜号关联素材。正式生成需要在视频节点中手动发起。</p>
                                {work?.drafts && <strong>{work.drafts.source === "local" ? "本地规则草稿" : "AI 视频草稿"}</strong>}
                                {work?.drafts?.shots.map(shot => <details key={shot.shot}><summary>第 {shot.shot} 镜 · 提示词</summary><p>{shot.prompt}</p></details>)}
                                <button onClick={() => setTab("复核与返修")}><ChevronLeft size={14}/>查看复核结果</button>
                            </>}
                        </fieldset>
                    </aside>
                    <iframe ref={frameRef} title="白模三维编辑器" src={editorUrl + "?engine=p1"} onLoad={event => void init(event.currentTarget)} style={{ pointerEvents: busy ? "none" : undefined }} />
                </div>
                {!props.docked && !sidebar && <div className={styles.agent}>
                    {history && <div className={styles.history}>{exchanges.slice().reverse().map((turn,i) => <div key={i}><p>{turn.text}</p>{turn.reply}</div>)}</div>}
                    <div className={styles.summary}>
                        <b>Super Agent</b>
                        <span>{waiting && prompt ? "正在连接对话模型…" : exchanges.at(-1)?.reply || (current?.shots ? current.shots + " 镜 · 可以直接说要调整哪里" : script ? "已读取剧本，告诉我想怎么拍" : "描述剧情，我来安排场景、表演和机位")}</span>
                        {!!exchanges.length && <button onClick={() => setHistory(!history)}>{history ? "收起" : "对话记录"}</button>}
                    </div>
                    <div className={styles.composer}>
                        <textarea aria-label="给 Super Agent 的预演指令" disabled={busy} value={prompt} rows={2}
                            placeholder={current?.shots ? "比如，第二镜推近，保留演员走位" : "粘贴剧本，或描述你想看的画面…"}
                            onChange={e => setPrompt(e.target.value)}
                            onKeyDown={e => { if (!waiting && e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(prompt); } }}/>
                        <button className={styles.primary} aria-label="发送预演指令" disabled={disabled || waiting || !prompt.trim()} onClick={() => ask(prompt)}><ArrowUp size={19}/></button>
                    </div>
                </div>}
            </div>
    );
    if (props.docked) return content;
    return <AppModal open flush footer={null} closable={false} mask={{ closable: false }} keyboard={false} width="98vw"
        style={{ maxWidth: "98vw" }} onCancel={() => void close()}>{content}</AppModal>;
}
