// Recurring classes of the weather page.

/**
 * Header of a weather card: round icon (IconBadge), title, subtitle. New cards use
 * WxCardHeader; cards with their own layout (collapsible, with counter) use these classes directly.
 */
export const cardTitleClass =
  'text-lg font-semibold leading-tight tracking-tight text-gray-800 dark:text-gray-100';
export const cardSubtitleClass = 'mt-0.5 text-xs text-gray-500 dark:text-gray-400';

/** Color of the round icon per theme */
export const badgeTone = {
  sky: 'bg-sky-50 text-sky-600 dark:bg-sky-900/30 dark:text-sky-400',
  blue: 'bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-300',
  indigo: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400',
  amber: 'bg-amber-50 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400',
  orange: 'bg-orange-50 text-orange-600 dark:bg-orange-900/30 dark:text-orange-300',
  emerald: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400',
} as const;
