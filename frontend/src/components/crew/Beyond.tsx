import { t } from '@lingui/core/macro';
import { useEffect, useState, type RefObject } from 'react';
import { glide } from '$lib/ui/glide';
import { Icon } from '../ui/Icon';

type News = 'none' | 'new' | 'hot';

/** What is new above and below the visible part of a list. `hot` is meant for this account. */
function lookBeyond(list: HTMLElement): { up: News; down: News } {
	const { top, bottom } = list.getBoundingClientRect();
	const found = { up: 'none' as News, down: 'none' as News };
	for (const item of list.querySelectorAll('[data-unread]')) {
		const box = item.getBoundingClientRect();
		const side = box.bottom < top + 6 ? 'up' : box.top > bottom - 6 ? 'down' : null;
		if (side && found[side] !== 'hot') found[side] = item.querySelector('[data-hot]') ? 'hot' : 'new';
	}
	return found;
}

/** Says at the edge of a list that something new lies beyond it, and leads there. `version` changes with the contents. */
export function Beyond({ list, version, short }: { list: RefObject<HTMLElement | null>; version: unknown; short?: boolean }) {
	const [news, setNews] = useState<{ up: News; down: News }>({ up: 'none', down: 'none' });

	useEffect(() => {
		const node = list.current;
		if (!node) return;
		let frame = 0;
		function look() {
			frame = 0;
			const next = lookBeyond(node!);
			// The edge only fades where the list goes on
			node!.toggleAttribute('data-more-up', node!.scrollTop > 2);
			node!.toggleAttribute('data-more-down', node!.scrollHeight - node!.clientHeight - node!.scrollTop > 2);
			setNews((now) => (now.up === next.up && now.down === next.down ? now : next));
		}
		function soon() {
			if (!frame) frame = requestAnimationFrame(look);
		}
		soon();
		node.addEventListener('scroll', soon, { passive: true });
		const size = new ResizeObserver(soon);
		size.observe(node);
		return () => {
			cancelAnimationFrame(frame);
			node.removeEventListener('scroll', soon);
			size.disconnect();
		};
	}, [list, version]);

	function go(up: boolean) {
		const node = list.current!;
		const { top, bottom } = node.getBoundingClientRect();
		const items = [...node.querySelectorAll('[data-unread]')];
		const item = up ? items.findLast((i) => i.getBoundingClientRect().bottom < top + 6) : items.find((i) => i.getBoundingClientRect().top > bottom - 6);
		if (!item) return;
		glide(node, () => {
			const box = item.getBoundingClientRect();
			return (box.top + box.bottom) / 2 - (top + bottom) / 2;
		});
	}

	return (['up', 'down'] as const).map((way) => {
		if (news[way] === 'none') return null;
		const hot = news[way] === 'hot';
		// The bar of the servers has only room for one word, there the color says the rest
		const text = short ? t`Neu` : hot ? t`Neues für dich` : t`Neue Nachrichten`;
		return (
			<button key={way} type="button" className="cw-beyond" data-way={way} data-hot={hot || undefined} aria-label={hot ? (way === 'up' ? t`Neues für dich weiter oben` : t`Neues für dich weiter unten`) : way === 'up' ? t`Neues weiter oben` : t`Neues weiter unten`} onClick={() => go(way === 'up')}>
				<Icon name={way === 'up' ? 'arrow-up' : 'arrow-down'} className="h-3 w-3" />
				{text}
			</button>
		);
	});
}
