export function textItemSpacingMetrics(previous, current) {
    const previousDirection = textDirection(previous.transform);
    const currentDirection = textDirection(current.transform);
    if (!previousDirection || !currentDirection) return null;
    const alignment = previousDirection[0] * currentDirection[0]
        + previousDirection[1] * currentDirection[1];
    if (alignment < 0.995) return null;
    const deltaX = current.transform[4] - previous.transform[4];
    const deltaY = current.transform[5] - previous.transform[5];
    const along = deltaX * previousDirection[0]
        + deltaY * previousDirection[1];
    const across = Math.abs(
        -deltaX * previousDirection[1]
        + deltaY * previousDirection[0]
    );
    const previousFontHeight = Math.hypot(
        previous.transform[2],
        previous.transform[3]
    );
    const currentFontHeight = Math.hypot(
        current.transform[2],
        current.transform[3]
    );
    if (!Number.isFinite(previousFontHeight)
        || previousFontHeight <= 0
        || !Number.isFinite(currentFontHeight)
        || currentFontHeight <= 0) {
        return null;
    }
    const fontHeight = Math.max(previousFontHeight, currentFontHeight);
    const rise = (deltaX * previous.transform[2]
        + deltaY * previous.transform[3]) / previousFontHeight;
    const gap = along - previous.width;
    return {
        across,
        currentFontHeight,
        fontHeight,
        gap,
        previousFontHeight,
        rise,
    };
}

export function textDirection(transform) {
    const length = Math.hypot(transform[0], transform[1]);
    return Number.isFinite(length) && length > 0
        ? [transform[0] / length, transform[1] / length]
        : null;
}
