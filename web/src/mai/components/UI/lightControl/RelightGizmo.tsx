/**
 * qiaodomayi 3D 光位球：玻璃壳、经纬线、图片平面、光锥/灯泡、松手吸附 45° 网格。
 * 数值与交互对齐原包 RelightFeature（01_打光面板完整源码.js）。
 */
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  brightnessToIntensity,
  lightColorFromTemperature,
  nearestRimPresetFromAngle,
  RIM_PRESETS,
  SNAP_AZIMUTHS,
  SNAP_ELEVATIONS,
  snapAzimuth,
  snapElevation,
  type RimPreset,
} from './relightMapping';
import { isRelightLocalDiskUrl, loadRelightBitmap } from './relightPreviewSource';
import type { LightViewMode } from './types';

const CANVAS_SIZE = 256;
const SPHERE_RADIUS = 6;
const HIT_RADIUS = SPHERE_RADIUS * 1.04;
const GRAB_PIXELS = 22;
const LATITUDES = SNAP_AZIMUTHS;
const LONGITUDES = SNAP_ELEVATIONS;
const LINE_SEGMENTS = 64;
const CAMERA = {
  perspective: { pos: new THREE.Vector3(11, 8, 10), lookAt: new THREE.Vector3(0, 0, 0) },
  front: { pos: new THREE.Vector3(0, 1, 15), lookAt: new THREE.Vector3(0, 0, 0) },
};

const SHELL_VERTEX = `
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vViewDir = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const SHELL_FRAGMENT = `
  uniform vec3 baseColor;
  uniform float shadowIntensity;
  uniform float centerAlpha;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    float nDotV = max(dot(vNormal, vViewDir), 0.0);
    float edge = pow(1.0 - nDotV, 2.0);
    vec3 col = mix(baseColor, vec3(0.0), edge * 0.5);
    float a = centerAlpha + edge * shadowIntensity;
    gl_FragColor = vec4(col, a);
  }
`;

const LINE_VERTEX = `
  attribute vec3 color;
  attribute float opacityAttr;
  varying vec3 vColor;
  varying float vOpacity;
  void main() {
    vColor = color;
    vOpacity = opacityAttr;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const LINE_FRAGMENT = `
  uniform float globalOpacity;
  varying vec3 vColor;
  varying float vOpacity;
  void main() {
    gl_FragColor = vec4(vColor, vOpacity * globalOpacity);
  }
`;

const CONE_VERTEX = `
  varying vec2 vUv;
  varying float vHeight;
  void main() {
    vUv = uv;
    vHeight = (position.y + 3.0) / 6.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CONE_FRAGMENT = `
  uniform vec3 lightColor;
  uniform float opacity;
  uniform float time;
  varying vec2 vUv;
  varying float vHeight;
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  void main() {
    float falloff = pow(vHeight, 2.5);
    float lat = abs(vUv.x - 0.5) * 2.0;
    float core = pow(1.0 - lat, 4.0);
    float fringe = pow(1.0 - lat, 0.8);
    float grain = hash(vUv + time * 0.05) * 0.12;
    vec3 base = mix(lightColor, vec3(1.0), pow(vHeight, 8.0) * 0.8);
    float a = (core * 2.0 + fringe * 2.0) * falloff * opacity;
    a *= (0.9 + grain);
    a *= smoothstep(0.0, 0.15, vHeight);
    gl_FragColor = vec4(base, a);
  }
`;

const BULB_VERTEX = `
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying vec3 vWorldNormal;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vWorldNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vViewDir = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const BULB_FRAGMENT = `
  uniform vec3 lightColor;
  uniform float rimPower;
  uniform float rimIntensity;
  uniform float glowIntensity;
  uniform vec3 lightDir;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying vec3 vWorldNormal;
  void main() {
    float rim = 1.0 - max(0.0, dot(vNormal, vViewDir));
    rim = pow(rim, rimPower) * rimIntensity;
    float dotL = dot(vWorldNormal, -lightDir);
    float fg = pow(max(0.0, dotL), 1.5) * 1.5;
    float crescent = rim * max(0.0, dotL + 0.5);
    vec3 col = vec3(0.01) + lightColor * (fg + crescent);
    col += pow(max(0.0, dotL), 6.0) * 0.5;
    gl_FragColor = vec4(col, 1.0);
  }
`;

export interface RelightGizmoProps {
  azimuthDeg: number;
  elevationDeg: number;
  viewMode: LightViewMode;
  imageSrc?: string;
  lightColor?: string;
  brightnessPercent?: number;
  rimEnabled?: boolean;
  rimAzimuthDeg?: number;
  rimElevationDeg?: number;
  disabled?: boolean;
  onAngleChange: (azimuthDeg: number, elevationDeg: number) => void;
  onRimPresetChange?: (preset: RimPreset) => void;
  onDragTargetChange?: (target: 'main' | 'rim') => void;
}

type DragTarget = 'main' | 'rim';

interface LineUserData {
  azimuth?: number;
  elevation?: number;
  points: THREE.Vector3[];
}

interface GizmoState {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  shell: THREE.Mesh;
  meridians: Map<number, THREE.Line>;
  parallels: Map<number, THREE.Line>;
  dots: THREE.Sprite[];
  lightGroup: THREE.Group;
  bulb: THREE.Mesh;
  cone: THREE.Mesh;
  pointLight: THREE.PointLight;
  targetMesh: THREE.Mesh;
  targetFrontMat: THREE.MeshStandardMaterial;
  rimGroup: THREE.Group;
  rimBulb: THREE.Mesh;
  rimCone: THREE.Mesh;
  rimPointLight: THREE.PointLight;
  dotTexture: THREE.CanvasTexture;
  rimEnabled: boolean;
  rimDispAz: number;
  rimDispEl: number;
  rimTAz: number;
  rimTEl: number;
  rimOpacity: number;
  dragTarget: DragTarget;
  tColor: THREE.Color;
  dispColor: THREE.Color;
  tIntensity: number;
  dispIntensity: number;
  dispAz: number;
  dispEl: number;
  tAz: number;
  tEl: number;
  dragging: boolean;
  bulbScale: number;
  camPos: THREE.Vector3;
  camLook: THREE.Vector3;
}

function spherical(azimuthDeg: number, elevationDeg: number, radius = SPHERE_RADIUS) {
  const azimuth = azimuthDeg * Math.PI / 180;
  const polar = (90 - elevationDeg) * Math.PI / 180;
  return new THREE.Vector3(
    radius * Math.sin(polar) * Math.sin(azimuth),
    radius * Math.cos(polar),
    radius * Math.sin(polar) * Math.cos(azimuth),
  );
}

function worldToAzEl(point: THREE.Vector3) {
  const radius = point.length() || 1;
  const elevationDeg = Math.asin(THREE.MathUtils.clamp(point.y / radius, -1, 1)) * 180 / Math.PI;
  let azimuthDeg = Math.atan2(point.x, point.z) * 180 / Math.PI;
  if (azimuthDeg < 0) azimuthDeg += 360;
  return { azimuthDeg, elevationDeg };
}

function raySphereHits(ray: THREE.Ray, radius: number) {
  const origin = ray.origin;
  const direction = ray.direction;
  const aligned = origin.dot(direction);
  const discriminant = aligned * aligned - (origin.lengthSq() - radius * radius);
  if (discriminant < 0) return null;
  const root = Math.sqrt(discriminant);
  const tNear = -aligned - root;
  const tFar = -aligned + root;
  return {
    near: tNear >= 0 ? origin.clone().addScaledVector(direction, tNear) : null,
    far: tFar >= 0 ? origin.clone().addScaledVector(direction, tFar) : null,
  };
}

/** 射线打在球面上：拖动时贴着上一帧，避免前后半球来回跳；未命中则贴到剪影边缘。 */
function raySpherePoint(ray: THREE.Ray, radius: number, previous?: THREE.Vector3 | null) {
  const hits = raySphereHits(ray, radius);
  if (hits) {
    const { near, far } = hits;
    if (previous && near && far) {
      return near.distanceToSquared(previous) <= far.distanceToSquared(previous) ? near : far;
    }
    if (previous && far && !near) return far;
    if (near) return near;
    if (far) return far;
  }

  const closest = ray.origin.clone().addScaledVector(ray.direction, -ray.origin.dot(ray.direction));
  if (closest.lengthSq() < 1e-8) return ray.direction.clone().multiplyScalar(radius);
  return closest.normalize().multiplyScalar(radius);
}

function makeLine(points: THREE.Vector3[]) {
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  const count = points.length;
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('opacityAttr', new THREE.BufferAttribute(new Float32Array(count), 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { globalOpacity: { value: 0 } },
    vertexShader: LINE_VERTEX,
    fragmentShader: LINE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  return new THREE.Line(geometry, material);
}

function makeCone(radiusTop: number) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      lightColor: { value: new THREE.Color('#F3F9FC') },
      opacity: { value: 0 },
      time: { value: 0 },
    },
    vertexShader: CONE_VERTEX,
    fragmentShader: CONE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(new THREE.ConeGeometry(radiusTop, SPHERE_RADIUS, 128, 1, true), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.z = SPHERE_RADIUS / 2;
  return mesh;
}

function makeBulb(radius: number) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      lightColor: { value: new THREE.Color('#F3F9FC') },
      rimPower: { value: 3 },
      rimIntensity: { value: 1.5 },
      glowIntensity: { value: 0.3 },
      lightDir: { value: new THREE.Vector3() },
    },
    vertexShader: BULB_VERTEX,
    fragmentShader: BULB_FRAGMENT,
    transparent: true,
    depthWrite: true,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 48), material);
}

function paintLine(line: THREE.Line, lightPos: THREE.Vector3, hex: number, wide: boolean) {
  const points = (line.userData as LineUserData).points;
  const colors = line.geometry.getAttribute('color');
  const opacities = line.geometry.getAttribute('opacityAttr');
  const color = new THREE.Color(hex);
  const reach = wide ? SPHERE_RADIUS * 1.2 : SPHERE_RADIUS * 1.5;
  const power = wide ? 3 : 2;
  for (let index = 0; index < points.length; index += 1) {
    const falloff = Math.max(0, 1 - points[index].distanceTo(lightPos) / reach) ** power;
    colors.setXYZ(index, color.r * falloff, color.g * falloff, color.b * falloff);
    opacities.setX(index, falloff);
  }
  colors.needsUpdate = true;
  opacities.needsUpdate = true;
}

function placeLight(group: THREE.Group, bulb: THREE.Mesh, azimuth: number, elevation: number, scale: number) {
  const position = spherical(azimuth, elevation);
  group.position.copy(position);
  group.lookAt(0, 0, 0);
  const material = bulb.material as THREE.ShaderMaterial;
  material.uniforms.lightDir.value.copy(position).normalize();
  bulb.scale.setScalar(scale);
}

function createDotTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(canvas);
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.4, 'rgba(255,255,255,0.8)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

function createScene(container: HTMLDivElement): GizmoState {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.copy(CAMERA.front.pos);
  camera.lookAt(CAMERA.front.lookAt);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setSize(CANVAS_SIZE, CANVAS_SIZE);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.style.display = 'block';
  container.appendChild(renderer.domElement);

  const shell = new THREE.Mesh(
    new THREE.SphereGeometry(SPHERE_RADIUS * 1.01, 64, 64),
    new THREE.ShaderMaterial({
      uniforms: {
        baseColor: { value: new THREE.Color(0xcccccc) },
        shadowIntensity: { value: 0.85 },
        centerAlpha: { value: 0.08 },
      },
      vertexShader: SHELL_VERTEX,
      fragmentShader: SHELL_FRAGMENT,
      transparent: true,
      side: THREE.FrontSide,
      depthWrite: false,
    }),
  );
  scene.add(shell);

  const meridians = new Map<number, THREE.Line>();
  LATITUDES.forEach((azimuthDeg) => {
    const points: THREE.Vector3[] = [];
    const azimuth = azimuthDeg * Math.PI / 180;
    for (let step = 0; step <= LINE_SEGMENTS; step += 1) {
      const polar = (90 - (-90 + step / LINE_SEGMENTS * 180)) * Math.PI / 180;
      points.push(new THREE.Vector3(
        SPHERE_RADIUS * Math.sin(polar) * Math.sin(azimuth),
        SPHERE_RADIUS * Math.cos(polar),
        SPHERE_RADIUS * Math.sin(polar) * Math.cos(azimuth),
      ));
    }
    const line = makeLine(points);
    line.userData = { azimuth: azimuthDeg, points };
    scene.add(line);
    meridians.set(azimuthDeg, line);
  });

  const parallels = new Map<number, THREE.Line>();
  LONGITUDES.forEach((elevationDeg) => {
    const points: THREE.Vector3[] = [];
    const polar = (90 - elevationDeg) * Math.PI / 180;
    const y = SPHERE_RADIUS * Math.cos(polar);
    const ring = SPHERE_RADIUS * Math.sin(polar);
    for (let step = 0; step <= LINE_SEGMENTS; step += 1) {
      const angle = step / LINE_SEGMENTS * Math.PI * 2;
      points.push(new THREE.Vector3(ring * Math.sin(angle), y, ring * Math.cos(angle)));
    }
    const line = makeLine(points);
    line.userData = { elevation: elevationDeg, points };
    scene.add(line);
    parallels.set(elevationDeg, line);
  });

  const dotTexture = createDotTexture();
  const dots: THREE.Sprite[] = [];
  LONGITUDES.forEach((elevationDeg) => {
    LATITUDES.forEach((azimuthDeg) => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: dotTexture,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }));
      sprite.position.copy(spherical(azimuthDeg, elevationDeg));
      sprite.scale.set(0.2, 0.2, 1);
      sprite.userData = { azimuth: azimuthDeg, elevation: elevationDeg };
      scene.add(sprite);
      dots.push(sprite);
    });
  });

  const targetFrontMat = new THREE.MeshStandardMaterial({ color: 0xe0e0e0, roughness: 0.5, metalness: 0.1 });
  const targetSideMat = new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.7, metalness: 0.05 });
  const targetMesh = new THREE.Mesh(
    new THREE.BoxGeometry(4, 4, 0.2),
    [targetSideMat, targetSideMat, targetSideMat, targetSideMat, targetFrontMat, targetFrontMat],
  );
  targetMesh.castShadow = true;
  targetMesh.receiveShadow = true;
  targetMesh.visible = false;
  scene.add(targetMesh);
  scene.add(new THREE.AmbientLight(0xffffff, 0.8));

  const lightGroup = new THREE.Group();
  const pointLight = new THREE.PointLight(0xf3f9fc, 6, 0);
  pointLight.castShadow = true;
  pointLight.shadow.mapSize.set(1024, 1024);
  pointLight.shadow.bias = -0.001;
  const cone = makeCone(2.5);
  const bulb = makeBulb(0.4);
  lightGroup.add(pointLight, cone, bulb);
  scene.add(lightGroup);

  const rimGroup = new THREE.Group();
  const rimPointLight = new THREE.PointLight(0xf3f9fc, 3, 0);
  rimPointLight.castShadow = false;
  const rimCone = makeCone(2);
  const rimBulb = makeBulb(0.3);
  rimGroup.add(rimPointLight, rimCone, rimBulb);
  rimGroup.visible = false;
  scene.add(rimGroup);

  return {
    scene,
    camera,
    renderer,
    shell,
    meridians,
    parallels,
    dots,
    lightGroup,
    bulb,
    cone,
    pointLight,
    targetMesh,
    targetFrontMat,
    rimGroup,
    rimBulb,
    rimCone,
    rimPointLight,
    dotTexture,
    rimEnabled: false,
    rimDispAz: 180,
    rimDispEl: 0,
    rimTAz: 180,
    rimTEl: 0,
    rimOpacity: 0,
    dragTarget: 'main',
    tColor: new THREE.Color('#F3F9FC'),
    dispColor: new THREE.Color('#F3F9FC'),
    tIntensity: 1,
    dispIntensity: 1,
    dispAz: 0,
    dispEl: 0,
    tAz: 0,
    tEl: 0,
    dragging: false,
    bulbScale: 1,
    camPos: CAMERA.front.pos.clone(),
    camLook: CAMERA.front.lookAt.clone(),
  };
}

function updateGuides(state: GizmoState) {
  const activeAz = snapAzimuth(state.tAz);
  const activeEl = snapElevation(state.tEl);
  const lightPos = state.lightGroup.position;
  const colorHex = state.dispColor.getHex();
  const shell = state.shell.material as THREE.ShaderMaterial;

  if (state.dragging) {
    shell.uniforms.shadowIntensity.value = THREE.MathUtils.lerp(shell.uniforms.shadowIntensity.value, 0.3, 0.1);
    shell.uniforms.centerAlpha.value = THREE.MathUtils.lerp(shell.uniforms.centerAlpha.value, 0.05, 0.1);
    state.meridians.forEach((line, azimuth) => {
      const active = azimuth === activeAz;
      const material = line.material as THREE.ShaderMaterial;
      material.uniforms.globalOpacity.value = THREE.MathUtils.lerp(material.uniforms.globalOpacity.value, active ? 1 : 0.3, 0.15);
      paintLine(line, lightPos, active ? colorHex : 0x444444, false);
    });
    state.parallels.forEach((line, elevation) => {
      const active = elevation === activeEl;
      const material = line.material as THREE.ShaderMaterial;
      material.uniforms.globalOpacity.value = THREE.MathUtils.lerp(material.uniforms.globalOpacity.value, active ? 1 : 0.3, 0.15);
      paintLine(line, lightPos, active ? colorHex : 0x444444, false);
    });
    state.dots.forEach((dot) => {
      const { azimuth, elevation } = dot.userData as { azimuth: number; elevation: number };
      const active = azimuth === activeAz && elevation === activeEl;
      let opacity = active ? 1 : 0.35;
      if (dot.position.z < 0) opacity *= 0.5;
      (dot.material as THREE.SpriteMaterial).opacity = THREE.MathUtils.lerp(
        (dot.material as THREE.SpriteMaterial).opacity,
        opacity,
        0.15,
      );
      (dot.material as THREE.SpriteMaterial).color.setHex(active ? colorHex : 0x777777);
    });
  } else {
    shell.uniforms.shadowIntensity.value = THREE.MathUtils.lerp(shell.uniforms.shadowIntensity.value, 0.45, 0.05);
    shell.uniforms.centerAlpha.value = THREE.MathUtils.lerp(shell.uniforms.centerAlpha.value, 0.08, 0.05);
    state.meridians.forEach((line, azimuth) => {
      const active = azimuth === activeAz;
      const material = line.material as THREE.ShaderMaterial;
      material.uniforms.globalOpacity.value = THREE.MathUtils.lerp(material.uniforms.globalOpacity.value, active ? 0.7 : 0, 0.1);
      if (active) paintLine(line, lightPos, colorHex, true);
    });
    state.parallels.forEach((line, elevation) => {
      const active = elevation === activeEl;
      const material = line.material as THREE.ShaderMaterial;
      material.uniforms.globalOpacity.value = THREE.MathUtils.lerp(material.uniforms.globalOpacity.value, active ? 0.7 : 0, 0.1);
      if (active) paintLine(line, lightPos, colorHex, true);
    });
    state.dots.forEach((dot) => {
      const { azimuth, elevation } = dot.userData as { azimuth: number; elevation: number };
      let opacity = azimuth === activeAz || elevation === activeEl ? 0.25 : 0;
      if (dot.position.z < 0) opacity *= 0.5;
      (dot.material as THREE.SpriteMaterial).opacity = THREE.MathUtils.lerp(
        (dot.material as THREE.SpriteMaterial).opacity,
        opacity,
        0.1,
      );
      (dot.material as THREE.SpriteMaterial).color.setHex(0x999999);
    });
  }

  const coneUniforms = (state.cone.material as THREE.ShaderMaterial).uniforms;
  coneUniforms.opacity.value = THREE.MathUtils.lerp(
    coneUniforms.opacity.value,
    (state.dragging ? 0.7 : 0.45) * state.dispIntensity,
    0.1,
  );
  coneUniforms.time.value = performance.now() * 0.001;
  const bulbUniforms = (state.bulb.material as THREE.ShaderMaterial).uniforms;
  bulbUniforms.rimIntensity.value = THREE.MathUtils.lerp(bulbUniforms.rimIntensity.value, state.dragging ? 2.5 : 1.5, 0.15);
  bulbUniforms.glowIntensity.value = THREE.MathUtils.lerp(bulbUniforms.glowIntensity.value, state.dragging ? 0.6 : 0.3, 0.15);

  state.rimOpacity = THREE.MathUtils.lerp(state.rimOpacity, state.rimEnabled ? 1 : 0, 0.1);
  state.rimGroup.visible = state.rimOpacity > 0.01;
  if (state.rimGroup.visible) {
    const rimCone = (state.rimCone.material as THREE.ShaderMaterial).uniforms;
    rimCone.opacity.value = state.rimOpacity * 0.35;
    rimCone.time.value = performance.now() * 0.001;
    const rimBulb = (state.rimBulb.material as THREE.ShaderMaterial).uniforms;
    rimBulb.rimIntensity.value = 1.5 * state.rimOpacity;
    rimBulb.glowIntensity.value = 0.3 * state.rimOpacity;
    state.rimPointLight.intensity = 3 * state.rimOpacity;
  }
}

function disposeScene(state: GizmoState) {
  state.renderer.dispose();
  state.renderer.domElement.remove();
  state.dotTexture.dispose();
  state.scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    materials.forEach((material) => material?.dispose?.());
  });
}

export function RelightGizmo(props: RelightGizmoProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<GizmoState | null>(null);
  const dragPrevRef = useRef(new THREE.Vector3());
  const ndcRef = useRef(new THREE.Vector2());
  const raycasterRef = useRef(new THREE.Raycaster());
  const [isDragging, setIsDragging] = useState(false);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const state = createScene(mount);
    stateRef.current = state;
    state.tAz = propsRef.current.azimuthDeg;
    state.tEl = propsRef.current.elevationDeg;
    state.dispAz = propsRef.current.azimuthDeg;
    state.dispEl = propsRef.current.elevationDeg;
    placeLight(state.lightGroup, state.bulb, state.dispAz, state.dispEl, 1);
    state.rimEnabled = !!propsRef.current.rimEnabled;
    state.rimTAz = propsRef.current.rimAzimuthDeg ?? 180;
    state.rimTEl = propsRef.current.rimElevationDeg ?? 0;
    state.rimDispAz = state.rimTAz;
    state.rimDispEl = state.rimTEl;
    placeLight(state.rimGroup, state.rimBulb, state.rimDispAz, state.rimDispEl, 1);

    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      state.camera.position.lerp(state.camPos, 0.08);
      state.camera.lookAt(state.camLook);
      const ease = state.dragging ? 0.72 : 0.12;
      if (state.dragging && state.dragTarget === 'main') {
        state.dispAz = state.tAz;
        state.dispEl = state.tEl;
      } else {
        let deltaAz = state.tAz - state.dispAz;
        if (deltaAz > 180) deltaAz -= 360;
        if (deltaAz < -180) deltaAz += 360;
        state.dispAz += deltaAz * ease;
        state.dispEl += (state.tEl - state.dispEl) * ease;
      }
      state.bulbScale += (1 - state.bulbScale) * 0.12;
      placeLight(state.lightGroup, state.bulb, state.dispAz, state.dispEl, state.bulbScale);

      if (state.dragging && state.dragTarget === 'rim') {
        state.rimDispAz = state.rimTAz;
        state.rimDispEl = state.rimTEl;
      } else {
        let rimDelta = state.rimTAz - state.rimDispAz;
        if (rimDelta > 180) rimDelta -= 360;
        if (rimDelta < -180) rimDelta += 360;
        state.rimDispAz += rimDelta * 0.12;
        state.rimDispEl += (state.rimTEl - state.rimDispEl) * 0.12;
      }
      placeLight(state.rimGroup, state.rimBulb, state.rimDispAz, state.rimDispEl, 1);

      state.dispColor.lerp(state.tColor, 0.1);
      state.dispIntensity += (state.tIntensity - state.dispIntensity) * 0.1;
      const bulbUniforms = (state.bulb.material as THREE.ShaderMaterial).uniforms;
      bulbUniforms.lightColor.value.copy(state.dispColor);
      bulbUniforms.glowIntensity.value = 0.3 * state.dispIntensity;
      (state.cone.material as THREE.ShaderMaterial).uniforms.lightColor.value.copy(state.dispColor);
      state.pointLight.color.copy(state.dispColor);
      state.pointLight.intensity = 6 * state.dispIntensity;
      (state.rimBulb.material as THREE.ShaderMaterial).uniforms.lightColor.value.copy(state.dispColor);
      (state.rimCone.material as THREE.ShaderMaterial).uniforms.lightColor.value.copy(state.dispColor);
      state.rimPointLight.color.copy(state.dispColor);
      updateGuides(state);
      state.renderer.render(state.scene, state.camera);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      disposeScene(state);
      stateRef.current = null;
    };
  }, []);

  useEffect(() => {
    const state = stateRef.current;
    if (!state || state.dragging) return;
    state.tAz = props.azimuthDeg;
    state.tEl = props.elevationDeg;
  }, [props.azimuthDeg, props.elevationDeg]);

  useEffect(() => {
    const state = stateRef.current;
    if (!state) return;
    state.tColor.set(props.lightColor ?? lightColorFromTemperature(5600));
  }, [props.lightColor]);

  useEffect(() => {
    const state = stateRef.current;
    if (!state) return;
    state.tIntensity = brightnessToIntensity(props.brightnessPercent ?? 50);
  }, [props.brightnessPercent]);

  useEffect(() => {
    const state = stateRef.current;
    if (!state) return;
    const camera = CAMERA[props.viewMode] ?? CAMERA.perspective;
    state.camPos.copy(camera.pos);
    state.camLook.copy(camera.lookAt);
  }, [props.viewMode]);

  useEffect(() => {
    const state = stateRef.current;
    if (!state || state.dragging) return;
    state.rimEnabled = !!props.rimEnabled;
    state.rimTAz = props.rimAzimuthDeg ?? 180;
    state.rimTEl = props.rimElevationDeg ?? 0;
  }, [props.rimEnabled, props.rimAzimuthDeg, props.rimElevationDeg]);

  useEffect(() => {
    const state = stateRef.current;
    if (!state || !props.imageSrc) return;
    let disposed = false;
    const applyTexture = (texture: THREE.Texture, width: number, height: number) => {
      if (disposed || !stateRef.current) {
        texture.dispose();
        return;
      }
      texture.colorSpace = THREE.SRGBColorSpace;
      state.targetFrontMat.map = texture;
      state.targetFrontMat.color.set(0xffffff);
      state.targetFrontMat.needsUpdate = true;
      const ratio = width / Math.max(1, height);
      if (ratio > 1) state.targetMesh.scale.set(1, 1 / ratio, 1);
      else state.targetMesh.scale.set(ratio, 1, 1);
      state.targetMesh.visible = true;
    };
    if (isRelightLocalDiskUrl(props.imageSrc)) {
      void loadRelightBitmap(props.imageSrc)
        .then((bitmap) => {
          if (disposed) {
            bitmap.close();
            return;
          }
          const canvas = document.createElement('canvas');
          canvas.width = bitmap.width || 1;
          canvas.height = bitmap.height || 1;
          const context = canvas.getContext('2d');
          if (!context) {
            bitmap.close();
            return;
          }
          context.drawImage(bitmap, 0, 0);
          const width = bitmap.width || 1;
          const height = bitmap.height || 1;
          bitmap.close();
          applyTexture(new THREE.CanvasTexture(canvas), width, height);
        })
        .catch(() => {
          /* 读盘失败时保持空卡片，节点上的实时预览另走同一条读盘路径 */
        });
    } else {
      const loader = new THREE.TextureLoader();
      if (!props.imageSrc.startsWith('blob:') && !props.imageSrc.startsWith('data:')) {
        loader.setCrossOrigin('anonymous');
      }
      loader.load(props.imageSrc, (texture) => {
        const image = texture.image as { width?: number; height?: number };
        applyTexture(texture, image.width || 1, image.height || 1);
      });
    }
    return () => {
      disposed = true;
      if (state.targetFrontMat.map) {
        state.targetFrontMat.map.dispose();
        state.targetFrontMat.map = null;
        state.targetFrontMat.needsUpdate = true;
      }
    };
  }, [props.imageSrc]);

  const pointerRay = (clientX: number, clientY: number) => {
    const state = stateRef.current;
    const mount = mountRef.current;
    if (!state || !mount) return null;
    const rect = mount.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    ndcRef.current.set(
      (clientX - rect.left) / rect.width * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    state.camera.updateMatrixWorld();
    raycasterRef.current.setFromCamera(ndcRef.current, state.camera);
    return raycasterRef.current.ray;
  };

  const screenDistanceTo = (clientX: number, clientY: number, object: THREE.Object3D) => {
    const state = stateRef.current;
    const mount = mountRef.current;
    if (!state || !mount) return Number.POSITIVE_INFINITY;
    const rect = mount.getBoundingClientRect();
    state.camera.updateMatrixWorld();
    const projected = object.getWorldPosition(new THREE.Vector3()).project(state.camera);
    const screenX = (projected.x * 0.5 + 0.5) * rect.width + rect.left;
    const screenY = (-projected.y * 0.5 + 0.5) * rect.height + rect.top;
    return Math.hypot(clientX - screenX, clientY - screenY);
  };

  const applyPointer = (clientX: number, clientY: number, target: DragTarget, grabExisting: boolean) => {
    const state = stateRef.current;
    const ray = pointerRay(clientX, clientY);
    if (!state || !ray) return;
    const previous = grabExisting ? dragPrevRef.current : null;
    const point = raySpherePoint(ray, HIT_RADIUS, previous);
    point.normalize().multiplyScalar(SPHERE_RADIUS);
    dragPrevRef.current.copy(point);
    const { azimuthDeg, elevationDeg } = worldToAzEl(point);
    if (target === 'rim') {
      state.rimTAz = 180;
      state.rimTEl = THREE.MathUtils.clamp(elevationDeg, -45, 45);
      return;
    }
    state.tAz = azimuthDeg;
    state.tEl = THREE.MathUtils.clamp(elevationDeg, -90, 90);
  };

  const hitRim = (clientX: number, clientY: number) => {
    const state = stateRef.current;
    if (!state?.rimEnabled || !state.rimGroup.visible) return false;
    return screenDistanceTo(clientX, clientY, state.rimBulb) <= GRAB_PIXELS;
  };

  const endDrag = () => {
    const state = stateRef.current;
    if (!state?.dragging) return;
    const latest = propsRef.current;
    if (state.dragTarget === 'rim') {
      const preset = nearestRimPresetFromAngle(state.rimTAz, state.rimTEl);
      const snapped = RIM_PRESETS[preset];
      state.rimTAz = snapped.azimuthDeg;
      state.rimTEl = snapped.elevationDeg;
      latest.onRimPresetChange?.(preset);
    } else {
      const azimuth = snapAzimuth(state.tAz);
      const elevation = snapElevation(state.tEl);
      state.tAz = azimuth;
      state.tEl = elevation;
      state.bulbScale = 1.5;
      latest.onAngleChange(azimuth, elevation);
    }
    state.dragging = false;
    setIsDragging(false);
    latest.onDragTargetChange?.('main');
  };

  return (
    <div
      ref={mountRef}
      className="relative select-none"
      style={{
        width: CANVAS_SIZE,
        height: CANVAS_SIZE,
        cursor: props.disabled ? 'not-allowed' : isDragging ? 'grabbing' : 'grab',
        opacity: props.disabled ? 0.86 : 1,
        touchAction: 'none',
      }}
      onPointerDown={(event) => {
        if (props.disabled || event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        const state = stateRef.current;
        if (!state) return;
        const target: DragTarget = hitRim(event.clientX, event.clientY) ? 'rim' : 'main';
        const grabExisting = target === 'rim'
          ? screenDistanceTo(event.clientX, event.clientY, state.rimBulb) <= GRAB_PIXELS
          : screenDistanceTo(event.clientX, event.clientY, state.bulb) <= GRAB_PIXELS;
        if (grabExisting) {
          if (target === 'rim') state.rimGroup.getWorldPosition(dragPrevRef.current);
          else state.lightGroup.getWorldPosition(dragPrevRef.current);
        }
        state.dragging = true;
        state.dragTarget = target;
        setIsDragging(true);
        propsRef.current.onDragTargetChange?.(target);
        applyPointer(event.clientX, event.clientY, target, grabExisting);
      }}
      onPointerMove={(event) => {
        const state = stateRef.current;
        if (!state?.dragging) return;
        applyPointer(event.clientX, event.clientY, state.dragTarget, true);
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    />
  );
}
