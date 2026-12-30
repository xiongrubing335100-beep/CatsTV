export function isRelightLocalDiskUrl(url?:string|null){return !!url?.startsWith("file:")}
export async function loadRelightBitmap(url:string){return createImageBitmap(await (await fetch(url)).blob())}
export function bitmapToJpegDataUrl(bitmap: ImageBitmap, maxEdge: number): string {
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width || 1, bitmap.height || 1, 1));
  const width = Math.max(1, Math.round((bitmap.width || maxEdge) * scale));
  const height = Math.max(1, Math.round((bitmap.height || maxEdge) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('relight: 2d');
  context.drawImage(bitmap, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', 0.72);
}
