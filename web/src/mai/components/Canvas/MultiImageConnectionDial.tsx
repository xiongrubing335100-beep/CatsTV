// 多选节点正向批量连接拨盘
// Shift 多选且鼠标在选区右侧时显示（图片输入 / AI 绘画 / AI 视频等）
// 框选常显「+」由 BoxSelectBoundsLayer 承担；本组件仅服务纯 Shift 拨盘场景

import React, { useState, useCallback, useEffect } from 'react';
import { Plus } from 'lucide-react';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


interface MultiImageConnectionDialProps {
  visible: boolean;
  nodeIds: string[]; // 选中的图片节点 ID 列表
  position: { x: number; y: number }; // 连接点位置（画布坐标）
  viewZoom: number;
  viewOffset: { x: number; y: number };
  isDark?: boolean;
  onStartConnection: (sourceNodeIds: string[], event: React.PointerEvent) => void;
  onMouseMove?: (worldX: number, worldY: number) => void; // 鼠标移动回调
}

export const MultiImageConnectionDial: React.FC<MultiImageConnectionDialProps> = ({
  visible,
  nodeIds,
  position,
  viewZoom,
  viewOffset,
  isDark = true,
  onStartConnection,
  onMouseMove,
}) => {
    useUiLanguage();
  const [isDragging, setIsDragging] = useState(false);

  // 转换画布坐标到屏幕坐标
  const screenX = position.x * viewZoom + viewOffset.x;
  const screenY = position.y * viewZoom + viewOffset.y;

  const handleMouseDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
    onStartConnection(nodeIds, e);
  }, [nodeIds, onStartConnection]);

  // 监听全局鼠标移动和释放
  useEffect(() => {
    if (!isDragging) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (onMouseMove) {
        // 计算世界坐标
        const worldX = (e.clientX - viewOffset.x) / viewZoom;
        const worldY = (e.clientY - viewOffset.y) / viewZoom;
        onMouseMove(worldX, worldY);
      }
    };

    const handleMouseUp = () => {
      setIsDragging(false);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('pointerup', handleMouseUp);
    window.addEventListener('pointercancel', handleMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('pointerup', handleMouseUp);
      window.removeEventListener('pointercancel', handleMouseUp);
    };
  }, [isDragging, viewZoom, viewOffset, onMouseMove]);

  if (!visible || nodeIds.length < 2) {
    return null;
  }

  return (
    <div
      className="absolute z-[400] pointer-events-auto"
      style={{
        left: `${screenX}px`,
        top: `${screenY}px`,
        transform: 'translate(-50%, -50%)',
      }}
    >
      <button
        type="button" title="拖动以批量连接 · 按住 Alt 点击后框选目标，按顺序逐一连接"
        onPointerDown={handleMouseDown}
        className="connector connector-right flex items-center justify-center"
        style={{
          position: 'relative',
          top: 'auto',
          transform: 'none',
          opacity: 1,
          width: '2.5rem',
          height: '2.5rem',
          minWidth: '2.5rem',
          backgroundColor: isDark ? 'transparent' : '#ffffff',
          border: isDark ? '1px solid rgba(255,255,255,0.3)' : '1px solid #d4d4d8',
          borderRadius: '50%',
          boxShadow: isDark ? 'none' : '0 1px 3px rgba(0,0,0,0.08)',
          cursor: isDragging ? 'grabbing' : 'crosshair',
          color: isDark ? '#ffffff' : '#3f3f46',
        }}
        aria-label={tUi("批量连接 {0} 个节点", nodeIds.length)}
      >
        <Plus size={22} strokeWidth={2} aria-hidden style={{ pointerEvents: 'none' }} />
      </button>
    </div>
  );
};
