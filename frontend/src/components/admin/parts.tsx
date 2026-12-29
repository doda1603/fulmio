// Small building blocks that the admin pages share.
import { t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import { locale } from '$lib/i18n/language';
import { PageLink } from '../ui/PageLink';
import { btnPrimary, btnSecondary, card, muted, TONE, type Tone } from './ui';

export function LineIcon({ path, className = 'h-4 w-4', width = 2 }: { path: string; className?: string; width?: number }) {
	return (
		<svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
			<path strokeLinecap="round" strokeLinejoin="round" strokeWidth={width} d={path} />
		</svg>
	);
}

/** Title of the page, buttons on the right. */
export function PageHeader({ title, subtitle, children }: { title: string; subtitle: string; children?: ReactNode }) {
	return (
		<header className="flex items-start justify-between gap-3">
			<div className="min-w-0">
				<h1 className="m-0 text-2xl font-semibold tracking-tight text-gray-900 dark:text-white">{title}</h1>
				<p className="m-0 mt-0.5 max-w-2xl text-sm text-gray-600 dark:text-gray-400">{subtitle}</p>
			</div>
			{children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
		</header>
	);
}

export function NewButton({ onClick }: { onClick: () => void }) {
	return (
		<button type="button" className={btnPrimary} onClick={onClick}>
			<LineIcon width={2.5} path="M12 5v14M5 12h14" />
			{t`Neu`}
		</button>
	);
}

export function ReloadButton({ loading, onClick, children, ...label }: { loading: boolean; onClick: () => void; children: ReactNode; 'aria-label'?: string }) {
	return (
		<button type="button" className={btnSecondary} onClick={onClick} disabled={loading} {...label}>
			<LineIcon
				className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
				path="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
			/>
			{children}
		</button>
	);
}

interface SegmentedProps<T extends string> {
	label: string;
	options: { value: T; label: string }[];
	value: T;
	onChange: (value: T) => void;
}

export function Segmented<T extends string>({ label, options, value, onChange }: SegmentedProps<T>) {
	return (
		<div
			className="inline-flex max-w-full overflow-x-auto rounded-xl bg-gray-100 p-0.5 text-sm font-medium [scrollbar-width:none] dark:bg-gray-800 [&::-webkit-scrollbar]:hidden"
			role="group"
			aria-label={label}
		>
			{options.map((option) => (
				<button
					key={option.value}
					type="button"
					aria-pressed={value === option.value}
					onClick={() => onChange(option.value)}
					className={`shrink-0 whitespace-nowrap rounded-[0.625rem] px-3 py-1.5 transition ${
						value === option.value
							? 'bg-white text-gray-900 shadow-sm dark:bg-gray-700 dark:text-gray-100'
							: 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-200'
					}`}
				>
					{option.label}
				</button>
			))}
		</div>
	);
}

interface StatTileProps {
	label: string;
	value?: number;
	detail?: string;
	href?: string;
	loading?: boolean;
	/** Replaces the number, for example a status */
	children?: ReactNode;
}

export function StatTile({ label, value, detail, href, loading = false, children }: StatTileProps) {
	const look = `${card} group block min-w-0 p-4 text-inherit no-underline`;
	const contents = (
		<>
			<p className={`${muted} m-0 truncate font-medium`}>{label}</p>
			{loading ? (
				<div className="mt-2 h-7 w-16 animate-pulse rounded-lg bg-gray-200/80 dark:bg-gray-700/60" />
			) : children ? (
				<div className="mt-1.5">{children}</div>
			) : (
				<p className="m-0 mt-1 text-2xl font-semibold leading-tight tracking-tight text-gray-900 dark:text-white">{value?.toLocaleString(locale) ?? '–'}</p>
			)}
			{detail && <p className={`${muted} m-0 mt-1 truncate`}>{detail}</p>}
		</>
	);
	if (!href) return <div className={look}>{contents}</div>;
	return (
		<PageLink href={href} className={`${look} transition hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md dark:hover:border-blue-800`}>
			{contents}
		</PageLink>
	);
}

const PILL_ICONS: Record<Tone, string> = {
	good: 'M5 13l4 4L19 7',
	warning: 'M12 9v4m0 4h.01',
	critical: 'M6 18L18 6M6 6l12 12',
	info: 'M12 8h.01M12 12v4',
	neutral: 'M6 12h12'
};

/** Status never relies on colour alone: icon and label carry it too. */
export function StatusPill({ tone, label }: { tone: Tone; label: string }) {
	return (
		<span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full py-0.5 pl-1.5 pr-2 text-xs font-semibold ${TONE[tone]}`}>
			<LineIcon className="h-3 w-3 shrink-0" width={3} path={PILL_ICONS[tone]} />
			{label}
		</span>
	);
}

/** Grey bars in place of content that is still loading. */
export function Skeleton({ count, bar, className }: { count: number; bar: string; className: string }) {
	return (
		<div className={className} aria-hidden="true">
			{Array.from({ length: count }, (_, i) => (
				<div key={i} className={`${bar} animate-pulse bg-gray-200/80 dark:bg-gray-700/60`} />
			))}
		</div>
	);
}

interface SwitchRowProps {
	title: string;
	hint?: string;
	icon?: string;
	checked: boolean;
	disabled?: boolean;
	onChange: (checked: boolean) => void;
}

export function SwitchRow({ title, hint, icon, checked, disabled = false, onChange }: SwitchRowProps) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			disabled={disabled}
			onClick={() => onChange(!checked)}
			className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60 dark:hover:bg-gray-800"
		>
			{icon && (
				<span className="w-6 shrink-0 text-center text-lg leading-none" aria-hidden="true">
					{icon}
				</span>
			)}
			<span className="min-w-0 flex-1">
				<span className="block text-sm font-medium text-gray-900 dark:text-gray-100">{title}</span>
				{hint && <span className="block text-xs text-gray-600 dark:text-gray-400">{hint}</span>}
			</span>
			<span className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${checked ? 'bg-blue-600' : 'bg-gray-300 dark:bg-gray-600'}`} aria-hidden="true">
				<span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-4' : ''}`} />
			</span>
		</button>
	);
}

/** Error line on top of a sheet. */
export function SheetError({ message }: { message: string | null }) {
	return (
		message && (
			<p className="m-0 mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300" role="alert">
				{message}
			</p>
		)
	);
}

/** "Alle" and "Keine" next to a list of modules. */
export function AllOrNone({ onPick, tight = false }: { onPick: (all: boolean) => void; tight?: boolean }) {
	const look = `rounded-lg px-2 ${tight ? 'py-0.5' : 'py-1'} text-sm font-medium text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-500/10`;
	return (
		<>
			<button type="button" className={look} onClick={() => onPick(true)}>
				{t`Alle`}
			</button>
			<button type="button" className={look} onClick={() => onPick(false)}>
				{t`Keine`}
			</button>
		</>
	);
}
