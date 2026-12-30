import type { RelightGeometry } from './relightLiveGeometry';
import type { RelightLightUniforms } from './relightLiveParams';

const VERT = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

const PREPARE = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outGeom;
uniform sampler2D uImage;
uniform sampler2D uGeomLow;
uniform vec2 uGeomSize;
uniform float uGuideLod;
uniform float uRangeSigma;

void main() {
  vec3 ref = texture(uImage, vUv).rgb;
  vec2 g = vUv * uGeomSize - 0.5;
  vec2 base = floor(g);
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int j = -1; j <= 2; j++) {
    for (int i = -1; i <= 2; i++) {
      vec2 cell = base + vec2(float(i), float(j));
      vec2 t = (cell + 0.5) / uGeomSize;
      vec2 dp = g - cell;
      float ws = exp(-dot(dp, dp) / 1.28);
      vec3 c = textureLod(uImage, t, uGuideLod).rgb - ref;
      float wr = exp(-dot(c, c) / (2.0 * uRangeSigma * uRangeSigma));
      float w = ws * wr + 1e-4 * ws;
      acc += texture(uGeomLow, t) * w;
      wsum += w;
    }
  }
  vec4 geo = acc / max(wsum, 1e-4);
  vec2 nxy = geo.xy * 2.0 - 1.0;
  float nz = sqrt(max(0.0, 1.0 - dot(nxy, nxy)));
  vec3 n = normalize(vec3(nxy, nz));
  outGeom = vec4(n.xy * 0.5 + 0.5, clamp(geo.zw, 0.0, 1.0));
}
`;

const RELIGHT = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uImage;
uniform sampler2D uGeom;
uniform vec3 uLightDir;
uniform vec3 uLightColor;
uniform float uKey;
uniform vec3 uFillDir;
uniform vec3 uFillColor;
uniform float uFill;
uniform float uAmbient;
uniform float uWrap;
uniform float uSpecular;
uniform float uDelight;
uniform float uShadeMean;
uniform int uShadowSteps;
uniform float uShadowStrength;
uniform float uDepthScale;
uniform float uMarchLength;
uniform float uAspect;
uniform float uRim;
uniform vec3 uRimColor;
uniform vec2 uRimDir;
uniform float uRimOmni;
uniform float uBgNear;

vec3 toLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 toSrgb(vec3 c) {
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
vec3 softClip(vec3 c) {
  const float knee = 0.8;
  vec3 over = max(c - knee, 0.0);
  return min(c, vec3(knee)) + (1.0 - knee) * (1.0 - exp(-over / (1.0 - knee)));
}
float heightAt(vec2 uv) {
  return texture(uGeom, uv).z * uDepthScale;
}
float softShadow(vec2 uv, float h0, vec3 L) {
  float planar = length(L.xy);
  if (uShadowSteps <= 0 || planar < 0.02 || L.z < 0.0) return 1.0;
  vec2 dir = L.xy / planar;
  float stepLen = uMarchLength / float(uShadowSteps);
  vec2 stepUv = dir * vec2(1.0, uAspect) * stepLen;
  float slope = L.z / planar;
  float res = 1.0;
  for (int i = 1; i <= 40; i++) {
    if (i > uShadowSteps) break;
    float t = float(i) * stepLen;
    vec2 p = uv + stepUv * float(i);
    if (p.x < 0.0 || p.y < 0.0 || p.x > 1.0 || p.y > 1.0) break;
    float gap = h0 + t * slope + 0.004 - heightAt(p);
    res = min(res, clamp(10.0 * gap / t, 0.0, 1.0));
    if (res <= 0.0) break;
  }
  return res * res * (3.0 - 2.0 * res);
}
float silhouette(vec2 uv) {
  float s = 0.0;
  for (int r = 0; r < 3; r++) {
    float radius = 0.005 * float(1 << r);
    float weight = 1.0 - 0.3 * float(r);
    for (int k = 0; k < 8; k++) {
      float a = float(k) * 0.7853982;
      vec2 d = vec2(cos(a), sin(a));
      float other = texture(uGeom, uv + d * vec2(1.0, uAspect) * radius).z;
      float bg = 1.0 - smoothstep(uBgNear + 0.02, uBgNear + 0.1, other);
      float w = mix(max(dot(d, uRimDir), 0.0), 1.0, uRimOmni);
      s = max(s, bg * w * weight);
    }
  }
  return s;
}
void main() {
  vec4 srcTexel = texture(uImage, vUv);
  vec4 g = texture(uGeom, vUv);
  vec2 nxy = g.xy * 2.0 - 1.0;
  vec3 n = normalize(vec3(nxy, sqrt(max(0.0, 1.0 - dot(nxy, nxy)))));
  float near = g.z;
  float shade = g.w;
  float fg = smoothstep(uBgNear, uBgNear + 0.12, near);
  n = normalize(mix(vec3(0.0, 0.0, 1.0), n, 0.3 + 0.7 * fg));
  vec3 src = toLinear(srcTexel.rgb);
  float shadeRel = clamp(shade / max(uShadeMean, 1e-3), 0.3, 2.5);
  vec3 albedo = src / mix(1.0, shadeRel, uDelight);
  vec3 L = normalize(uLightDir);
  float ndl = dot(n, L);
  float diffuse = clamp((ndl + uWrap) / (1.0 + uWrap), 0.0, 1.0);
  float shadow = diffuse > 0.0 ? softShadow(vUv, near * uDepthScale, L) : 1.0;
  float lit = diffuse * mix(1.0, shadow, uShadowStrength);
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float spec = uSpecular * pow(max(dot(n, H), 0.0), 32.0) * lit;
  float rim = 0.0;
  if (uRim > 0.0) {
    float fresnel = pow(1.0 - clamp(n.z, 0.0, 1.0), 2.0);
    rim = uRim * silhouette(vUv) * (0.4 + 0.6 * fresnel) * fg;
  }
  float fillLit = 0.0;
  if (uFill > 0.0) {
    vec3 F = normalize(uFillDir);
    fillLit = clamp((dot(n, F) + uWrap) / (1.0 + uWrap), 0.0, 1.0);
  }
  vec3 light = vec3(uAmbient) + uKey * uLightColor * lit + uFill * uFillColor * fillLit;
  float albedoLum = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
  spec *= fg * (0.25 + albedoLum);
  vec3 col = albedo * light + uLightColor * spec + uRimColor * rim * (2.0 * albedo + 0.06);
  outColor = vec4(toSrgb(softClip(col)), srcTexel.a);
}
`;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('relight: shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'relight: shader compile failed';
    gl.deleteShader(shader);
    throw new Error(log);
  }
  return shader;
}

function link(gl: WebGL2RenderingContext, source: string): WebGLProgram {
  const program = gl.createProgram();
  if (!program) throw new Error('relight: program');
  const vertex = compile(gl, gl.VERTEX_SHADER, VERT);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, source);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || 'relight: program link failed';
    gl.deleteProgram(program);
    throw new Error(log);
  }
  return program;
}

function texture2d(gl: WebGL2RenderingContext): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) throw new Error('relight: texture');
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return texture;
}

export class RelightLiveRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly prepareProgram: WebGLProgram;
  private readonly relightProgram: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly imageTex: WebGLTexture;
  private readonly geomLowTex: WebGLTexture;
  private geomTex: WebGLTexture | null = null;
  private fbo: WebGLFramebuffer | null = null;
  private preparedSize = { width: 0, height: 0 };
  private prepared = false;
  private directLow = false;
  private geometry: RelightGeometry | null = null;
  private imageSize = { width: 1, height: 1 };
  private guideLod = 0;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!gl) throw new Error('relight: WebGL2 unavailable');
    this.gl = gl;
    this.prepareProgram = link(gl, PREPARE);
    this.relightProgram = link(gl, RELIGHT);
    const vao = gl.createVertexArray();
    if (!vao) throw new Error('relight: vao');
    this.vao = vao;
    this.imageTex = texture2d(gl);
    this.geomLowTex = texture2d(gl);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
  }

  setSource(bitmap: ImageBitmap, geometry: RelightGeometry): void {
    const gl = this.gl;
    this.geometry = geometry;
    this.imageSize = { width: bitmap.width || 1, height: bitmap.height || 1 };
    // ImageBitmap 上传会忽略 UNPACK_FLIP_Y，预览会上下颠倒。先画到 canvas 再上传，翻转才生效。
    const image = document.createElement('canvas');
    image.width = this.imageSize.width;
    image.height = this.imageSize.height;
    const ctx = image.getContext('2d');
    if (!ctx) throw new Error('relight: 2d');
    ctx.drawImage(bitmap, 0, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, this.geomLowTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      geometry.width,
      geometry.height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      geometry.packed,
    );
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    this.guideLod = Math.max(0, Math.log2(Math.max(bitmap.width, bitmap.height) / Math.max(geometry.width, geometry.height)));
    this.prepared = false;
  }

  render(
    width: number,
    height: number,
    lights: RelightLightUniforms,
    quality: 'interactive' | 'final',
  ): void {
    const geometry = this.geometry;
    if (!geometry || width < 2 || height < 2) return;
    const gl = this.gl;
    const canvas = gl.canvas as HTMLCanvasElement;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      this.prepared = false;
    }
    if (this.preparedSize.width !== width || this.preparedSize.height !== height) {
      this.allocateTarget(width, height);
      this.prepared = false;
    }
    if (!this.prepared) this.prepare(width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.relightProgram);
    const loc = (name: string) => gl.getUniformLocation(this.relightProgram, name);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTex);
    gl.uniform1i(loc('uImage'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.directLow ? this.geomLowTex : this.geomTex);
    gl.uniform1i(loc('uGeom'), 1);
    gl.uniform3f(loc('uLightDir'), lights.lightDir[0], lights.lightDir[1], lights.lightDir[2]);
    gl.uniform3f(loc('uLightColor'), lights.lightColor[0], lights.lightColor[1], lights.lightColor[2]);
    gl.uniform1f(loc('uKey'), lights.key);
    gl.uniform3f(loc('uFillDir'), lights.fillDir[0], lights.fillDir[1], lights.fillDir[2]);
    gl.uniform3f(loc('uFillColor'), lights.fillColor[0], lights.fillColor[1], lights.fillColor[2]);
    gl.uniform1f(loc('uFill'), lights.fill);
    gl.uniform1f(loc('uAmbient'), lights.ambient);
    gl.uniform1f(loc('uWrap'), lights.wrap);
    gl.uniform1f(loc('uSpecular'), lights.specular);
    gl.uniform1f(loc('uDelight'), geometry.delight);
    gl.uniform1f(loc('uShadeMean'), geometry.shadeMean);
    gl.uniform1i(loc('uShadowSteps'), quality === 'final' ? 28 : 10);
    gl.uniform1f(loc('uShadowStrength'), lights.shadowStrength);
    gl.uniform1f(loc('uDepthScale'), 0.18);
    gl.uniform1f(loc('uMarchLength'), 0.3);
    gl.uniform1f(loc('uAspect'), this.imageSize.width / this.imageSize.height);
    gl.uniform1f(loc('uRim'), lights.rim);
    gl.uniform3f(loc('uRimColor'), lights.rimColor[0], lights.rimColor[1], lights.rimColor[2]);
    gl.uniform2f(loc('uRimDir'), lights.rimDir[0], lights.rimDir[1]);
    gl.uniform1f(loc('uRimOmni'), lights.rimOmni);
    gl.uniform1f(loc('uBgNear'), geometry.bgNear);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteTexture(this.imageTex);
    gl.deleteTexture(this.geomLowTex);
    if (this.geomTex) gl.deleteTexture(this.geomTex);
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    gl.deleteProgram(this.prepareProgram);
    gl.deleteProgram(this.relightProgram);
    gl.deleteVertexArray(this.vao);
    this.geometry = null;
  }

  private allocateTarget(width: number, height: number): void {
    const gl = this.gl;
    if (!this.geomTex) this.geomTex = texture2d(gl);
    if (!this.fbo) {
      const fbo = gl.createFramebuffer();
      if (!fbo) throw new Error('relight: framebuffer');
      this.fbo = fbo;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.geomTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.geomTex, 0);
    this.preparedSize = { width, height };
  }

  private prepare(width: number, height: number): void {
    const geometry = this.geometry;
    if (!geometry || !this.fbo) return;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.directLow = true;
      this.prepared = true;
      return;
    }
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.prepareProgram);
    const loc = (name: string) => gl.getUniformLocation(this.prepareProgram, name);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTex);
    gl.uniform1i(loc('uImage'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.geomLowTex);
    gl.uniform1i(loc('uGeomLow'), 1);
    gl.uniform2f(loc('uGeomSize'), geometry.width, geometry.height);
    gl.uniform1f(loc('uGuideLod'), this.guideLod);
    gl.uniform1f(loc('uRangeSigma'), 0.1);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.directLow = false;
    this.prepared = true;
  }
}
