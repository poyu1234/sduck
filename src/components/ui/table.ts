// Shared classes for wide tables that scroll sideways inside a @container.
// Sticky cells need opaque backgrounds: a translucent tint would let the
// scrolled cells show through.

/** First column stays put while the rest scrolls; the shadow is its right border. */
export const STICKY = 'sticky left-0 z-10 shadow-[1px_0_0_0_var(--viz-grid)]';
/** Header / footer background. */
export const HEAD_BG = 'bg-gray-50 dark:bg-[#212927]';
/** Body cell of a sticky column in a `group` row with a hover tint. */
export const STICKY_BODY_BG = 'bg-white dark:bg-gray-800 group-hover:bg-gray-50 dark:group-hover:bg-[#212927]';
