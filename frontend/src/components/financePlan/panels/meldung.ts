import { qn } from '$lib/financePlan/sitzung';

/** ", auch in 'Sparen'": where a change went besides the scenario shown, for the message after saving */
export function auchIn(ids: string[], szName: (id: string) => string): string {
	if (!ids.length) return '';
	return ids.length === 1 ? `, auch in ${qn(szName(ids[0]))}` : `, auch in ${ids.length} weiteren Szenarien`;
}
