/** 图片输入节点工具面板（宫格切分 / 调色 / LUT / 360 / 自由裁切）统一主次按钮样式 */

export function inputImageToolBtnSecondary(isDark: boolean): string {
    return isDark
        ? 'border-zinc-700/80 bg-zinc-900/60 text-zinc-200 hover:bg-zinc-800/80'
        : 'border-zinc-300 bg-zinc-50 text-zinc-800 hover:bg-zinc-100';
}

export function inputImageToolBtnPrimary(isDark: boolean): string {
    return isDark
        ? 'border-zinc-500 bg-white text-zinc-900 hover:bg-zinc-100'
        : 'border-zinc-800 bg-zinc-900 text-white hover:bg-zinc-800';
}
