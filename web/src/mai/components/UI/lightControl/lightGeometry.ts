import type { LightPosition3D, LightViewMode } from './types';
import { azElToPosition } from './relightMapping';
import { LIGHT_SPHERE_RADIUS } from './utils';

export interface ProjectedLightPoint {
  x: number;
  y: number;
  depth: number;
  scale: number;
  opacity: number;
}

export interface OrbitPaths {
  back: string[];
  front: string[];
}

const PERSPECTIVE_YAW = 40 * Math.PI / 180;
const PERSPECTIVE_PITCH = -23 * Math.PI / 180;
const SCREEN_SCALE = 1.08;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const length = (value: LightPosition3D) => Math.hypot(value.x, value.y, value.z);

const normalize = (value: LightPosition3D): LightPosition3D => {
  const magnitude = length(value) || 1;
  return { x: value.x / magnitude, y: value.y / magnitude, z: value.z / magnitude };
};

const cross = (a: LightPosition3D, b: LightPosition3D): LightPosition3D => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});

const scaleVector = (value: LightPosition3D, scale: number): LightPosition3D => ({
  x: value.x * scale,
  y: value.y * scale,
  z: value.z * scale,
});

const addVectors = (a: LightPosition3D, b: LightPosition3D): LightPosition3D => ({
  x: a.x + b.x,
  y: a.y + b.y,
  z: a.z + b.z,
});

function cameraAngles(viewMode: LightViewMode) {
  return viewMode === 'perspective'
    ? { yaw: PERSPECTIVE_YAW, pitch: PERSPECTIVE_PITCH }
    : { yaw: 0, pitch: 0 };
}

/** 将世界坐标旋转到 qiaodomayi 式透视相机坐标。 */
export function rotateIntoLightCamera(position: LightPosition3D, viewMode: LightViewMode) {
  const { yaw, pitch } = cameraAngles(viewMode);
  const cosYaw = Math.cos(yaw);
  const sinYaw = Math.sin(yaw);
  const cosPitch = Math.cos(pitch);
  const sinPitch = Math.sin(pitch);
  const cameraX = position.x * cosYaw - position.z * sinYaw;
  const yawDepth = position.x * sinYaw + position.z * cosYaw;
  const cameraY = position.y * cosPitch - yawDepth * sinPitch;
  const depth = position.y * sinPitch + yawDepth * cosPitch;
  return { x: cameraX, y: cameraY, depth };
}

/** 相机坐标反算回世界球面，用于鼠标拖拽。 */
export function rotateOutOfLightCamera(
  position: { x: number; y: number; depth: number },
  viewMode: LightViewMode,
): LightPosition3D {
  const { yaw, pitch } = cameraAngles(viewMode);
  const cosYaw = Math.cos(yaw);
  const sinYaw = Math.sin(yaw);
  const cosPitch = Math.cos(pitch);
  const sinPitch = Math.sin(pitch);
  const worldY = position.y * cosPitch + position.depth * sinPitch;
  const yawDepth = -position.y * sinPitch + position.depth * cosPitch;
  return {
    x: position.x * cosYaw + yawDepth * sinYaw,
    y: worldY,
    z: -position.x * sinYaw + yawDepth * cosYaw,
  };
}

/** 主体坐标系下「朝向相机」的单位轴，用于轮廓光光学判定。 */
export function getViewAxis(viewMode: LightViewMode): LightPosition3D {
  return normalize(rotateOutOfLightCamera({ x: 0, y: 0, depth: LIGHT_SPHERE_RADIUS }, viewMode));
}

/**
 * 轮廓光有效区：相对相机偏侧/偏背（擦边到背光），正前方无效。
 * facing = lightDir · viewAxis，越小越偏背。
 */
export const RIM_LIGHT_MAX_FACING = 0.32;

export function rimLightFacing(position: LightPosition3D, viewMode: LightViewMode): number {
  const view = getViewAxis(viewMode);
  const dir = normalize(position);
  return dir.x * view.x + dir.y * view.y + dir.z * view.z;
}

export function isValidRimLightPosition(position: LightPosition3D, viewMode: LightViewMode): boolean {
  return rimLightFacing(position, viewMode) <= RIM_LIGHT_MAX_FACING;
}

/** 把位置钳到轮廓光可用带，保证拖动只在光学有效区走动。 */
export function clampToRimLightZone(position: LightPosition3D, viewMode: LightViewMode): LightPosition3D {
  const view = getViewAxis(viewMode);
  let dir = normalize(position);
  const facing = dir.x * view.x + dir.y * view.y + dir.z * view.z;
  if (facing <= RIM_LIGHT_MAX_FACING) {
    return scaleVector(dir, LIGHT_SPHERE_RADIUS);
  }

  const excess = facing - RIM_LIGHT_MAX_FACING;
  dir = normalize({
    x: dir.x - view.x * excess,
    y: dir.y - view.y * excess,
    z: dir.z - view.z * excess,
  });
  // 极端情况下退到侧背默认点，避免数值塌缩到零向量
  if (!Number.isFinite(dir.x) || length(dir) < 0.2) {
    return getDefaultRimLightPosition(viewMode);
  }
  return scaleVector(dir, LIGHT_SPHERE_RADIUS);
}

export function getDefaultRimLightPosition(_viewMode?: LightViewMode): LightPosition3D {
  return azElToPosition(180, 0, LIGHT_SPHERE_RADIUS);
}

export function resolveRimLightPosition(
  position: LightPosition3D | undefined,
  viewMode: LightViewMode,
): LightPosition3D {
  const candidate = position ?? getDefaultRimLightPosition(viewMode);
  return isValidRimLightPosition(candidate, viewMode)
    ? scaleVector(normalize(candidate), LIGHT_SPHERE_RADIUS)
    : getDefaultRimLightPosition(viewMode);
}

export function projectLightPosition(
  position: LightPosition3D,
  viewMode: LightViewMode,
): ProjectedLightPoint {
  const camera = rotateIntoLightCamera(position, viewMode);
  const depthRatio = clamp(camera.depth / LIGHT_SPHERE_RADIUS, -1, 1);
  const perspectiveScale = 1 + depthRatio * 0.055;
  return {
    x: camera.x * SCREEN_SCALE * perspectiveScale,
    y: camera.y * SCREEN_SCALE * perspectiveScale,
    depth: camera.depth,
    scale: 0.82 + (depthRatio + 1) * 0.12,
    opacity: 0.58 + (depthRatio + 1) * 0.21,
  };
}

export function unprojectLightPointer(
  pointerX: number,
  pointerY: number,
  maxScreenRadius: number,
  viewMode: LightViewMode,
  backHemisphere: boolean,
): LightPosition3D {
  const distance = Math.hypot(pointerX, pointerY);
  const clampedDistance = Math.min(distance, maxScreenRadius);
  const angle = Math.atan2(pointerY, pointerX);
  const cameraX = Math.cos(angle) * clampedDistance / maxScreenRadius * LIGHT_SPHERE_RADIUS;
  const cameraY = Math.sin(angle) * clampedDistance / maxScreenRadius * LIGHT_SPHERE_RADIUS;
  const depthMagnitude = Math.sqrt(Math.max(
    0,
    LIGHT_SPHERE_RADIUS ** 2 - cameraX ** 2 - cameraY ** 2,
  ));
  return rotateOutOfLightCamera({
    x: cameraX,
    y: cameraY,
    depth: backHemisphere ? -depthMagnitude : depthMagnitude,
  }, viewMode);
}

/**
 * 生成始终穿过当前灯球的两条大圆轨迹；前半球和后半球分层绘制，形成景深。
 * @param segments 轨迹采样段数；拖动时可降采样减轻每帧压力。
 */
export function buildLightOrbitPaths(
  lightPosition: LightPosition3D,
  viewMode: LightViewMode,
  center: number,
  segments = 96,
): OrbitPaths {
  const sampleCount = Math.max(16, Math.round(segments));
  const direction = normalize(lightPosition);
  const worldUp = { x: 0, y: -1, z: 0 };
  let tangentA = cross(worldUp, direction);
  if (length(tangentA) < 0.08) tangentA = cross({ x: 1, y: 0, z: 0 }, direction);
  tangentA = normalize(tangentA);
  const tangentB = normalize(cross(direction, tangentA));

  const circles = [tangentA, tangentB].map((tangent) => {
    const points = Array.from({ length: sampleCount + 1 }, (_, index) => {
      const angle = index / sampleCount * Math.PI * 2;
      const worldPoint = scaleVector(addVectors(
        scaleVector(direction, Math.cos(angle)),
        scaleVector(tangent, Math.sin(angle)),
      ), LIGHT_SPHERE_RADIUS);
      const projected = projectLightPosition(worldPoint, viewMode);
      return {
        x: center + projected.x,
        y: center + projected.y,
        front: projected.depth >= 0,
      };
    });

    const buildSide = (front: boolean) => {
      let drawing = false;
      return points.reduce((path, point) => {
        if (point.front !== front) {
          drawing = false;
          return path;
        }
        const command = drawing ? 'L' : 'M';
        drawing = true;
        return `${path}${command}${point.x.toFixed(2)} ${point.y.toFixed(2)} `;
      }, '');
    };

    return { back: buildSide(false), front: buildSide(true) };
  });

  return {
    back: circles.map((circle) => circle.back),
    front: circles.map((circle) => circle.front),
  };
}

/** 球面插值，保证预设切换时灯球沿外壳运动，而不是穿过球心。 */
export function slerpLightPosition(
  from: LightPosition3D,
  to: LightPosition3D,
  amount: number,
): LightPosition3D {
  const fromDirection = normalize(from);
  const toDirection = normalize(to);
  const dot = clamp(
    fromDirection.x * toDirection.x + fromDirection.y * toDirection.y + fromDirection.z * toDirection.z,
    -1,
    1,
  );
  let result: LightPosition3D;

  if (dot > 0.9995) {
    result = normalize({
      x: fromDirection.x + (toDirection.x - fromDirection.x) * amount,
      y: fromDirection.y + (toDirection.y - fromDirection.y) * amount,
      z: fromDirection.z + (toDirection.z - fromDirection.z) * amount,
    });
  } else if (dot < -0.9995) {
    let perpendicular = cross(fromDirection, { x: 0, y: -1, z: 0 });
    if (length(perpendicular) < 0.08) perpendicular = cross(fromDirection, { x: 1, y: 0, z: 0 });
    perpendicular = normalize(perpendicular);
    result = addVectors(
      scaleVector(fromDirection, Math.cos(Math.PI * amount)),
      scaleVector(perpendicular, Math.sin(Math.PI * amount)),
    );
  } else {
    const angle = Math.acos(dot);
    const sinAngle = Math.sin(angle);
    result = addVectors(
      scaleVector(fromDirection, Math.sin((1 - amount) * angle) / sinAngle),
      scaleVector(toDirection, Math.sin(amount * angle) / sinAngle),
    );
  }

  return scaleVector(normalize(result), LIGHT_SPHERE_RADIUS);
}
