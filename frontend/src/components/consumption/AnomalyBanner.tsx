import { t } from '@lingui/core/macro';
import type { ConsumptionPrediction, MeterType } from '$lib/consumptionService';

/** Why a meter or a location stands out, null if none does. */
function reason({ anomaly_detected, anomaly_percent, anomaly_meters, anomaly_message }: ConsumptionPrediction, type: MeterType): string | null {
	if (!anomaly_detected) return null;
	if (anomaly_meters?.length) return t`Ungewöhnlich hoher Verbrauch bei: ${anomaly_meters.join(', ')}.`;
	if (anomaly_percent == null) return anomaly_message ?? null;
	const above = Math.round(anomaly_percent);
	if (type === 'water' || type === 'gas') return t`Verbrauch zuletzt ${above}% über dem üblichen Niveau — möglicherweise ein Leck. Zählerstand prüfen.`;
	if (type === 'electricity') return t`Verbrauch zuletzt ${above}% über dem üblichen Niveau — deutlich erhöhter Stromverbrauch.`;
	return t`Verbrauch zuletzt ${above}% über dem üblichen Niveau.`;
}

export function AnomalyBanner({ prediction, type }: { prediction: ConsumptionPrediction | null | undefined; type: MeterType }) {
	const message = prediction && reason(prediction, type);
	if (!message) return null;
	return (
		<div className="flex items-start gap-3 rounded-2xl border border-red-200/70 bg-red-50 p-4 dark:border-red-500/20 dark:bg-red-500/10" role="status">
			<span className="text-xl leading-none" aria-hidden="true">⚠️</span>
			<div className="min-w-0">
				<p className="text-sm font-semibold text-red-800 dark:text-red-300">{t`Auffälliger Verbrauch`}</p>
				<p className="mt-0.5 text-sm text-red-700 dark:text-red-400">{message}</p>
			</div>
		</div>
	);
}
