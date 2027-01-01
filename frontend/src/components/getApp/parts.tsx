import type { ReactNode } from 'react';
import { Icon } from '../ui/Icon';
import s from './getApp.module.css';

/** What the pages for getting Fulmio look like: one narrow column, the symbol on top. */
export function GetPage({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
	return (
		<main className={s.page}>
			<div className={s.column}>
				<header className={s.head}>
					<img src="/icon-192.png" alt="" width="88" height="88" className={s.logo} />
					<h1>{title}</h1>
					<p>{lead}</p>
				</header>
				{children}
			</div>
		</main>
	);
}

export function Question({ title, children }: { title: string; children: ReactNode }) {
	return (
		<details className={s.question}>
			<summary>
				{title}
				<Icon name="caret-down" className="h-4 w-4" />
			</summary>
			<p>{children}</p>
		</details>
	);
}
