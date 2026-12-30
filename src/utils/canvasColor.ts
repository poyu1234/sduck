/** The hex behind a `var(--x)` in the current theme (for canvas). */
export function resolveColor(color: string): string {
    const name = color.match(/^var\((--[\w-]+)\)$/)?.[1];
    return name ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888888' : color;
}
