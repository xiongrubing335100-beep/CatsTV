export function editImagePanelShellClass(isDark: boolean): string {
    return `overflow-visible rounded-[18px] border ${
        isDark
            ? 'border-zinc-800 bg-[#1f1f1f] text-zinc-100'
            : 'border-[rgba(0,0,0,0.18)] bg-white text-zinc-900'
    }`;
}
