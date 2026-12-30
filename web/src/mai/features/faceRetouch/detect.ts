import { MAX_FACES } from './catalog';
import { loadModelBytes } from './modelCache';
import { LANDMARK_COUNT, buildBody, faceFrame, type BodyModel, type FaceHit, type PosePoint } from './warp';

const VISION_VERSION = '0.10.21';
import loaderUrl from "../../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url";
import binaryUrl from "../../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url";
const FACE_FILE = 'face_landmarker.task';
const POSE_FILE = 'pose_landmarker_full.task';
const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const POSE_MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';

type VisionApi = {
    FilesetResolver: { forVisionTasks: (base: string) => Promise<unknown> };
    FaceLandmarker: { createFromOptions: (fileset: unknown, options: unknown) => Promise<FaceDetector> };
    PoseLandmarker: { createFromOptions: (fileset: unknown, options: unknown) => Promise<PoseDetector> };
};

type FaceDetector = {
    detect: (image: CanvasImageSource) => { faceLandmarks?: Array<Array<{ x: number; y: number }>> };
    close?: () => void;
};

type PoseDetector = {
    detect: (image: CanvasImageSource) => { landmarks?: Array<Array<{ x: number; y: number; visibility?: number }>>; close?: () => void };
    close?: () => void;
};

let visionPromise: Promise<VisionApi> | null = null;
let facePromise: Promise<FaceDetector> | null = null;
let posePromise: Promise<PoseDetector> | null = null;

async function visionApi(): Promise<VisionApi> {
    visionPromise ??= import("@mediapipe/tasks-vision") as unknown as Promise<VisionApi>;
    return visionPromise;
}

async function faceDetector(): Promise<FaceDetector> {
    if (!facePromise) {
        facePromise = (async () => {
            const api = await visionApi();
            const fileset = {wasmLoaderPath: loaderUrl, wasmBinaryPath: binaryUrl};
            const buffer = (await loadModelBytes(FACE_FILE, FACE_MODEL)).slice();
            return api.FaceLandmarker.createFromOptions(fileset, {
                baseOptions: { modelAssetBuffer: buffer, delegate: 'CPU' },
                runningMode: 'IMAGE',
                numFaces: MAX_FACES,
                minFaceDetectionConfidence: 0.5,
                minFacePresenceConfidence: 0.5,
                outputFaceBlendshapes: false,
                outputFacialTransformationMatrixes: false,
            });
        })().catch((error) => {
            facePromise = null;
            throw error;
        });
    }
    return facePromise;
}

async function poseDetector(): Promise<PoseDetector> {
    if (!posePromise) {
        posePromise = (async () => {
            const api = await visionApi();
            const fileset = {wasmLoaderPath: loaderUrl, wasmBinaryPath: binaryUrl};
            const buffer = (await loadModelBytes(POSE_FILE, POSE_MODEL)).slice();
            return api.PoseLandmarker.createFromOptions(fileset, {
                baseOptions: { modelAssetBuffer: buffer, delegate: 'CPU' },
                runningMode: 'IMAGE',
                numPoses: 1,
                minPoseDetectionConfidence: 0.5,
                minPosePresenceConfidence: 0.5,
                outputSegmentationMasks: false,
            });
        })().catch((error) => {
            posePromise = null;
            throw error;
        });
    }
    return posePromise;
}

function boundsOf(flat: Float32Array): FaceHit['box'] {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < flat.length; i += 2) {
        minX = Math.min(minX, flat[i]);
        maxX = Math.max(maxX, flat[i]);
        minY = Math.min(minY, flat[i + 1]);
        maxY = Math.max(maxY, flat[i + 1]);
    }
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

function readFaces(detector: FaceDetector, image: CanvasImageSource, rect: { x: number; y: number; width: number; height: number }, scratch: HTMLCanvasElement): FaceHit[] {
    const scale = Math.min(1, 1024 / Math.max(rect.width, rect.height));
    const w = Math.max(1, Math.round(rect.width * scale));
    const h = Math.max(1, Math.round(rect.height * scale));
    scratch.width = w;
    scratch.height = h;
    const ctx = scratch.getContext('2d', { willReadFrequently: true });
    if (!ctx) return [];
    ctx.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, w, h);
    return (detector.detect(scratch).faceLandmarks || [])
        .filter((marks) => marks.length >= LANDMARK_COUNT)
        .map((marks) => {
            const points = new Float32Array(LANDMARK_COUNT * 2);
            for (let i = 0; i < LANDMARK_COUNT; i++) {
                points[i * 2] = rect.x + marks[i].x * rect.width;
                points[i * 2 + 1] = rect.y + marks[i].y * rect.height;
            }
            return { points, box: boundsOf(points) };
        });
}

function windows(width: number, height: number, ratio: number) {
    const win = Math.round(Math.min(width, height) * ratio);
    const step = Math.max(1, Math.round(win / 2));
    const stops = (extent: number) => {
        const list: number[] = [];
        for (let p = 0; p + win < extent; p += step) list.push(p);
        list.push(Math.max(0, extent - win));
        return [...new Set(list)];
    };
    const out: Array<{ x: number; y: number; width: number; height: number }> = [];
    for (const y of stops(height)) for (const x of stops(width)) out.push({ x, y, width: win, height: win });
    return out;
}

function duplicated(candidate: FaceHit, found: FaceHit[]) {
    return found.some((face) =>
        Math.hypot(candidate.box.cx - face.box.cx, candidate.box.cy - face.box.cy) < 0.5 * Math.max(candidate.box.width, face.box.width)
        || (candidate.box.cx > face.box.x && candidate.box.cx < face.box.x + face.box.width
            && candidate.box.cy > face.box.y && candidate.box.cy < face.box.y + face.box.height));
}

export async function detectFaces(image: CanvasImageSource & { width: number; height: number }, signal?: AbortSignal): Promise<FaceHit[]> {
    const detector = await faceDetector();
    signal?.throwIfAborted();
    const scratch = document.createElement('canvas');
    const full = { x: 0, y: 0, width: image.width, height: image.height };
    let found = readFaces(detector, image, full, scratch);
    for (const ratio of [0.6, 0.35]) {
        if (found.length) break;
        for (const rect of windows(image.width, image.height, ratio)) {
            signal?.throwIfAborted();
            for (const candidate of readFaces(detector, image, rect, scratch)) {
                if (!duplicated(candidate, found)) found.push(candidate);
            }
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
    }
    found.sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height);
    found = found.slice(0, MAX_FACES);
    return found.map((face) => {
        const long = Math.max(face.box.width, face.box.height);
        if (long > 0.4 * Math.min(image.width, image.height)) return face;
        const box = Math.min(Math.max(image.width, image.height), long * 2.2);
        const rect = {
            x: Math.max(0, Math.min(image.width - Math.min(box, image.width), face.box.cx - box / 2)),
            y: Math.max(0, Math.min(image.height - Math.min(box, image.height), face.box.cy - box / 2)),
            width: Math.min(box, image.width),
            height: Math.min(box, image.height),
        };
        const nearer = readFaces(detector, image, rect, scratch)
            .map((candidate) => ({ candidate, dist: Math.hypot(candidate.box.cx - face.box.cx, candidate.box.cy - face.box.cy) }))
            .filter((item) => item.dist < 0.5 * long)
            .sort((a, b) => a.dist - b.dist)[0];
        return nearer ? nearer.candidate : face;
    });
}

export async function detectBody(image: CanvasImageSource & { width: number; height: number }, faces: FaceHit[], signal?: AbortSignal): Promise<BodyModel | null> {
    const detector = await poseDetector();
    signal?.throwIfAborted();
    const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const result = detector.detect(canvas);
    try {
        const marks = result.landmarks?.[0];
        if (!marks || marks.length < 33) return null;
        const points: PosePoint[] = marks.map((point) => ({
            x: point.x * image.width,
            y: point.y * image.height,
            visibility: point.visibility ?? 0,
        }));
        return buildBody(points, image.width, image.height, faces.map((face) => faceFrame(face.points)));
    } finally {
        result.close?.();
    }
}
