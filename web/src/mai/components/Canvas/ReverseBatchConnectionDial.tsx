// 反向批量连接拨盘组件
// 当 Shift 多选多个节点时显示，允许从一个源节点连接到所有选中的目标节点

import React, { useState, useCallback, useEffect } from 'react';
import { Link } from 'lucide-react';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


interface ReverseBatchConnectionDialProps {
  visible: boolean;
  nodeIds: string[]; // 选中的目标节点 ID 列表
  position: { x: number; y: number }; // 连接点位置（画布坐标）
  viewZoom: number;
  viewOffset: { x: number; y: number };
  isDark?: boolean;
  onStartConnection: (targetNodeIds: string[], event: React.PointerEvent) => void;
  onMouseMove?: (worldX: number, worldY: number) => void; // 鼠标移动回调
}

export const ReverseBatchConnectionDial: React.FC<ReverseBatchConnectionDialProps> = ({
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
  const [isHovered, setIsHovered] = useState(false);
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
      {/* 连接点按钮 */}
      <button type="button" aria-label={tUi("反向批量连接 {0} 个节点", nodeIds.length)}
        onPointerDown={handleMouseDown}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        className={`flex items-center justify-center gap-2 transition-all duration-200 ${
          isHovered ? 'rounded-full px-4' : 'rounded-full'
        } ${
          isDark
            ? 'bg-transparent hover:bg-white/5 border border-white/30 text-white'
            : 'bg-blue-500 hover:bg-blue-400 border-2 border-blue-300'
        }`}
        style={{
          height: '48px',
          minWidth: '48px',
          width: isHovered ? 'auto' : '48px',
          cursor: isDragging ? 'grabbing' : 'grab',
        }}
      >
        <Link
          size={24}
          className={isDark ? 'text-white' : 'text-white'}
        />

        {/* 展开时显示文字和数量 */}
        {isHovered && (
          <span className={`text-sm font-medium whitespace-nowrap ${
            isDark ? 'text-white' : 'text-white'
          }`}>
            {tUi("反向批量连接 (")}{nodeIds.length})
          </span>
        )}
      </button>

      {/* 提示文字 */}
      {!isHovered && !isDragging && (
        <div
          className={`absolute top-full mt-2 left-1/2 transform -translate-x-1/2 text-xs whitespace-nowrap px-2 py-1 rounded ${
            isDark ? 'bg-transparent text-white border border-white/30' : 'bg-white text-zinc-700 shadow-lg'
          }`}
        >
          {tUi("拖拽源节点连接到 ")}{nodeIds.length}{tUi(" 个目标")}</div>
      )}
    </div>
  );
};
