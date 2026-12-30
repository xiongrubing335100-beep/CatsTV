/** 低分辨率几何边长。和参考预览一样，先在小图上估法线，再上采样到预览尺寸。 */
export const RELIGHT_GEOM_LONG_EDGE = 160;

export interface RelightGeometry {
  width: number;
  height: number;
  /** RGBA8：nx、ny 编码到 0..1，b = 近远度，a = 原图明暗 */
  packed: Uint8Array;
  shadeMean: number;
  bgNear: number;
  delight: number;
}

function boxBlur(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const r = Math.max(1, Math.round(radius));
  const horizontal = new Float32Array(src.length);
  const vertical = new Float32Array(src.length);
  const prefix = new Float32Array(Math.max(width, height) + 1);

  for (let y = 0; y < height; y += 1) {
    prefix[0] = 0;
    const row = y * width;
    for (let x = 0; x < width; x += 1) prefix[x + 1] = prefix[x] + src[row + x];
    for (let x = 0; x < width; x += 1) {
      const left = Math.max(0, x - r);
      const right = Math.min(width - 1, x + r);
      horizontal[row + x] = (prefix[right + 1] - prefix[left]) / (right - left + 1);
    }
  }

  for (let x = 0; x < width; x += 1) {
    prefix[0] = 0;
    for (let y = 0; y < height; y += 1) prefix[y + 1] = prefix[y] + horizontal[y * width + x];
    for (let y = 0; y < height; y += 1) {
      const top = Math.max(0, y - r);
      const bottom = Math.min(height - 1, y + r);
      vertical[y * width + x] = (prefix[bottom + 1] - prefix[top]) / (bottom - top + 1);
    }
  }

  return vertical;
}

function blur(src: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const radius = Math.max(1, sigma);
  let current = src;
  for (let pass = 0; pass < 3; pass += 1) current = boxBlur(current, width, height, radius);
  return current;
}

function slope(left: number, center: number, right: number, epsilon: number): number {
  const before = center - left;
  const after = right - center;
  if (Math.abs(before - after) < epsilon) return (before + after) * 0.5;
  return Math.abs(before) < Math.abs(after) ? before : after;
}

/**
 * 没有深度模型时的几何：亮度归一化加径向暗角，当成朝向镜头的凸面。
 * 拖动光源时只重绘这一份几何，不重新分析图片。
 */
export function buildHeuristicGeometry(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): RelightGeometry {
  const count = Math.max(1, width * height);
  const luma = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const red = pixels[i * 4] / 255;
    const green = pixels[i * 4 + 1] / 255;
    const blue = pixels[i * 4 + 2] / 255;
    luma[i] = 0.2126 * red * red + 0.7152 * green * green + 0.0722 * blue * blue;
  }

  const longEdge = Math.max(width, height, 1);
  const fine = blur(luma, width, height, longEdge * 0.03);
  const shade = blur(luma, width, height, longEdge * 0.12);

  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < fine.length; i += 1) {
    low = Math.min(low, fine[i]);
    high = Math.max(high, fine[i]);
  }
  const span = Math.max(1e-4, high - low);
  const near = new Float32Array(count);
  const xDenom = Math.max(1, width - 1);
  const yDenom = Math.max(1, height - 1);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const nx = (x / xDenom - 0.5) / 0.55;
      const ny = (y / yDenom - 0.45) / 0.6;
      const vignette = Math.exp(-(nx * nx + ny * ny));
      const index = y * width + x;
      near[index] = 0.15 * ((fine[index] - low) / span) + 0.85 * vignette;
    }
  }

  const strength = 0.6;
  const epsilon = 2.5 / Math.max(1, width);
  const slopeLimit = 2.2;
  const packed = new Uint8Array(count * 4);
  let shadeMax = 1e-6;
  let shadeSum = 0;
  for (let i = 0; i < count; i += 1) shadeMax = Math.max(shadeMax, shade[i]);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const center = near[index];
      const gx = slope(
        near[y * width + Math.max(0, x - 1)],
        center,
        near[y * width + Math.min(width - 1, x + 1)],
        epsilon,
      );
      const gy = slope(
        near[Math.max(0, y - 1) * width + x],
        center,
        near[Math.min(height - 1, y + 1) * width + x],
        epsilon,
      );
      let dx = -gx * strength * width;
      let dy = gy * strength * width;
      const slopeLength = Math.hypot(dx, dy);
      if (slopeLength > slopeLimit) {
        dx *= slopeLimit / slopeLength;
        dy *= slopeLimit / slopeLength;
      }
      const length = Math.hypot(dx, dy, 1);
      const normalX = dx / length;
      const normalY = dy / length;
      const normalZ = Math.max(0, 1 / length);
      const unit = Math.hypot(normalX, normalY, normalZ) || 1;
      const shading = Math.max(0, Math.min(1, shade[index] / shadeMax));
      shadeSum += shading;
      const offset = index * 4;
      packed[offset] = Math.round((normalX / unit * 0.5 + 0.5) * 255);
      packed[offset + 1] = Math.round((normalY / unit * 0.5 + 0.5) * 255);
      packed[offset + 2] = Math.round(Math.max(0, Math.min(1, near[index])) * 255);
      packed[offset + 3] = Math.round(shading * 255);
    }
  }

  const histogram = new Uint32Array(256);
  for (let i = 0; i < count; i += 1) histogram[packed[i * 4 + 2]] += 1;
  const cutoff = count * 0.2;
  let seen = 0;
  let bucket = 0;
  for (let i = 0; i < 256; i += 1) {
    seen += histogram[i];
    if (seen >= cutoff) {
      bucket = i;
      break;
    }
  }

  return {
    width,
    height,
    packed,
    shadeMean: Math.max(0.05, shadeSum / count),
    bgNear: bucket / 255,
    delight: 0.3,
  };
}
