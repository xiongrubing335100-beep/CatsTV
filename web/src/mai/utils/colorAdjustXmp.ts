/**
 * Camera Raw 风格 XMP 导入/导出。
 * 标准 crs: 字段给 PS/CR 读个大概；la:params 保证本画布完整往返。
 */

import type { ColorAdjustParams } from './colorAdjustProcessor';
import { mergeColorAdjustParams } from './colorAdjustProcessor';

const CRS = 'http://ns.adobe.com/camera-raw-settings/1.0/';
const LA = 'https://qiaodoumayi.app/ns/color-adjust/1.0/';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function evFromSlider(v: number | undefined): string {
  return ((v ?? 0) / 100).toFixed(2);
}

export function exportColorAdjustXmp(params: ColorAdjustParams): string {
  const payload = JSON.stringify(params);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    `  <rdf:Description xmlns:crs="${CRS}" xmlns:la="${LA}"`,
    '   crs:Version="15.0"',
    `   crs:Exposure2012="${evFromSlider(params.exposure)}"`,
    `   crs:Contrast2012="${evFromSlider(params.contrast)}"`,
    `   crs:Highlights2012="${evFromSlider(params.highlights)}"`,
    `   crs:Shadows2012="${evFromSlider(params.shadows)}"`,
    `   crs:Whites2012="${evFromSlider(params.whites)}"`,
    `   crs:Blacks2012="${evFromSlider(params.blacks)}"`,
    `   crs:Temperature="${Math.round(5500 + (params.temperature ?? 0) * 20)}"`,
    `   crs:Tint="${params.tint ?? 0}"`,
    `   crs:Vibrance="${params.vibrance ?? 0}"`,
    `   crs:Saturation="${params.saturation ?? 0}"`,
    `   crs:Clarity2012="${params.clarity ?? 0}"`,
    `   crs:SharpenRadius="${((params.sharpness ?? 0) / 100 * 2).toFixed(1)}"`,
    `   crs:PostCropVignetteAmount="${params.vignette ?? 0}"`,
    `   la:params="${esc(payload)}"/>`,
    ' </rdf:RDF>',
    '</x:xmpmeta>',
    '',
  ].join('\n');
}

function decodeAttr(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function attr(xml: string, name: string): string | null {
  const re = new RegExp(`${name}="([^"]*)"`);
  const m = xml.match(re);
  return m ? decodeAttr(m[1]) : null;
}

function sliderFromEv(raw: string | null): number | undefined {
  if (raw == null || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) return undefined;
  return Math.max(-100, Math.min(100, Math.round(n * 100)));
}

function num(raw: string | null): number | undefined {
  if (raw == null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

export function importColorAdjustXmp(xml: string): ColorAdjustParams {
  const embedded = attr(xml, 'la:params');
  if (embedded) {
    try {
      const parsed = JSON.parse(embedded) as ColorAdjustParams;
      if (parsed && typeof parsed === 'object') return mergeColorAdjustParams({}, parsed);
    } catch {
      /* 退回 crs 字段 */
    }
  }

  const tempK = num(attr(xml, 'crs:Temperature'));
  return mergeColorAdjustParams({}, {
    exposure: sliderFromEv(attr(xml, 'crs:Exposure2012')),
    contrast: sliderFromEv(attr(xml, 'crs:Contrast2012')),
    highlights: sliderFromEv(attr(xml, 'crs:Highlights2012')),
    shadows: sliderFromEv(attr(xml, 'crs:Shadows2012')),
    whites: sliderFromEv(attr(xml, 'crs:Whites2012')),
    blacks: sliderFromEv(attr(xml, 'crs:Blacks2012')),
    temperature: tempK == null ? undefined : Math.max(-100, Math.min(100, Math.round((tempK - 5500) / 20))),
    tint: num(attr(xml, 'crs:Tint')),
    vibrance: num(attr(xml, 'crs:Vibrance')),
    saturation: num(attr(xml, 'crs:Saturation')),
    clarity: num(attr(xml, 'crs:Clarity2012')),
    sharpness: (() => {
      const r = num(attr(xml, 'crs:SharpenRadius'));
      return r == null ? undefined : Math.max(0, Math.min(100, Math.round((r / 2) * 100)));
    })(),
    vignette: num(attr(xml, 'crs:PostCropVignetteAmount')),
  });
}

export function downloadColorAdjustXmp(params: ColorAdjustParams, filename = 'color-adjust.xmp'): void {
  const blob = new Blob([exportColorAdjustXmp(params)], { type: 'application/rdf+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
