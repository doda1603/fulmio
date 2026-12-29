import { t } from '@lingui/core/macro';
import { useId, type CSSProperties } from 'react';
import type { EverydayTip } from '$lib/weather/everydayTips';
import { Icon } from '../../ui/Icon';
import css from './SimpleTipsCard.module.css';

interface Props {
  tips: EverydayTip[];
}

export function SimpleTipsCard({ tips }: Props) {
  const uid = useId();
  // On wide screens up to five tips sit side by side, otherwise arranged so that none is left alone
  const columns = tips.length <= 5 ? tips.length : tips.length === 6 ? 3 : 4;

  if (tips.length === 0) return null;
  return (
    <section className="@container flex flex-col" aria-labelledby={`${uid}-title`}>
      <h2 id={`${uid}-title`} className="wx-h">
        {t`Was heißt das für dich?`}
      </h2>
      <p className="mt-0.5 px-1 text-sm text-gray-300">{t`Für die nächsten Stunden`}</p>

      <ul
        style={{ '--columns': columns } as CSSProperties}
        className="mt-3 grid flex-1 auto-rows-fr grid-cols-2 gap-3 @2xl:grid-cols-[repeat(var(--columns),minmax(0,1fr))] [&>*:last-child:nth-child(odd)]:col-span-2 @2xl:[&>*:last-child:nth-child(odd)]:col-span-1"
      >
        {tips.map((t) => (
          <li key={t.id} className={`${css.tip} ${css[`tip-${t.status}`]}`}>
            <div className="flex items-start justify-between gap-2">
              <Icon name={t.icon} duotone className={`${css['tip-icon']} h-11 w-11`} />
              <span className="shrink-0 rounded-full bg-black/20 px-2.5 py-1 text-xs font-bold">{t.statusLabel}</span>
            </div>
            <p className="mt-auto pt-3 text-base font-bold leading-snug">{t.title}</p>
            <p className="mt-0.5 text-sm leading-snug text-white/95">{t.detail}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
