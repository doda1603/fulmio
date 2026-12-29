import { t } from '@lingui/core/macro';
import type { ConsumptionBucket } from '$lib/consumptionService';
import { fmtNum, periodLabel } from '$lib/consumptionFormat';

interface Props {
	buckets: ConsumptionBucket[];
	color: string;
	unit: string;
}

const WIDTH = 88;
const HEIGHT = 28;

export function Sparkline({ buckets, color, unit }: Props) {
	const max = Math.max(0, ...buckets.map((b) => b.usage ?? 0));
	if (max <= 0) return null;
	const slot = WIDTH / buckets.length;
	const barWidth = Math.max(2, Math.min(6, slot - 2));
	// The newest complete period carries the accent; the running one stays light.
	const accentIndex = buckets.findLastIndex((b) => b.usage != null && !b.measured_until);
	return (
		<svg width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={t`Verbrauch der letzten ${buckets.length} Monate`} className="shrink-0 overflow-visible">
			{buckets.map((b, i) => {
				if (b.usage == null || b.usage <= 0) return null;
				const h = Math.max(2, (b.usage / max) * HEIGHT);
				return (
					<rect
						key={i}
						x={i * slot + (slot - barWidth) / 2}
						y={HEIGHT - h}
						width={barWidth}
						height={h}
						rx="1.5"
						fill={i === accentIndex ? color : 'currentColor'}
						className={i === accentIndex ? '' : b.measured_until ? 'text-gray-200 dark:text-gray-700' : 'text-gray-300 dark:text-gray-600'}
					>
						<title>{`${periodLabel(b.label)}: ${fmtNum(b.usage)} ${unit}${b.measured_until ? ` ${t`(bisher)`}` : ''}`}</title>
					</rect>
				);
			})}
		</svg>
	);
}
