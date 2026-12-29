import type { ReactNode } from 'react';
import type { IconName } from '$lib/icons/glyphs';
import { IconBadge } from '../ui/IconBadge';
import { cardSubtitleClass, cardTitleClass } from './ui';

interface Props {
  icon: IconName;
  /** Color of the round icon, see `badgeTone` in ./ui */
  tone: string;
  title: string;
  subtitle?: string;
  titleId?: string;
  /** Heading level, depending on the card's place in the page structure */
  level?: 2 | 3;
  /** Instead of `subtitle`, when the subline needs more than text */
  sub?: ReactNode;
  /** To the right of the title, for example buttons or a time */
  trailing?: ReactNode;
}

/** Uniform header of the weather cards: round icon, title, subline */
export function WxCardHeader({ icon, tone, title, subtitle, titleId, level = 2, sub, trailing }: Props) {
  const Heading = level === 3 ? 'h3' : 'h2';
  return (
    <div className="flex items-center gap-3">
      <IconBadge name={icon} className={tone} />
      <div className="min-w-0 flex-1">
        <Heading id={titleId} className={cardTitleClass}>
          {title}
        </Heading>
        {sub ?? (subtitle && <p className={cardSubtitleClass}>{subtitle}</p>)}
      </div>
      {trailing}
    </div>
  );
}
