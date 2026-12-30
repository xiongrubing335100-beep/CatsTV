import type { GpuParams } from './catalog';
import { MASK_SIZE, type PreparedFace } from './masks';
import {
    FACE_REACH,
    buildBodyOps,
    buildFaceOps,
    type BodyModel,
    type RowStretch,
    type WarpOp,
} from './warp';

const MAX_FACES = 4;
const MAX_FRAMES = 5;
const MAX_OPS = 256;

const VERT = `#version 300 es
layout(location=0) in vec2 aPos;
uniform float uFlip;
out vec2 vUv;
void main() {
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 + aPos.y * 0.5 * uFlip);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const BLUR = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex;
uniform vec2 uDir;
uniform float uSigma;
void main() {
  vec4 acc = vec4(0.0);
  float total = 0.0;
  for (int i = -8; i <= 8; i++) {
    float x = float(i);
    float weight = exp(-0.5 * x * x / (uSigma * uSigma));
    acc += texture(uTex, vUv + uDir * x) * weight;
    total += weight;
  }
  outColor = acc / total;
}`;

const MAIN = `#version 300 es
#define MAX_FACES ${MAX_FACES}
#define MAX_FRAMES ${MAX_FRAMES}
precision highp float;
precision highp int;
precision highp sampler2DArray;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uSource;
uniform sampler2D uSoft;
uniform sampler2D uWide;
uniform sampler2D uOps;
uniform sampler2DArray uMaskA;
uniform sampler2DArray uMaskB;
uniform vec2 uImageSize;
uniform vec4 uView;
uniform float uCompare;
uniform int uFaceCount;
uniform int uFrameCount;
uniform vec4 uFrameA[MAX_FRAMES];
uniform vec4 uFrameB[MAX_FRAMES];
uniform ivec2 uOpRange[MAX_FRAMES];
uniform vec4 uRegion[MAX_FACES];
uniform vec3 uTone[MAX_FACES];
uniform vec3 uIris[MAX_FACES * 2];
uniform float uWarpOn;
uniform float uStretchOn;
uniform vec4 uStretchOut;
uniform vec4 uStretchSrc;
uniform float uSmooth;
uniform float uTexture;
uniform float uGlow;
uniform float uRosy;
uniform float uWhiten;
uniform float uEyeBag;
uniform float uEyeBright;
uniform float uBrowDeepen;
uniform float uLipColor;
uniform float uTeeth;
uniform vec4 uLipstick;
uniform vec4 uBlush;
uniform vec4 uEyeshadow;
uniform vec4 uBrowTint;
uniform vec4 uIrisTint;
uniform vec4 uEyeLight;
uniform vec2 uEyeLightPos;

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec2 chroma(vec3 c) {
  return vec2(-0.1146 * c.r - 0.3854 * c.g + 0.5 * c.b, 0.5 * c.r - 0.4542 * c.g - 0.0458 * c.b);
}
vec3 recolor(vec3 c, vec3 color, float keep) {
  float target = mix(luma(color), luma(c), keep);
  return clamp(color * (target / max(luma(color), 0.04)), 0.0, 1.0);
}
float catchLight(vec2 p, float style) {
  float r = length(p);
  if (style < 1.5) return 1.0 - smoothstep(0.72, 1.0, r);
  if (style < 2.5) {
    float box = 1.0 - smoothstep(0.72, 1.0, max(abs(p.x), abs(p.y)));
    return box * smoothstep(0.05, 0.13, abs(p.x)) * smoothstep(0.05, 0.13, abs(p.y));
  }
  if (style < 3.5) return smoothstep(0.5, 0.64, r) * (1.0 - smoothstep(0.86, 1.0, r));
  if (style < 4.5) {
    float star = sqrt(abs(p.x)) + sqrt(abs(p.y));
    return max(1.0 - smoothstep(0.5, 1.0, star), 1.0 - smoothstep(0.1, 0.32, r));
  }
  float second = length((p - vec2(-1.7, 1.9)) / 0.45);
  return max(1.0 - smoothstep(0.72, 1.0, r), 0.8 * (1.0 - smoothstep(0.72, 1.0, second)));
}
float remapRow(float y) {
  if (uStretchOn < 0.5 || y <= uStretchOut.x || y >= uStretchOut.w) return y;
  if (y < uStretchOut.y) return mix(uStretchSrc.x, uStretchSrc.y, (y - uStretchOut.x) / max(uStretchOut.y - uStretchOut.x, 0.001));
  if (y < uStretchOut.z) return mix(uStretchSrc.y, uStretchSrc.z, (y - uStretchOut.y) / max(uStretchOut.z - uStretchOut.y, 0.001));
  return mix(uStretchSrc.z, uStretchSrc.w, (y - uStretchOut.z) / max(uStretchOut.w - uStretchOut.z, 0.001));
}
vec2 sourcePoint(vec2 p) {
  p.y = remapRow(p.y);
  vec2 total = vec2(0.0);
  for (int i = 0; i < MAX_FRAMES; i++) {
    if (i >= uFrameCount) break;
    vec2 axis = uFrameA[i].zw;
    vec2 down = vec2(-axis.y, axis.x);
    float w = uFrameB[i].x;
    float h = uFrameB[i].y;
    vec2 delta = p - uFrameA[i].xy;
    vec2 local = vec2(dot(delta, axis) / w, dot(delta, down) / h);
    if (abs(local.x) > uFrameB[i].z || abs(local.y) > uFrameB[i].w) continue;
    vec2 disp = vec2(0.0);
    for (int k = uOpRange[i].x; k < uOpRange[i].y; k++) {
      vec4 shape = texelFetch(uOps, ivec2(k, 0), 0);
      vec4 action = texelFetch(uOps, ivec2(k, 1), 0);
      vec2 e = local - shape.xy;
      vec2 iso = vec2(e.x, e.y * h / w);
      if (action.x > 2.5) {
        vec2 limb = vec2(cos(action.w), sin(action.w));
        vec2 side = vec2(-limb.y, limb.x);
        float across = dot(iso, side);
        vec2 m = vec2(across, dot(iso, limb)) / shape.zw;
        float m2 = dot(m, m);
        if (m2 >= 1.0) continue;
        float bell = (1.0 - m2) * (1.0 - m2);
        vec2 squeezed = side * across * action.y * bell;
        disp += vec2(squeezed.x, squeezed.y * w / h);
        continue;
      }
      vec2 n = e / shape.zw;
      float d2 = dot(n, n);
      if (d2 >= 1.0) continue;
      float weight = (1.0 - d2) * (1.0 - d2);
      if (action.x < 0.5) disp += action.yz * weight;
      else if (action.x < 1.5) disp += e * action.yz * weight;
      else {
        float angle = action.y * weight;
        float cs = cos(angle);
        float sn = sin(angle);
        vec2 turned = vec2(iso.x * cs - iso.y * sn, iso.x * sn + iso.y * cs) - iso;
        disp += vec2(turned.x, turned.y * w / h);
      }
    }
    disp = clamp(disp, -0.15, 0.15);
    total += disp.x * w * axis + disp.y * h * down;
  }
  return p - total;
}

void main() {
  vec2 uv = uView.xy + vUv * uView.zw;
  if (uCompare > 0.5) { outColor = texture(uSource, uv); return; }
  vec2 quv = uWarpOn > 0.5 ? sourcePoint(uv * uImageSize) / uImageSize : uv;
  vec2 q = quv * uImageSize;
  vec4 src = texture(uSource, quv);
  vec3 low = texture(uSoft, quv).rgb;
  vec3 wide = texture(uWide, quv).rgb;
  vec3 c = src.rgb;
  for (int i = 0; i < MAX_FACES; i++) {
    if (i >= uFaceCount) break;
    vec2 m = (q - uRegion[i].xy) / uRegion[i].zw;
    if (m.x < 0.0 || m.y < 0.0 || m.x > 1.0 || m.y > 1.0) continue;
    vec4 a = texture(uMaskA, vec3(m, float(i)));
    vec4 b = texture(uMaskB, vec3(m, float(i)));
    vec3 tone = uTone[i];
    float toneLum = max(luma(tone), 0.05);
    float skinGate = (1.0 - smoothstep(0.07, 0.17, distance(chroma(low), chroma(tone))))
      * smoothstep(0.3, 0.55, luma(low) / toneLum);
    float skin = a.r * skinGate;
    float flatness = exp(-distance(src.rgb, wide) * 7.0);
    c = mix(c, wide, skin * uSmooth * 0.82 * flatness);
    c += skin * (src.rgb - low) * (uSmooth * 0.22 + uTexture * 0.9);
    c += skin * uWhiten * 0.2 * (1.0 - c) * vec3(0.94, 0.97, 1.0);
    c += skin * uGlow * 0.42 * c * (1.0 - c);
    c += skin * uRosy * vec3(0.05, -0.014, 0.004) * (0.35 + 0.65 * luma(c));
    float deficit = clamp(toneLum - luma(low), 0.0, 0.35);
    c += b.g * uEyeBag * deficit * 0.65 * vec3(1.0, 0.97, 0.93);
    c += b.r * uEyeBright * (0.14 * (1.0 - c) + (src.rgb - low) * 0.9);
    float darker = 1.0 - smoothstep(0.45, 0.9, luma(src.rgb) / toneLum);
    c *= 1.0 - a.a * darker * uBrowDeepen * 0.38;
    vec3 lip = mix(vec3(luma(c)), c, 1.0 + uLipColor * 0.75) * (1.0 - uLipColor * 0.07);
    c = mix(c, lip, a.g * step(0.001, uLipColor));
    float tooth = a.b * smoothstep(0.3, 0.62, luma(src.rgb)) * (1.0 - smoothstep(0.12, 0.28, src.r - src.g));
    c = mix(c, vec3(luma(c)), tooth * uTeeth * 0.55);
    c += tooth * uTeeth * 0.2 * (1.0 - c);
    c = mix(c, recolor(c, uBlush.rgb, 0.85), b.b * skinGate * uBlush.a * 0.5);
    float lid = b.a * (1.0 - a.a) * smoothstep(0.2, 0.45, luma(low) / toneLum);
    c = mix(c, recolor(c, uEyeshadow.rgb, 0.6), lid * uEyeshadow.a * 0.6);
    c = mix(c, recolor(c, uBrowTint.rgb, 0.55), a.a * darker * uBrowTint.a * 0.8);
    c = mix(c, recolor(c, uLipstick.rgb, 0.7), a.g * uLipstick.a * 0.85);
    for (int eye = 0; eye < 2; eye++) {
      vec3 iris = uIris[i * 2 + eye];
      if (iris.z <= 0.0) continue;
      vec2 rel = (q - iris.xy) / iris.z;
      float dist = length(rel);
      if (dist > 1.1) continue;
      float ring = (1.0 - smoothstep(0.82, 1.0, dist)) * smoothstep(0.22, 0.4, dist) * (1.0 - smoothstep(0.72, 0.92, luma(src.rgb)));
      c = mix(c, recolor(c, uIrisTint.rgb, 0.6), ring * b.r * uIrisTint.a * 0.75);
      if (uEyeLight.x > 0.5) {
        vec2 spot = rel - uEyeLightPos;
        float cs = cos(uEyeLight.w);
        float sn = sin(uEyeLight.w);
        spot = vec2(spot.x * cs + spot.y * sn, -spot.x * sn + spot.y * cs) / (0.1 + 0.32 * uEyeLight.z);
        float light = catchLight(spot, uEyeLight.x) * (1.0 - smoothstep(0.9, 1.02, dist)) * b.r;
        c = mix(c, vec3(1.0), light * uEyeLight.y);
      }
    }
  }
  outColor = vec4(clamp(c, 0.0, 1.0), src.a);
}`;

const COLOR_KEYS = ['smooth', 'texture', 'glow', 'rosy', 'whiten', 'eyeBag', 'eyeBright', 'browDeepen', 'lipColor', 'teeth'] as const;
const COLOR_NAMES = ['uSmooth', 'uTexture', 'uGlow', 'uRosy', 'uWhiten', 'uEyeBag', 'uEyeBright', 'uBrowDeepen', 'uLipColor', 'uTeeth'] as const;
const TINT_KEYS = ['lipstick', 'blush', 'eyeshadow', 'browTint', 'irisTint'] as const;
const TINT_NAMES = ['uLipstick', 'uBlush', 'uEyeshadow', 'uBrowTint', 'uIrisTint'] as const;

type Drawable = HTMLImageElement | HTMLCanvasElement | ImageBitmap;

export class PortraitRetouchGl {
    readonly width: number;
    readonly height: number;
    private readonly gl: WebGL2RenderingContext;
    private readonly faces: PreparedFace[];
    private body: BodyModel | null = null;
    private readonly programs: WebGLProgram[] = [];
    private readonly textures = new Set<WebGLTexture>();
    private readonly locations = new Map<string, WebGLUniformLocation | null>();
    private readonly opsData = new Float32Array(MAX_OPS * 8);
    private readonly vao: WebGLVertexArrayObject;
    private readonly blurProgram: WebGLProgram;
    private readonly mainProgram: WebGLProgram;
    private readonly sourceTexture: WebGLTexture;
    private readonly softTexture: WebGLTexture;
    private readonly wideTexture: WebGLTexture;
    private readonly opsTexture: WebGLTexture;
    private readonly maskA: WebGLTexture;
    private readonly maskB: WebGLTexture;
    private lost = false;

    constructor(canvas: HTMLCanvasElement, image: Drawable, faces: PreparedFace[]) {
        this.width = image.width;
        this.height = image.height;
        this.faces = faces.slice(0, MAX_FACES);
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: true });
        if (!gl) throw new Error('当前环境不支持 WebGL2，无法做人像精修');
        this.gl = gl;
        canvas.addEventListener('webglcontextlost', (event) => {
            event.preventDefault();
            this.lost = true;
        });
        const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
        if (Math.max(this.width, this.height) > maxTex) throw new Error(`图片超过显卡纹理上限（${maxTex}px）`);

        this.blurProgram = this.link(VERT, BLUR);
        this.mainProgram = this.link(VERT, MAIN);
        this.vao = gl.createVertexArray()!;
        const quad = gl.createBuffer();
        gl.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.disable(gl.BLEND);
        gl.disable(gl.DEPTH_TEST);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);

        this.sourceTexture = this.texture(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.generateMipmap(gl.TEXTURE_2D);
        if (this.faces.length) {
            const average = this.faces.reduce((sum, face) => sum + face.frame.w, 0) / this.faces.length;
            this.softTexture = this.blur(average * 0.01);
            this.wideTexture = this.blur(average * 0.035);
        } else {
            this.softTexture = this.sourceTexture;
            this.wideTexture = this.sourceTexture;
        }
        this.maskA = this.maskArray('maskA');
        this.maskB = this.maskArray('maskB');
        this.opsTexture = this.texture(gl.TEXTURE_2D, gl.NEAREST);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, MAX_OPS, 2, 0, gl.RGBA, gl.FLOAT, null);
        this.bindStatic();
    }

    setBody(body: BodyModel | null) {
        this.body = body;
    }

    draw(target: HTMLCanvasElement, params: GpuParams, options: { compare?: boolean; width: number; height: number }) {
        if (this.lost) throw new Error('图形上下文已丢失');
        const gl = this.gl;
        if (target.width !== options.width || target.height !== options.height) {
            target.width = options.width;
            target.height = options.height;
        }
        this.upload(params, Boolean(options.compare));
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, target.width, target.height);
        gl.useProgram(this.mainProgram);
        gl.uniform1f(this.loc(this.mainProgram, 'uFlip'), -1);
        gl.uniform4f(this.loc(this.mainProgram, 'uView'), 0, 0, 1, 1);
        gl.bindVertexArray(this.vao);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    async exportPng(params: GpuParams): Promise<string> {
        const canvas = this.gl.canvas as HTMLCanvasElement;
        const previous = { width: canvas.width, height: canvas.height };
        this.draw(canvas, params, { width: this.width, height: this.height });
        const url = canvas.toDataURL('image/png');
        if (previous.width > 0 && previous.height > 0) {
            canvas.width = previous.width;
            canvas.height = previous.height;
        }
        return url;
    }

    dispose() {
        const gl = this.gl;
        for (const program of this.programs) gl.deleteProgram(program);
        for (const texture of this.textures) gl.deleteTexture(texture);
        this.programs.length = 0;
        this.textures.clear();
    }

    private upload(params: GpuParams, compare: boolean) {
        const gl = this.gl;
        const program = this.mainProgram;
        gl.useProgram(program);
        COLOR_KEYS.forEach((key, index) => gl.uniform1f(this.loc(program, COLOR_NAMES[index]), Number(params[key] || 0)));
        TINT_KEYS.forEach((key, index) => {
            const color = (params[`${key}Color`] as [number, number, number] | undefined) || [1, 1, 1];
            gl.uniform4f(this.loc(program, TINT_NAMES[index]), color[0], color[1], color[2], Number(params[key] || 0));
        });
        gl.uniform4f(
            this.loc(program, 'uEyeLight'),
            Number(params.eyeLightStyle || 0),
            Number(params.eyeLightAmount || 0),
            Number(params.eyeLightSize || 0),
            (Number(params.eyeLightRotate || 0) * Math.PI) / 2,
        );
        gl.uniform2f(this.loc(program, 'uEyeLightPos'), Number(params.eyeLightX || 0) * 0.6, -Number(params.eyeLightY || 0) * 0.6);
        gl.uniform1f(this.loc(program, 'uCompare'), compare ? 1 : 0);

        const bodyPack = this.body ? buildBodyOps(this.body, params) : null;
        const frames: Array<{ ox: number; oy: number; ux: number; uy: number; w: number; h: number; bound: [number, number]; ops: WarpOp[] }> = this.faces.map((face) => ({
            ...face.frame,
            bound: [FACE_REACH, FACE_REACH] as [number, number],
            ops: buildFaceOps(face.points, params),
        }));
        if (this.body && bodyPack) frames.push({ ...this.body.frame, bound: this.body.bound, ops: bodyPack.ops });

        this.opsData.fill(0);
        const frameA = new Float32Array(MAX_FRAMES * 4);
        const frameB = new Float32Array(MAX_FRAMES * 4);
        const ranges = new Int32Array(MAX_FRAMES * 2);
        for (let i = 0; i < MAX_FRAMES; i++) {
            frameA.set([0, 0, 1, 0], i * 4);
            frameB.set([1, 1, 0, 0], i * 4);
        }
        let cursor = 0;
        frames.forEach((frame, index) => {
            frameA.set([frame.ox, frame.oy, frame.ux, frame.uy], index * 4);
            frameB.set([frame.w, frame.h, frame.bound[0], frame.bound[1]], index * 4);
            ranges[index * 2] = cursor;
            for (const op of frame.ops) {
                if (cursor >= MAX_OPS) break;
                const base = cursor * 4;
                this.opsData[base] = op.cx;
                this.opsData[base + 1] = op.cy;
                this.opsData[base + 2] = op.rx;
                this.opsData[base + 3] = op.ry;
                this.opsData[MAX_OPS * 4 + base] = op.type;
                this.opsData[MAX_OPS * 4 + base + 1] = op.vx;
                this.opsData[MAX_OPS * 4 + base + 2] = op.vy;
                this.opsData[MAX_OPS * 4 + base + 3] = op.angle;
                cursor += 1;
            }
            ranges[index * 2 + 1] = cursor;
        });
        gl.bindTexture(gl.TEXTURE_2D, this.opsTexture);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, MAX_OPS, 2, gl.RGBA, gl.FLOAT, this.opsData);
        gl.uniform4fv(this.loc(program, 'uFrameA'), frameA);
        gl.uniform4fv(this.loc(program, 'uFrameB'), frameB);
        gl.uniform2iv(this.loc(program, 'uOpRange'), ranges);
        gl.uniform1i(this.loc(program, 'uFrameCount'), frames.length);
        const stretch: RowStretch | null = bodyPack?.stretch ?? null;
        gl.uniform1f(this.loc(program, 'uStretchOn'), stretch ? 1 : 0);
        gl.uniform4fv(this.loc(program, 'uStretchOut'), stretch ? stretch.out : [0, 0, 0, 0]);
        gl.uniform4fv(this.loc(program, 'uStretchSrc'), stretch ? stretch.src : [0, 0, 0, 0]);
        const warped = cursor > 0 || Boolean(stretch);
        gl.uniform1f(this.loc(program, 'uWarpOn'), warped ? 1 : 0);
    }

    private blur(sigma: number) {
        const gl = this.gl;
        const down = Math.max(1, sigma / 2.5);
        const bw = Math.max(4, Math.round(this.width / down));
        const bh = Math.max(4, Math.round(this.height / down));
        const make = () => {
            const tex = this.texture(gl.TEXTURE_2D, gl.LINEAR);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, bw, bh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            return tex;
        };
        const tmp = make();
        const out = make();
        const fbo = gl.createFramebuffer();
        gl.useProgram(this.blurProgram);
        gl.bindVertexArray(this.vao);
        gl.viewport(0, 0, bw, bh);
        gl.uniform1f(this.loc(this.blurProgram, 'uFlip'), 1);
        gl.uniform1i(this.loc(this.blurProgram, 'uTex'), 0);
        gl.uniform1f(this.loc(this.blurProgram, 'uSigma'), Math.max(0.5, sigma / down));
        gl.activeTexture(gl.TEXTURE0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        const pass = (from: WebGLTexture, to: WebGLTexture, dx: number, dy: number) => {
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, to, 0);
            gl.bindTexture(gl.TEXTURE_2D, from);
            gl.uniform2f(this.loc(this.blurProgram, 'uDir'), dx, dy);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        };
        pass(this.sourceTexture, tmp, 1 / bw, 0);
        pass(tmp, out, 0, 1 / bh);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(tmp);
        this.textures.delete(tmp);
        return out;
    }

    private maskArray(key: 'maskA' | 'maskB') {
        const gl = this.gl;
        const tex = this.texture(gl.TEXTURE_2D_ARRAY, gl.LINEAR);
        const layers = Math.max(1, this.faces.length);
        gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, MASK_SIZE, MASK_SIZE, layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        this.faces.forEach((face, index) => {
            gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, index, MASK_SIZE, MASK_SIZE, 1, gl.RGBA, gl.UNSIGNED_BYTE, face[key]);
        });
        return tex;
    }

    private bindStatic() {
        const gl = this.gl;
        const program = this.mainProgram;
        gl.useProgram(program);
        const units: Array<[string, number, WebGLTexture]> = [
            ['uSource', gl.TEXTURE_2D, this.sourceTexture],
            ['uSoft', gl.TEXTURE_2D, this.softTexture],
            ['uWide', gl.TEXTURE_2D, this.wideTexture],
            ['uOps', gl.TEXTURE_2D, this.opsTexture],
            ['uMaskA', gl.TEXTURE_2D_ARRAY, this.maskA],
            ['uMaskB', gl.TEXTURE_2D_ARRAY, this.maskB],
        ];
        units.forEach(([name, target, texture], unit) => {
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(target, texture);
            gl.uniform1i(this.loc(program, name), unit);
        });
        gl.uniform2f(this.loc(program, 'uImageSize'), this.width, this.height);
        gl.uniform1i(this.loc(program, 'uFaceCount'), this.faces.length);
        const regions = new Float32Array(MAX_FACES * 4);
        const tones = new Float32Array(MAX_FACES * 3);
        const irises = new Float32Array(MAX_FACES * 2 * 3);
        for (let i = 0; i < MAX_FACES; i++) regions.set([0, 0, 1, 1], i * 4);
        this.faces.forEach((face, index) => {
            regions.set([face.region.x, face.region.y, face.region.width, face.region.height], index * 4);
            tones.set(face.tone, index * 3);
            face.iris.forEach((iris, eye) => irises.set([iris.x, iris.y, iris.radius], (index * 2 + eye) * 3));
        });
        gl.uniform4fv(this.loc(program, 'uRegion'), regions);
        gl.uniform3fv(this.loc(program, 'uTone'), tones);
        gl.uniform3fv(this.loc(program, 'uIris'), irises);
    }

    private texture(target: number, filter: number) {
        const gl = this.gl;
        const tex = gl.createTexture();
        if (!tex) throw new Error('显存不足');
        this.textures.add(tex);
        gl.bindTexture(target, tex);
        gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? gl.NEAREST : gl.LINEAR);
        gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return tex;
    }

    private link(vert: string, frag: string) {
        const gl = this.gl;
        const compile = (type: number, source: string) => {
            const shader = gl.createShader(type);
            if (!shader) throw new Error('无法创建着色器');
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                const log = gl.getShaderInfoLog(shader);
                gl.deleteShader(shader);
                throw new Error(log || '着色器编译失败');
            }
            return shader;
        };
        const program = gl.createProgram();
        if (!program) throw new Error('无法创建着色程序');
        gl.attachShader(program, compile(gl.VERTEX_SHADER, vert));
        gl.attachShader(program, compile(gl.FRAGMENT_SHADER, frag));
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            const log = gl.getProgramInfoLog(program);
            gl.deleteProgram(program);
            throw new Error(log || '着色器链接失败');
        }
        this.programs.push(program);
        return program;
    }

    private loc(program: WebGLProgram, name: string) {
        const key = `${program === this.mainProgram ? 'm' : 'b'}:${name}`;
        if (!this.locations.has(key)) this.locations.set(key, this.gl.getUniformLocation(program, name));
        return this.locations.get(key) ?? null;
    }
}
