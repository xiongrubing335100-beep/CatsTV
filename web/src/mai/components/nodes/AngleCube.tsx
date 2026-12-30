import React, { useRef, useEffect, useState } from 'react';
import { Camera } from 'lucide-react';

interface AngleCubeProps {
    rotation: number; // 0-360
    tilt: number; // -90 到 90
    /** 有值时正面贴图（参考图），便于观察机位与画面关系 */
    sourceImage?: string;
    isVisible: boolean; // 仅在 visibleNodes 中时渲染
    isDark: boolean;
    onClick?: () => void;
    /** 立方体边长（px），默认 28；RH Comfy 多角度块等可用更大尺寸 */
    cubeSize?: number;
}

/**
 * 高性能纯 CSS 3D 立方体组件
 * 使用 transform-style: preserve-3d 实现，不使用 Three.js
 */
export const AngleCube: React.FC<AngleCubeProps> = ({
    rotation,
    tilt,
    sourceImage,
    isVisible,
    isDark,
    onClick,
    cubeSize: cubeSizeProp,
}) => {
    const cubeRef = useRef<HTMLDivElement>(null);
    const [isHovered, setIsHovered] = useState(false);

    // 仅在可见时应用变换
    useEffect(() => {
        if (!cubeRef.current || !isVisible) return;

        // 应用旋转和倾斜
        // rotateY 对应 rotation（水平旋转）
        // rotateX 对应 tilt（垂直倾斜）
        cubeRef.current.style.transform = `rotateY(${rotation}deg) rotateX(${tilt}deg)`;
    }, [rotation, tilt, isVisible]);

    const cubeSize = cubeSizeProp ?? 28;
    const halfSize = cubeSize / 2;
    const hasTexture = Boolean(sourceImage?.trim());

    // 立方体六个面的样式 - 使用与其他按钮一致的样式
    const faceStyle: React.CSSProperties = {
        position: 'absolute',
        width: `${cubeSize}px`,
        height: `${cubeSize}px`,
        backgroundColor: hasTexture
            ? isDark
                ? 'rgba(24, 24, 27, 0.95)'
                : 'rgba(250, 250, 250, 1)'
            : isDark
              ? isHovered
                  ? 'rgba(63, 63, 70, 1)'
                  : 'rgba(39, 39, 42, 0.8)'
              : isHovered
                ? 'rgba(244, 244, 245, 1)'
                : 'rgba(255, 255, 255, 1)',
        border: `1px solid ${isDark ? 'rgba(63, 63, 70, 1)' : 'rgba(212, 212, 216, 1)'}`, // border-zinc-700 或 border-zinc-300
        borderRadius: '0.5rem', // rounded-lg
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backdropFilter: hasTexture ? undefined : 'blur(4px)',
        pointerEvents: 'auto',
        cursor: 'pointer',
        transition: 'background-color 0.15s ease-in-out', // 添加过渡效果
        overflow: hasTexture ? 'hidden' : undefined,
    };

    const iconPixel = Math.max(14, Math.round(cubeSize * 0.42));
    const iconStyle: React.CSSProperties = {
        opacity: 1,
        width: `${iconPixel}px`,
        height: `${iconPixel}px`,
        color: isDark ? 'rgba(212, 212, 216, 1)' : 'rgba(82, 82, 91, 1)',
        zIndex: 1,
    };

    if (!isVisible) {
        return null; // 性能优化：不可见时不渲染
    }

    return (
        <div
            ref={cubeRef}
            className="relative cursor-pointer"
            style={{
                width: `${cubeSize}px`,
                height: `${cubeSize}px`,
                transformStyle: 'preserve-3d',
                perspective: '200px',
                transition: isHovered ? 'transform 0.1s ease-out' : 'none',
                cursor: 'pointer', // 强制设置指针样式
            }}
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            onClick={(e) => {
                e.stopPropagation(); // 阻止事件冒泡，避免触发节点选择
                onClick?.();
            }}
            onMouseDown={(e) => {
                e.stopPropagation(); // 阻止拖拽节点
            }}
        >
            {/* 前 face (front)：有参考图时贴图，便于与 H/V 拉杆联动观察 */}
            <div
                style={{
                    ...faceStyle,
                    transform: `translateZ(${halfSize}px)`,
                }}
            >
                {hasTexture ? (
                    <img
                        src={sourceImage}
                        alt=""
                        className="h-full w-full object-cover select-none"
                        draggable={false}
                    />
                ) : (
                    <Camera style={iconStyle} />
                )}
            </div>

            {/* 后 face (back) - 不显示图标 */}
            <div
                style={{
                    ...faceStyle,
                    transform: `translateZ(-${halfSize}px) rotateY(180deg)`,
                }}
            />

            {/* 右 face (right) - 不显示图标 */}
            <div
                style={{
                    ...faceStyle,
                    transform: `rotateY(90deg) translateZ(${halfSize}px)`,
                }}
            />

            {/* 左 face (left) - 不显示图标 */}
            <div
                style={{
                    ...faceStyle,
                    transform: `rotateY(-90deg) translateZ(${halfSize}px)`,
                }}
            />

            {/* 上 face (top) - 不显示图标 */}
            <div
                style={{
                    ...faceStyle,
                    transform: `rotateX(90deg) translateZ(${halfSize}px)`,
                }}
            />

            {/* 下 face (bottom) - 不显示图标 */}
            <div
                style={{
                    ...faceStyle,
                    transform: `rotateX(-90deg) translateZ(${halfSize}px)`,
                }}
            />
        </div>
    );
};
