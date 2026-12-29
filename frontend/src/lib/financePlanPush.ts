/** Push for the "Monatsabschluss" reminder in the finance plan, see push/pushHere.ts. */
import { enablePush, pushHere } from './push/pushHere';

export const financePlanPush = {
	async status(): Promise<{ enabled: boolean; others: number }> {
		await pushHere.sync();
		const { way, others } = pushHere.getView();
		return { enabled: way === 'on', others: others.length };
	},
	enable: (): Promise<void> => enablePush(false)
};
