import { useStore } from '$lib/react/useStore';
import { toast, type ToastItem } from '$lib/ui/toast';

const BACKGROUND: Record<ToastItem['type'], string> = {
	success: 'bg-emerald-600',
	error: 'bg-red-600',
	info: 'bg-slate-700'
};

export function ToastHost() {
	return (
		<div className="fixed inset-x-0 bottom-6 z-50 flex flex-col items-center gap-3 pointer-events-none">
			{useStore(toast).map((item) => (
				<div
					key={item.id}
					className={`pointer-events-auto min-w-[260px] max-w-[420px] ${BACKGROUND[item.type]} bg-opacity-95 text-white rounded-xl shadow-xl shadow-black/25 border border-white/10 px-5 py-3 animate-slide-up`}
					role="status"
					aria-live="polite"
				>
					<div className="text-[0.95rem] leading-relaxed">{item.message}</div>
				</div>
			))}
		</div>
	);
}
