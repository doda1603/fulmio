import { plural, t } from '@lingui/core/macro';

/**
 * "Depot angelegt, auch in 'Sparen'.": the message after saving. `was` says what was done, `ids` are the scenarios
 * the change went into besides the one shown.
 */
export function mitZielen(was: string, ids: string[], szName: (id: string) => string): string {
	if (!ids.length) return `${was}.`;
	return ids.length === 1 ? t`${was}, auch in „${szName(ids[0])}“.` : t`${was}, auch in ${plural(ids.length, { one: '# weiteren Szenario', other: '# weiteren Szenarien' })}.`;
}
