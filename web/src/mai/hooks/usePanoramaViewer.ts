import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  DEFAULT_PANORAMA_FOV,
  getPanoramaRatio,
  getPanoramaRenderResolution,
  type PanoramaRatioKey,
} from '../utils/panorama/panoramaConstants';

export interface PanoramaViewState {
  ratio: PanoramaRatioKey;
  customW: number;
  customH: number;
  fov: number;
  yaw: number;
  pitch: number;
}

const DEFAULT_VIEW_STATE: PanoramaViewState = {
  ratio: 'wide',
  customW: 16,
  customH: 9,
  fov: DEFAULT_PANORAMA_FOV,
  yaw: 0,
  pitch: 0,
};

export interface PanoramaDragState {
  clientX: number;
  clientY: number;
  yaw: number;
  pitch: number;
}

/**
 * WebGL 360 环视（smart-canvas）
 * - renderer pixelRatio = 1，画布缓冲 = getPanoramaRenderResolution（长边 1536）
 * - 拖拽只写 viewRef，pointerup 再同步 React state
 * - 全局 pointer 监听常驻，避免 drag 时 setState 挂监听
 */
export function usePanoramaViewer(
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  imageUrl: string,
  viewState: PanoramaViewState = DEFAULT_VIEW_STATE,
  onDragViewChange?: (view: PanoramaViewState) => void,
) {
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const sphereRef = useRef<THREE.Mesh | null>(null);
  const textureRef = useRef<THREE.Texture | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const animationRef = useRef(0);
  const loadTokenRef = useRef(0);
  const lastDisplaySizeRef = useRef({ w: 0, h: 0 });
  const lastBufferSizeRef = useRef({ w: 0, h: 0 });
  const dragRef = useRef<PanoramaDragState | null>(null);
  const onDragViewChangeRef = useRef<((view: PanoramaViewState) => void) | undefined>(undefined);
  const lookAtTargetRef = useRef<THREE.Vector3 | null>(null);

  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const viewRef = useRef(viewState);
  onDragViewChangeRef.current = onDragViewChange;

  const disposeTexture = useCallback(() => {
    if (textureRef.current) {
      textureRef.current.dispose();
      textureRef.current = null;
    }
    if (sphereRef.current?.material) {
      const mat = sphereRef.current.material as THREE.MeshBasicMaterial;
      mat.map = null;
      mat.needsUpdate = true;
    }
    imageRef.current = null;
  }, []);

  const drawFrame = useCallback(() => {
    const canvas = canvasRef.current;
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    const sphere = sphereRef.current;
    const img = imageRef.current;
    const view = viewRef.current;

    if (!canvas || !renderer || !scene || !camera || !sphere || !img?.naturalWidth || !img?.naturalHeight) {
      return false;
    }

    const width = Math.max(1, canvas.width);
    const height = Math.max(1, canvas.height);
    const lastBuf = lastBufferSizeRef.current;
    if (lastBuf.w !== width || lastBuf.h !== height) {
      renderer.setSize(width, height, false);
      lastBufferSizeRef.current = { w: width, h: height };
    }

    camera.fov = Math.max(35, Math.min(100, view.fov));
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();

    const pitch = Math.max(-85, Math.min(85, view.pitch));
    const phi = THREE.MathUtils.degToRad(90 - pitch);
    const theta = THREE.MathUtils.degToRad(view.yaw);
    if (!lookAtTargetRef.current) {
      lookAtTargetRef.current = new THREE.Vector3();
    }
    const target = lookAtTargetRef.current;
    target.set(
      500 * Math.sin(phi) * Math.cos(theta),
      500 * Math.cos(phi),
      500 * Math.sin(phi) * Math.sin(theta),
    );
    camera.position.set(0, 0, 0);
    camera.lookAt(target);
    renderer.render(scene, camera);
    return true;
  }, [canvasRef]);

  // 空闲时不续帧；同一帧内的多次拖动/滚轮事件合并为一次绘制。
  const requestDraw = useCallback(() => {
    if (document.hidden || animationRef.current) return;
    animationRef.current = requestAnimationFrame(() => {
      animationRef.current = 0;
      drawFrame();
    });
  }, [drawFrame]);

  /** ratio / fov / 滚轮缩放来自 React；yaw / pitch 拖拽中仅存在于 ref */
  useEffect(() => {
    viewRef.current = {
      ...viewRef.current,
      ratio: viewState.ratio,
      customW: viewState.customW,
      customH: viewState.customH,
      fov: viewState.fov,
    };
    requestDraw();
  }, [requestDraw, viewState.ratio, viewState.customW, viewState.customH, viewState.fov]);

  useEffect(() => {
    if (dragRef.current) return;
    viewRef.current = {
      ...viewRef.current,
      yaw: viewState.yaw,
      pitch: viewState.pitch,
    };
    requestDraw();
  }, [requestDraw, viewState.yaw, viewState.pitch]);

  const stopLoop = useCallback(() => {
    if (animationRef.current) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = 0;
    }
  }, []);

  useEffect(() => {
    const onVis = () => { if (document.hidden) stopLoop(); else requestDraw(); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [requestDraw, stopLoop]);

  const resizeCanvas = useCallback(
    (displayW: number, displayH: number, forExport = false) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const cssW = Math.max(1, Math.round(displayW));
      const cssH = Math.max(1, Math.round(displayH));

      const render = getPanoramaRenderResolution(
        viewRef.current.ratio,
        viewRef.current.customW,
        viewRef.current.customH,
      );
      const bufferW = Math.max(1, Math.round(render.w));
      const bufferH = Math.max(1, Math.round(render.h));

      if (canvas.width !== bufferW) canvas.width = bufferW;
      if (canvas.height !== bufferH) canvas.height = bufferH;
      if (!forExport) {
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
        lastDisplaySizeRef.current = { w: cssW, h: cssH };
      }

      const renderer = rendererRef.current;
      if (renderer) {
        renderer.setPixelRatio(1);
        renderer.setSize(bufferW, bufferH, false);
        lastBufferSizeRef.current = { w: bufferW, h: bufferH };
      }
      drawFrame();
    },
    [canvasRef, drawFrame],
  );

  const applyTexture = useCallback(
    (img: HTMLImageElement) => {
      if (!sphereRef.current || !img.naturalWidth || !img.naturalHeight) return false;
      disposeTexture();
      const texture = new THREE.Texture(img);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.needsUpdate = true;
      textureRef.current = texture;
      const mat = sphereRef.current.material as THREE.MeshBasicMaterial;
      mat.map = texture;
      mat.needsUpdate = true;
      imageRef.current = img;
      return true;
    },
    [disposeTexture],
  );

  const ensureRenderer = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas) return false;

    if (!rendererRef.current) {
      rendererRef.current = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        preserveDrawingBuffer: true,
      });
      rendererRef.current.setPixelRatio(1);
      rendererRef.current.outputColorSpace = THREE.SRGBColorSpace;
    }

    if (!sceneRef.current) {
      sceneRef.current = new THREE.Scene();
      cameraRef.current = new THREE.PerspectiveCamera(DEFAULT_PANORAMA_FOV, 16 / 9, 1, 1200);
      const geometry = new THREE.SphereGeometry(500, 96, 64);
      geometry.scale(-1, 1, 1);
      const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
      sphereRef.current = new THREE.Mesh(geometry, material);
      sceneRef.current.add(sphereRef.current);
    }

    return Boolean(rendererRef.current && sceneRef.current && cameraRef.current && sphereRef.current);
  }, [canvasRef]);

  useEffect(() => {
    if (!imageUrl) {
      setReady(false);
      setLoading(false);
      setError(null);
      stopLoop();
      disposeTexture();
      return;
    }

    const token = ++loadTokenRef.current;
    setLoading(true);
    setReady(false);
    setError(null);
    stopLoop();

    void (async () => {
      try {
        const ok = await ensureRenderer();
        if (!ok) throw new Error('全景渲染器初始化失败');
        if (token !== loadTokenRef.current) return;

        const img = new Image();
        img.crossOrigin = 'anonymous';

        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('全景图加载失败'));
          img.src = imageUrl;
          if (img.complete && img.naturalWidth) resolve();
        });

        if (token !== loadTokenRef.current) return;
        if (!applyTexture(img)) throw new Error('全景纹理应用失败');

        setReady(true);
        setError(null);
        requestDraw();
      } catch (e) {
        if (token !== loadTokenRef.current) return;
        setReady(false);
        setError(e instanceof Error ? e.message : '全景加载失败');
      } finally {
        if (token === loadTokenRef.current) setLoading(false);
      }
    })();

    return () => {
      loadTokenRef.current++;
    };
  }, [imageUrl, ensureRenderer, applyTexture, requestDraw, stopLoop, disposeTexture]);

  useEffect(() => {
    return () => {
      stopLoop();
      disposeTexture();
      if (rendererRef.current) {
        // React can replay effects on the very same canvas. Losing that context
        // before the next mount makes WebGL shader precision queries return null.
        if (!rendererRef.current.domElement.isConnected) rendererRef.current.forceContextLoss?.();
        rendererRef.current.dispose();
        rendererRef.current = null;
      }
      if (sphereRef.current) {
        sphereRef.current.geometry.dispose();
        (sphereRef.current.material as THREE.Material).dispose();
        sphereRef.current = null;
      }
      sceneRef.current = null;
      cameraRef.current = null;
    };
  }, [stopLoop, disposeTexture]);

  /** 全局 pointer 热路径，拖拽期间不写 React state */
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      viewRef.current = {
        ...viewRef.current,
        yaw: d.yaw - (e.clientX - d.clientX) * 0.18,
        pitch: Math.max(-85, Math.min(85, d.pitch + (e.clientY - d.clientY) * 0.18)),
      };
      requestDraw();
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      onDragViewChangeRef.current?.(viewRef.current);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [requestDraw]);

  const capturePng = useCallback((): { dataUrl: string; w: number; h: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;

    const exportRes = getPanoramaRenderResolution(
      viewRef.current.ratio,
      viewRef.current.customW,
      viewRef.current.customH,
    );
    const { w: displayW, h: displayH } = lastDisplaySizeRef.current;

    resizeCanvas(exportRes.w, exportRes.h, true);
    const ok = drawFrame();
    if (!ok) {
      if (displayW > 0 && displayH > 0) resizeCanvas(displayW, displayH, false);
      return null;
    }

    try {
      const dataUrl = canvas.toDataURL('image/png');
      const result = { dataUrl, w: canvas.width, h: canvas.height };
      if (displayW > 0 && displayH > 0) resizeCanvas(displayW, displayH, false);
      return result;
    } catch {
      if (displayW > 0 && displayH > 0) resizeCanvas(displayW, displayH, false);
      return null;
    }
  }, [canvasRef, drawFrame, resizeCanvas]);

  const handlePointerDown = useCallback((clientX: number, clientY: number) => {
    dragRef.current = {
      clientX,
      clientY,
      yaw: viewRef.current.yaw,
      pitch: viewRef.current.pitch,
    };
  }, []);

  const zoomLabel = `${Math.round((DEFAULT_PANORAMA_FOV / Math.max(1, viewState.fov)) * 100)}%`;

  const fitAspectInBounds = useCallback(
    (maxW: number, maxH: number) => {
      const ratio = getPanoramaRatio(
        viewState.ratio,
        viewState.customW,
        viewState.customH,
      );
      const aspect = Math.max(0.08, Math.min(12, ratio.w / ratio.h));
      const capW = Math.min(Math.max(200, maxW), 1180);
      const capH = Math.min(Math.max(160, maxH), 780);
      let w = capW;
      let h = w / aspect;
      if (h > capH) {
        h = capH;
        w = h * aspect;
      }
      w = Math.max(160, Math.round(w));
      h = Math.max(120, Math.round(h));
      resizeCanvas(w, h, false);
      return { w, h };
    },
    [viewState.ratio, viewState.customW, viewState.customH, resizeCanvas],
  );

  return {
    ready,
    loading,
    error,
    zoomLabel,
    drawFrame,
    resizeCanvas,
    fitAspectInBounds,
    capturePng,
    handlePointerDown,
    stopLoop,
  };
}
