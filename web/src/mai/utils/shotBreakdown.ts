/** qiaodomayi 逐帧拉片 schema：分镜 / 动态 / 音乐，供画布「逐帧拉片」节点使用。 */

export type ShotBreakdownDimKey = 'storyboard' | 'cameraMoves' | 'musicRef';

export type ShotBreakdownDims = {
    storyboard: boolean;
    cameraMoves: boolean;
    musicRef: boolean;
};

export type ShotTime = {
    startSec: number;
    endSec: number;
    tcStart: string;
    tcEnd: string;
};

export type ShotBreakdownStoryboardItem = {
    shotNo: number;
    shotTime: ShotTime;
    keyframeAtSec: number;
    scene: string;
    content: string;
    shotSize: string;
    camera: string;
    lighting: string;
    artStyle: string;
    transition: string;
    promptZh: string;
    promptEn: string;
};

export type ShotBreakdownCameraMoveItem = {
    shotNo: number;
    shotTime: ShotTime;
    cameraMove: string;
    moveSpeed: 'slow' | 'medium' | 'fast' | string;
    subjectAction: string;
    intention: string;
    parallaxDepth?: string;
};

export type ShotBreakdownMusicRef = {
    overall: {
        mood: string;
        bpmHint: string;
        genre: string;
        instruments: string[];
    };
    segments: Array<{ time: ShotTime; desc: string }>;
    sfx: Array<{ atSec: number; desc: string }>;
};

export type ShotBreakdownResult = {
    meta: {
        videoName: string;
        durationSec: number;
        fps: number;
        dimsUsed: ShotBreakdownDims;
        engine: 'vlm' | 'mock';
        model?: string;
        createdAt: string;
    };
    storyboard: ShotBreakdownStoryboardItem[];
    cameraMoves: ShotBreakdownCameraMoveItem[];
    musicRef: ShotBreakdownMusicRef | null;
};

export const DEFAULT_SHOT_BREAKDOWN_DIMS: ShotBreakdownDims = {
    storyboard: true,
    cameraMoves: true,
    musicRef: true,
};

export const SHOT_BREAKDOWN_DIM_LABELS: Array<{ key: ShotBreakdownDimKey; label: string }> = [
    { key: 'storyboard', label: '分镜' },
    { key: 'cameraMoves', label: '动态' },
    { key: 'musicRef', label: '音乐' },
];

export function readShotBreakdownDims(settings: Record<string, unknown> | undefined): ShotBreakdownDims {
    const raw = settings?.shotBreakdownDims;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_SHOT_BREAKDOWN_DIMS };
    const obj = raw as Record<string, unknown>;
    const dims: ShotBreakdownDims = {
        storyboard: obj.storyboard !== false,
        cameraMoves: obj.cameraMoves !== false,
        musicRef: obj.musicRef !== false,
    };
    if (!dims.storyboard && !dims.cameraMoves && !dims.musicRef) return { ...DEFAULT_SHOT_BREAKDOWN_DIMS };
    return dims;
}

export function anyShotBreakdownDim(dims: ShotBreakdownDims): boolean {
    return Boolean(dims.storyboard || dims.cameraMoves || dims.musicRef);
}

export function fmtShotTimecode(sec: number): string {
    const clamped = Math.max(0, Number.isFinite(sec) ? sec : 0);
    const msTotal = Math.round(clamped * 1000);
    const ms = msTotal % 1000;
    const t = Math.floor(msTotal / 1000);
    const pad = (n: number, w = 2) => String(n).padStart(w, '0');
    return `${pad(Math.floor(t / 3600))}:${pad(Math.floor((t % 3600) / 60))}:${pad(t % 60)}.${pad(ms, 3)}`;
}

export function fmtShotDuration(sec: number): string {
    if (!Number.isFinite(sec) || sec <= 0) return '--';
    return `${Math.round(sec * 10) / 10}s`;
}

export function padShotNo(n: number): string {
    const v = Math.max(1, Math.round(Number.isFinite(n) ? n : 1));
    return String(v).padStart(2, '0');
}

/** 拉片动态卡写入的播放切片；无切片时 inactive，避免误裁普通视频。 */
export function readShotBreakdownClipWindow(
    settings: Record<string, unknown> | undefined,
): { start: number; end: number | null; active: boolean } {
    const startRaw = Number(settings?.shotBreakdownClipStart);
    const endRaw = Number(settings?.shotBreakdownClipEnd);
    const start = Number.isFinite(startRaw) ? Math.max(0, startRaw) : 0;
    const end = Number.isFinite(endRaw) && endRaw > start + 0.05 ? endRaw : null;
    return { start, end, active: start > 0.02 || end != null };
}

/** 预览条：00:11 */
export function fmtClockMmSs(sec: number): string {
    if (!Number.isFinite(sec) || sec < 0) return '--:--';
    const t = Math.round(sec);
    const mm = String(Math.floor(t / 60)).padStart(2, '0');
    const ss = String(t % 60).padStart(2, '0');
    return `${mm}:${ss}`;
}

const CLIMAX_ACTION_RE = /飞吻|亲吻|吻|收尾|结束|递出|递袋|亮出|拿出|送出|打开盒|展示商品/;
const ESTABLISH_ACTION_RE = /走入|入场|登场|站定|建立人物/;

/**
 * 代表帧必须对上镜头标签：飞吻/递出等收尾动作取镜头末段完成态，
 * 入场建立取可读首帧。禁止用整段中点（会抽到提袋/比心而不是飞吻）。
 */
export function resolveShotKeyframeAtSec(opts: {
    startSec: number;
    endSec: number;
    keyframeAtSec?: number;
    content?: string;
    scene?: string;
    shotSize?: string;
    promptZh?: string;
    isLastShot?: boolean;
}): number {
    const start = Number.isFinite(opts.startSec) ? Math.max(0, opts.startSec) : 0;
    const end = Number.isFinite(opts.endSec) && opts.endSec > start + 0.05 ? opts.endSec : start + 0.4;
    const dur = Math.max(0.2, end - start);
    const lo = start + Math.min(0.04, dur * 0.08);
    const hi = Math.max(lo + 0.02, end - Math.min(0.08, dur * 0.1));
    const clamp = (t: number) => Math.round(Math.min(hi, Math.max(lo, t)) * 100) / 100;

    const text = `${opts.content || ''} ${opts.scene || ''} ${opts.promptZh || ''} ${opts.shotSize || ''}`;
    const provided = Number(opts.keyframeAtSec);
    const hasProvided = Number.isFinite(provided) && provided >= start - 0.05 && provided <= end + 0.05;
    const mid = (start + end) / 2;
    const looksLikeDefaultMid = hasProvided && Math.abs(provided - mid) <= Math.max(0.12, dur * 0.12);
    const isClimax = CLIMAX_ACTION_RE.test(text) || (Boolean(opts.isLastShot) && /飞吻|收尾|结束/.test(text));

    if (isClimax) {
        const climaxT = start + dur * 0.88;
        if (!hasProvided || looksLikeDefaultMid || provided < start + dur * 0.55) {
            return clamp(climaxT);
        }
        return clamp(provided);
    }
    if (ESTABLISH_ACTION_RE.test(text) || /全景|远景/.test(opts.shotSize || '')) {
        if (hasProvided && !looksLikeDefaultMid) return clamp(provided);
        return clamp(start + Math.min(0.12, dur * 0.15));
    }
    if (hasProvided && !looksLikeDefaultMid) return clamp(provided);
    return clamp(start + Math.min(0.1, dur * 0.12));
}

function extractFirstBalancedJsonObject(text: string): string | null {
    const start = text.indexOf('{');
    if (start < 0) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (ch === '\\') {
                escaped = true;
            } else if (ch === '"') {
                inString = false;
            }
            continue;
        }
        if (ch === '"') {
            inString = true;
        } else if (ch === '{') {
            depth++;
        } else if (ch === '}') {
            depth--;
            if (depth === 0) return text.slice(start, i + 1).trim();
        }
    }
    return null;
}

export function extractJsonObjectText(text: string): string {
    let jsonStr = String(text || '').trim();
    if (jsonStr.startsWith('```')) {
        jsonStr = jsonStr.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    }
    const balanced = extractFirstBalancedJsonObject(jsonStr);
    if (balanced) return balanced;
    const match = jsonStr.match(/\{[\s\S]*\}/);
    return (match ? match[0] : jsonStr).trim();
}

function asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

function asString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
}

function asNumber(value: unknown, fallback = 0): number {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function asStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.map((item) => asString(item)).filter(Boolean);
}

function parseTimecodeToSec(tc: string): number {
    const s = String(tc || '').trim();
    if (!s) return Number.NaN;
    const parts = s.split(':').map((p) => Number(p));
    if (parts.some((p) => !Number.isFinite(p) || p < 0)) return Number.NaN;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 1) return parts[0];
    return Number.NaN;
}

function normalizeShotTime(raw: unknown, fallbackStart = 0, fallbackEnd = 0): ShotTime {
    const obj = asRecord(raw);
    const rawTcStart = asString(obj.tcStart);
    const rawTcEnd = asString(obj.tcEnd);
    const parsedTcStart = parseTimecodeToSec(rawTcStart);
    const parsedTcEnd = parseTimecodeToSec(rawTcEnd);
    let startSec = obj.startSec != null && obj.startSec !== ''
        ? asNumber(obj.startSec, Number.isFinite(parsedTcStart) ? parsedTcStart : fallbackStart)
        : Number.isFinite(parsedTcStart) ? parsedTcStart : fallbackStart;
    let endSec = obj.endSec != null && obj.endSec !== ''
        ? asNumber(obj.endSec, Number.isFinite(parsedTcEnd) ? parsedTcEnd : (fallbackEnd || startSec))
        : Number.isFinite(parsedTcEnd) ? parsedTcEnd : (fallbackEnd || startSec);
    startSec = Math.max(0, startSec);
    endSec = Math.max(0, endSec);
    if (endSec < startSec) {
        const tmp = startSec;
        startSec = endSec;
        endSec = tmp;
    }
    return {
        startSec,
        endSec,
        tcStart: rawTcStart || fmtShotTimecode(startSec),
        tcEnd: rawTcEnd || fmtShotTimecode(endSec),
    };
}

function normalizeStoryboardItem(raw: unknown, index: number): ShotBreakdownStoryboardItem | null {
    const obj = asRecord(raw);
    const shotTime = normalizeShotTime(obj.shotTime, asNumber(obj.startSec), asNumber(obj.endSec));
    const content = asString(obj.content) || asString(obj.description);
    const promptZh = asString(obj.promptZh) || asString(obj.jimeng_prompt);
    if (!content && !promptZh && !asString(obj.scene)) return null;
    return {
        shotNo: asNumber(obj.shotNo, index + 1) || index + 1,
        shotTime,
        keyframeAtSec: obj.keyframeAtSec == null || obj.keyframeAtSec === ''
            ? Number.NaN
            : asNumber(obj.keyframeAtSec, Number.NaN),
        scene: asString(obj.scene),
        content,
        shotSize: asString(obj.shotSize),
        camera: asString(obj.camera),
        lighting: asString(obj.lighting),
        artStyle: asString(obj.artStyle),
        transition: asString(obj.transition),
        promptZh,
        promptEn: asString(obj.promptEn) || asString(obj.mj_prompt),
    };
}

function normalizeCameraMoveItem(raw: unknown, index: number): ShotBreakdownCameraMoveItem | null {
    const obj = asRecord(raw);
    const cameraMove = asString(obj.cameraMove);
    const subjectAction = asString(obj.subjectAction);
    if (!cameraMove && !subjectAction) return null;
    const speed = asString(obj.moveSpeed) || 'medium';
    return {
        shotNo: asNumber(obj.shotNo, index + 1) || index + 1,
        shotTime: normalizeShotTime(obj.shotTime, asNumber(obj.startSec), asNumber(obj.endSec)),
        cameraMove,
        moveSpeed: speed,
        subjectAction,
        intention: asString(obj.intention),
        parallaxDepth: asString(obj.parallaxDepth) || undefined,
    };
}

function normalizeMusicRef(raw: unknown): ShotBreakdownMusicRef | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = asRecord(raw);
    const overall = asRecord(obj.overall);
    const segmentsRaw = Array.isArray(obj.segments) ? obj.segments : [];
    const sfxRaw = Array.isArray(obj.sfx) ? obj.sfx : [];
    const normalizedOverall = {
        mood: asString(overall.mood),
        bpmHint: asString(overall.bpmHint),
        genre: asString(overall.genre),
        instruments: asStringArray(overall.instruments),
    };
    const segments = segmentsRaw
        .map((item) => {
            const row = asRecord(item);
            return { time: normalizeShotTime(row.time || row.shotTime), desc: asString(row.desc) };
        })
        .filter((s) => s.desc || s.time.endSec > s.time.startSec);
    const sfx = sfxRaw
        .map((item) => {
            const row = asRecord(item);
            return { atSec: Math.max(0, asNumber(row.atSec)), desc: asString(row.desc) };
        })
        .filter((s) => s.desc);
    const hasOverall = Boolean(
        normalizedOverall.mood ||
        normalizedOverall.bpmHint ||
        normalizedOverall.genre ||
        normalizedOverall.instruments.length,
    );
    if (!hasOverall && segments.length === 0 && sfx.length === 0) return null;
    return {
        overall: normalizedOverall,
        segments,
        sfx,
    };
}

export function buildShotBreakdownSystemPrompt(dims: ShotBreakdownDims, customInstruction?: string): string {
    const enabled: string[] = [];
    if (dims.storyboard) enabled.push('storyboard[]（分镜：场景/内容/景别/机位/光线/美术/转场/中英提示词）');
    if (dims.cameraMoves) enabled.push('cameraMoves[]（动态：运镜/速度/主体动作/意图）');
    if (dims.musicRef) enabled.push('musicRef（音乐：整体情绪/曲风/配器/段落/音效点）');
    const extra = customInstruction?.trim()
        ? `\n用户额外要求：\n${customInstruction.trim()}\n`
        : '';
    return `你是影视与视频「逐帧拉片」专家。用户给出参考视频（可能附带关键帧），请按「镜头切换 + 局部动作/界面节拍」拆分，输出严格 JSON（不要 Markdown 代码块，不要注释）：
{
  "storyboard": [{ "shotNo": 1, "shotTime": { "startSec": 0, "endSec": 3.2, "tcStart": "00:00:00.000", "tcEnd": "00:00:03.200" }, "keyframeAtSec": 0.4, "scene": "开场段落", "content": "画面内容", "shotSize": "远景/全景/中景/近景/特写", "camera": "机位与视角", "lighting": "光线与氛围", "artStyle": "美术/调色", "transition": "转场", "promptZh": "可直接用于图生视频的中文提示词", "promptEn": "cinematic English prompt" }],
  "cameraMoves": [{ "shotNo": 1, "shotTime": { "startSec": 0, "endSec": 3.2, "tcStart": "00:00:00.000", "tcEnd": "00:00:03.200" }, "cameraMove": "推/拉/摇/移/跟/升降/手持/固定", "moveSpeed": "slow|medium|fast", "subjectAction": "主体动作", "intention": "运镜意图", "parallaxDepth": "前景/背景层次" }],
  "musicRef": { "overall": { "mood": "", "bpmHint": "", "genre": "", "instruments": [] }, "segments": [{ "time": { "startSec": 0, "endSec": 3.2, "tcStart": "00:00:00.000", "tcEnd": "00:00:03.200" }, "desc": "段落情绪" }], "sfx": [{ "atSec": 1.2, "desc": "音效点" }] }
}

本次需要输出的维度：${enabled.join('；') || '无'}。
未勾选的维度必须输出空数组或 null：${!dims.storyboard ? 'storyboard=[]；' : ''}${!dims.cameraMoves ? 'cameraMoves=[]；' : ''}${!dims.musicRef ? 'musicRef=null。' : ''}
要求：
1) 禁止把整段视频机械均分成等长镜头。必须按「画面突变 / 硬切 / 插入特写 / 主体动作节拍 / 界面切换」切开，使每一张分镜图都是可独立复用的局部镜头。
2) 插入特写（主体细节、产品、道具或关键信息画面）即使只有 0.5–2 秒，也必须单独成镜，不要并进大景别镜头。
3) 同一叙事段落共用短 scene 名，便于自动分组（例如“开场引入”、“核心展示”、“收尾落版”），避免整片只写同一个超长 scene 名。
4) keyframeAtSec 必须是 content 所描述画面/动作最成立的代表帧，禁止随意用镜头中点凑数：
   - 走入/入场/全景建立：取该镜头开始后约 0.1–0.3s 的可读稳定帧；
   - 展示/互动/状态切换：取信息最清晰或动作到达峰值的帧；
   - 收尾/结束动作（如挥手、飞吻、定格落版）：取动作完成态，贴近 endSec。
5) 中文描述精炼；promptZh 含主体+动作+景别+运镜+光线+风格+氛围。
6) 分镜与动态按同一时间轴对齐；音乐为整片 + 段落两级（若视频无明显配乐或音效，请在 overall 中注明无配乐并将 segments/sfx 留空）。
7) shotNo 从 1 开始连续递增。
8) 仅输出 JSON。
${extra}`;
}

export function parseShotBreakdownResult(
    rawText: string,
    meta: {
        videoName: string;
        durationSec: number;
        dims: ShotBreakdownDims;
        model?: string;
    },
): ShotBreakdownResult {
    const jsonStr = extractJsonObjectText(rawText);
    let parsed: unknown;
    try {
        parsed = JSON.parse(jsonStr);
    } catch (error) {
        throw new Error(`解析拉片结果失败: ${error instanceof Error ? error.message : '未知错误'}`);
    }
    const obj = asRecord(parsed);
    const storyboardRaw = Array.isArray(obj.storyboard)
        ? obj.storyboard
        : Array.isArray(obj.scenes)
          ? obj.scenes
          : [];
    const cameraRaw = Array.isArray(obj.cameraMoves) ? obj.cameraMoves : [];
    const storyboardRawItems = meta.dims.storyboard
        ? storyboardRaw.map((item, index) => normalizeStoryboardItem(item, index)).filter((item): item is ShotBreakdownStoryboardItem => Boolean(item))
        : [];
    const storyboardUsedNos = new Set<number>();
    const storyboard = storyboardRawItems.map((shot, index) => {
        const candidateNo = Math.max(1, Math.round(Number.isFinite(shot.shotNo) ? shot.shotNo : index + 1));
        const shotNo = storyboardUsedNos.has(candidateNo) ? index + 1 : candidateNo;
        let uniqueShotNo = shotNo;
        while (storyboardUsedNos.has(uniqueShotNo)) uniqueShotNo++;
        storyboardUsedNos.add(uniqueShotNo);
        return {
            ...shot,
            shotNo: uniqueShotNo,
            keyframeAtSec: resolveShotKeyframeAtSec({
                startSec: shot.shotTime.startSec,
                endSec: shot.shotTime.endSec,
                keyframeAtSec: shot.keyframeAtSec,
                content: shot.content,
                scene: shot.scene,
                shotSize: shot.shotSize,
                promptZh: shot.promptZh,
                isLastShot: index === storyboardRawItems.length - 1,
            }),
        };
    });
    const cameraRawItems = meta.dims.cameraMoves
        ? cameraRaw.map((item, index) => normalizeCameraMoveItem(item, index)).filter((item): item is ShotBreakdownCameraMoveItem => Boolean(item))
        : [];
    const cameraUsedNos = new Set<number>();
    const cameraMoves = cameraRawItems.map((move, index) => {
        const candidateNo = Math.max(1, Math.round(Number.isFinite(move.shotNo) ? move.shotNo : index + 1));
        let uniqueShotNo = cameraUsedNos.has(candidateNo) ? index + 1 : candidateNo;
        while (cameraUsedNos.has(uniqueShotNo)) uniqueShotNo++;
        cameraUsedNos.add(uniqueShotNo);
        return { ...move, shotNo: uniqueShotNo };
    });
    const musicRef = meta.dims.musicRef ? normalizeMusicRef(obj.musicRef) : null;
    const inferredDurationSec = [
        ...storyboard.map((s) => s.shotTime.endSec),
        ...cameraMoves.map((m) => m.shotTime.endSec),
        ...(musicRef?.segments.map((s) => s.time.endSec) || []),
    ].reduce((max, sec) => (Number.isFinite(sec) && sec > max ? sec : max), 0);
    const finalDurationSec = meta.durationSec > 0 ? meta.durationSec : inferredDurationSec;
    return {
        meta: {
            videoName: meta.videoName,
            durationSec: Math.round(finalDurationSec * 10) / 10,
            fps: 24,
            dimsUsed: { ...meta.dims },
            engine: 'vlm',
            model: meta.model,
            createdAt: new Date().toISOString(),
        },
        storyboard,
        cameraMoves,
        musicRef,
    };
}

export function shotBreakdownResultToMarkdown(result: ShotBreakdownResult): string {
    const lines: string[] = [];
    const dur = fmtShotDuration(result.meta.durationSec);
    lines.push(`# 拉片结果：${result.meta.videoName || ''}`);
    lines.push(`> 时长 ${dur}${result.meta.model ? ` · 模型 ${result.meta.model}` : ''}`);
    if (result.storyboard.length) {
        lines.push('\n## 分镜');
        for (const shot of result.storyboard) {
            const t = shot.shotTime;
            lines.push(`\n### 镜头${shot.shotNo}（${t.tcStart} - ${t.tcEnd}）`);
            if (shot.scene) lines.push(`- 场景：${shot.scene}`);
            if (shot.content) lines.push(`- 内容：${shot.content}`);
            const tags = [
                shot.shotSize && `景别：${shot.shotSize}`,
                shot.camera && `机位：${shot.camera}`,
                shot.lighting && `光线：${shot.lighting}`,
                shot.artStyle && `美术：${shot.artStyle}`,
                shot.transition && `转场：${shot.transition}`,
            ].filter(Boolean);
            if (tags.length) lines.push(`- ${tags.join(' · ')}`);
            if (shot.promptZh) lines.push(`- 画面提示词：${shot.promptZh}`);
            if (shot.promptEn) lines.push(`- English prompt：${shot.promptEn}`);
        }
    }
    if (result.cameraMoves.length) {
        lines.push('\n## 动态（运镜）');
        for (const move of result.cameraMoves) {
            const spd = move.moveSpeed === 'slow' ? '缓慢' : move.moveSpeed === 'fast' ? '快速' : move.moveSpeed === 'medium' ? '中等' : move.moveSpeed;
            lines.push(`- 镜头${move.shotNo}（${move.shotTime.tcStart}）：${move.cameraMove}（${spd}）· ${move.subjectAction || ''} · ${move.intention || ''}`);
        }
    }
    if (result.musicRef) {
        const overall = result.musicRef.overall;
        lines.push('\n## 音乐');
        lines.push(`- 整体：${overall.mood || ''}${overall.bpmHint ? ` / ${overall.bpmHint}` : ''}${overall.genre ? ` / ${overall.genre}` : ''}`);
        if (overall.instruments.length) lines.push(`- 配器：${overall.instruments.join('、')}`);
        for (const segment of result.musicRef.segments) {
            lines.push(`- ${segment.time.tcStart || ''} ${segment.desc || ''}`.trim());
        }
        for (const sfx of result.musicRef.sfx) {
            lines.push(`- 音效 @${Number(sfx.atSec).toFixed(1)}s：${sfx.desc}`);
        }
    }
    return lines.join('\n');
}

export function shotCardToMarkdown(shot: ShotBreakdownStoryboardItem): string {
    const t = shot.shotTime;
    const lines = [
        `### 镜头${shot.shotNo}（${t.tcStart} - ${t.tcEnd}）`,
        shot.scene && `- 场景：${shot.scene}`,
        shot.content && `- 内容：${shot.content}`,
        shot.shotSize && `- 景别：${shot.shotSize}`,
        shot.camera && `- 机位：${shot.camera}`,
        shot.lighting && `- 光线：${shot.lighting}`,
        shot.artStyle && `- 美术：${shot.artStyle}`,
        shot.transition && `- 转场：${shot.transition}`,
        shot.promptZh && `- 画面提示词：${shot.promptZh}`,
        shot.promptEn && `- English prompt：${shot.promptEn}`,
    ].filter(Boolean);
    return lines.join('\n');
}

export function readShotBreakdownResult(settings: Record<string, unknown> | undefined): ShotBreakdownResult | null {
    const raw = settings?.shotBreakdownResult;
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as ShotBreakdownResult;
    if (!obj.meta || !Array.isArray(obj.storyboard)) return null;
    return obj;
}

export function shotBreakdownSummary(result: ShotBreakdownResult | null): string {
    if (!result) return '';
    const n = result.storyboard.length || result.cameraMoves.length;
    return n > 0 ? `已拆解 ${n} 个分镜 · ${fmtShotDuration(result.meta.durationSec)}` : '拉片完成';
}

