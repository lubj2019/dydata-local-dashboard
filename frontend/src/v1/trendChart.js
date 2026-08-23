export function getTrendAxisTicks(maxValue, tickCount = 5) {
    const safeMax = Number.isFinite(maxValue) && maxValue > 0 ? maxValue : 1;
    const safeTickCount = Math.max(1, Math.floor(tickCount));
    return Array.from({ length: safeTickCount + 1 }, (_, index) => Number((safeMax * (1 - index / safeTickCount)).toPrecision(12)));
}
export function getTrendBarHeight(value, maxValue) {
    if (value === null || !Number.isFinite(value) || !Number.isFinite(maxValue) || maxValue <= 0) {
        return 0;
    }
    return Math.max(0, Math.min(100, (value / maxValue) * 100));
}
