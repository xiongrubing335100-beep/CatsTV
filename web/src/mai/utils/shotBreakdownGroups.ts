import type { ShotBreakdownCameraMoveItem, ShotBreakdownResult, ShotBreakdownStoryboardItem } from './shotBreakdown';
import { fmtShotDuration, padShotNo, resolveShotKeyframeAtSec } from './shotBreakdown';

export const SHOT_BREAKDOWN_CARD_GAP = 16;
export const SHOT_BREAKDOWN_GROUP_GAP_Y = 48;
export const SHOT_BREAKDOWN_ORIGIN_GAP_X = 96;
export const SHOT_BREAKDOWN_GROUP_TITLE_PAD = 32;

export type StoryboardCluster = {
    index: number;
    name: string;
    shots: ShotBreakdownStoryboardItem[];
};

export type CameraClipPlan = {
    shotNo: number;
    name: string;
    startSec: number;
    endSec: number;
    durationSec: number;
    cameraMove: string;
    subjectAction: string;
    keyframeAtSec: number;
};

export type MusicPlan = {
    name: string;
    groupName: string;
    durationSec: number;
    summary: string;
};

export type ShotBreakdownCanvasPlan = {
    clusters: StoryboardCluster[];
    cameraClips: CameraClipPlan[];
    music: MusicPlan | null;
};

function clipText(text: string, max = 10): string {
    const raw = String(text || '').replace(/\s+/g, '').trim();
    if (!raw) return '';
    const chars = Array.from(raw);
    return chars.length <= max ? raw : `${chars.slice(0, max).join('')}…`;
}

function normalizeSceneKey(scene: string): string {
    return String(scene || '').replace(/\s+/g, '').trim().toLowerCase();
}

function buildGroupGist(items: ShotBreakdownStoryboardItem[]): string {
    const scene = clipText(items[0]?.scene || '', 12);
    const first = clipText(items[0]?.content || items[0]?.shotSize || '', 8);
    const lastItem = items.length > 1 ? items[items.length - 1] : null;
    const last = lastItem ? clipText(lastItem.content || lastItem.shotSize || '', 8) : '';
    if (scene && first && last && last !== first) return `${scene}·${first}→${last}`;
    if (scene && first) return `${scene}·${first}`;
    if (scene) return scene;
    if (first && last && last !== first) return `${first}→${last}`;
    return first;
}

function toCluster(items: ShotBreakdownStoryboardItem[], index: number): StoryboardCluster {
    const gist = buildGroupGist(items);
    const n = padShotNo(index + 1);
    return {
        index,
        name: gist ? `分镜组${n}｜${gist}` : `分镜组${n}`,
        shots: items,
    };
}

/** 连续相同 scene 打成一组；全是单镜且数量多时按 3 个一组分段。
 *  若整片只有一个笼统 scene，再按叙事节拍（人物登场 / 产品特写+收尾）切开，对齐 qiaodomayi 分镜组。 */
export function clusterStoryboardShots(shots: ShotBreakdownStoryboardItem[]): StoryboardCluster[] {
    if (!shots.length) return [];
    const runs: ShotBreakdownStoryboardItem[][] = [];
    let current: ShotBreakdownStoryboardItem[] = [];
    let currentKey = '';
    for (const shot of shots) {
        const key = normalizeSceneKey(shot.scene);
        if (!current.length) {
            current = [shot];
            currentKey = key;
            continue;
        }
        if (!key || (key && key === currentKey)) {
            current.push(shot);
            continue;
        }
        runs.push(current);
        current = [shot];
        currentKey = key;
    }
    if (current.length) runs.push(current);

    if (runs.length > 3 && runs.every((run) => run.length === 1)) {
        const packed: ShotBreakdownStoryboardItem[][] = [];
        for (let i = 0; i < shots.length; i += 3) packed.push(shots.slice(i, i + 3));
        return packed.map((items, index) => toCluster(items, index));
    }
    const sceneClusters = runs.map((items, index) => toCluster(items, index));
    if (sceneClusters.length === 1 && shots.length >= 4) {
        const beatRuns = splitByNarrativeBeat(shots);
        if (beatRuns.length > 1) return beatRuns.map((items, index) => toCluster(items, index));
    }
    return sceneClusters;
}

type NarrativeBeat = 'cast' | 'product';

function shotNarrativeBeat(shot: ShotBreakdownStoryboardItem): NarrativeBeat {
    const text = `${shot.scene} ${shot.content} ${shot.shotSize} ${shot.promptZh}`;
    if (/模糊|转场|虚化/.test(shot.content || '')) return 'cast';
    if (/飞吻|亲吻|收尾|结束/.test(text)) return 'product';
    if (/项链|耳饰|首饰|吊坠|手镯|产品特写/.test(text)) return 'product';
    if (/特写/.test(shot.shotSize || '') && /产品|饰|盒|袋/.test(text)) return 'product';
    return 'cast';
}

function splitByNarrativeBeat(shots: ShotBreakdownStoryboardItem[]): ShotBreakdownStoryboardItem[][] {
    const runs: ShotBreakdownStoryboardItem[][] = [];
    let current: ShotBreakdownStoryboardItem[] = [];
    let currentBeat: NarrativeBeat | '' = '';
    for (const shot of shots) {
        const beat = shotNarrativeBeat(shot);
        if (!current.length) {
            current = [shot];
            currentBeat = beat;
            continue;
        }
        if (beat === currentBeat) {
            current.push(shot);
            continue;
        }
        runs.push(current);
        current = [shot];
        currentBeat = beat;
    }
    if (current.length) runs.push(current);
    return runs;
}

export function formatStoryboardCardName(shot: ShotBreakdownStoryboardItem): string {
    const no = `S${padShotNo(shot.shotNo)}`;
    const sizeCam = [shot.shotSize, shot.camera].filter(Boolean).join('-');
    const desc = (shot.content || '').trim();
    if (sizeCam && desc) return `${no}｜${sizeCam} | ${desc}`;
    if (sizeCam) return `${no}｜${sizeCam}`;
    if (desc) return `${no}｜${desc}`;
    return no;
}

export function formatCameraClipName(clip: {
    shotNo: number;
    durationSec: number;
    cameraMove?: string;
    subjectAction?: string;
}): string {
    const no = `M${padShotNo(clip.shotNo)}`;
    const dur = fmtShotDuration(clip.durationSec);
    const desc = [clip.cameraMove, clip.subjectAction].filter(Boolean).join('·');
    return desc ? `${no}｜${dur}·${desc}` : `${no}｜${dur}`;
}

export function formatMusicNodeName(durationSec: number): string {
    const dur = fmtShotDuration(durationSec);
    return dur === '--' ? 'BGM01｜全段背景音' : `BGM01｜${dur}-全段背景音`;
}

export function pickClosestKeyframeUrl(
    frames: Array<{ url?: string; time?: number }> | undefined,
    timeSec: number,
): string {
    if (!frames?.length) return '';
    let bestUrl = '';
    let bestDist = Number.POSITIVE_INFINITY;
    for (const frame of frames) {
        const url = String(frame?.url || '').trim();
        if (!url) continue;
        const t = Number(frame.time);
        const dist = Number.isFinite(t) ? Math.abs(t - timeSec) : 999;
        if (dist < bestDist) {
            bestDist = dist;
            bestUrl = url;
        }
    }
    return bestUrl;
}

function clipDuration(startSec: number, endSec: number): number {
    const start = Number.isFinite(startSec) ? startSec : 0;
    const end = Number.isFinite(endSec) ? endSec : start;
    return Math.max(0.2, Math.round((end - start) * 10) / 10);
}

function resolveCameraClipKeyframe(
    move: ShotBreakdownCameraMoveItem,
    shot: ShotBreakdownStoryboardItem | undefined,
    isLastShot: boolean,
): number {
    return resolveShotKeyframeAtSec({
        startSec: move.shotTime.startSec,
        endSec: move.shotTime.endSec,
        keyframeAtSec: shot?.keyframeAtSec,
        content: shot?.content || move.subjectAction,
        scene: shot?.scene || move.intention,
        shotSize: shot?.shotSize,
        promptZh: shot?.promptZh,
        isLastShot,
    });
}

export function planShotBreakdownCanvas(result: ShotBreakdownResult): ShotBreakdownCanvasPlan {
    const dims = result.meta.dimsUsed;
    const clusters = dims.storyboard ? clusterStoryboardShots(result.storyboard) : [];
    const cameraClips: CameraClipPlan[] = [];
    if (dims.cameraMoves) {
        const moves = result.cameraMoves.length ? result.cameraMoves : result.storyboard.map((shot) => ({
            shotNo: shot.shotNo,
            shotTime: shot.shotTime,
            cameraMove: shot.camera || '固定',
            moveSpeed: 'medium',
            subjectAction: shot.content,
            intention: shot.scene,
        } satisfies ShotBreakdownCameraMoveItem));
        for (let i = 0; i < moves.length; i++) {
            const move = moves[i];
            const durationSec = clipDuration(move.shotTime.startSec, move.shotTime.endSec);
            const shot = result.storyboard.find((item) => item.shotNo === move.shotNo);
            cameraClips.push({
                shotNo: move.shotNo,
                name: formatCameraClipName({
                    shotNo: move.shotNo,
                    durationSec,
                    cameraMove: move.cameraMove,
                    subjectAction: move.subjectAction,
                }),
                startSec: move.shotTime.startSec,
                endSec: move.shotTime.endSec,
                durationSec,
                cameraMove: move.cameraMove,
                subjectAction: move.subjectAction,
                keyframeAtSec: resolveCameraClipKeyframe(move, shot, i === moves.length - 1),
            });
        }
    }
    let music: MusicPlan | null = null;
    if (dims.musicRef && result.musicRef) {
        const overall = result.musicRef.overall;
        const summary = [
            overall.mood,
            overall.genre,
            overall.bpmHint,
            overall.instruments.join('、'),
        ].filter(Boolean).join(' · ');
        music = {
            name: formatMusicNodeName(result.meta.durationSec),
            groupName: '音乐｜BGM参考·全段',
            durationSec: result.meta.durationSec,
            summary,
        };
    }
    return { clusters, cameraClips, music };
}

