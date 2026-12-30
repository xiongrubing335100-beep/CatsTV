/** 启发式判断是否为等距圆柱全景图（2:1 左右） */

const PANORAMA_TEXT_RE = /(?:360|全景|环景|panorama|equirect|spherical|vr\b)/i;

export function isLikelyPanoramaImage(options: {
  name?: string;
  title?: string;
  prompt?: string;
  naturalW?: number;
  naturalH?: number;
  width?: number;
  height?: number;
}): boolean {
  const text = [options.name, options.title, options.prompt].filter(Boolean).join(' ');
  if (PANORAMA_TEXT_RE.test(text)) return true;

  const w = Number(options.naturalW || options.width || 0);
  const h = Number(options.naturalH || options.height || 0);
  if (!(w > 0 && h > 0)) return false;
  const aspect = w / h;
  return aspect >= 1.9 && aspect <= 2.1;
}
