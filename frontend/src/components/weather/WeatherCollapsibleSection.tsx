import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { IconName } from '$lib/icons/glyphs';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { slide, usePresence } from '$lib/react/transitions';
import { WEATHER_OPEN_SECTION_EVENT, type WeatherOpenSectionDetail } from '$lib/weather/weatherAtAGlance';
import { Icon } from '../ui/Icon';
import { IconBadge } from '../ui/IconBadge';
import { cardSubtitleClass, cardTitleClass } from './ui';

interface Props {
  title: string;
  subtitle?: string;
  /** icon in the header */
  icon?: IconName;
  /** Tailwind classes for the icon badge (background + text) */
  iconClass?: string;
  open?: boolean;
  /** Id for `scrollToWeatherSection`; a jump to it opens this section first */
  sectionId?: string;
  /** Opened or closed, by tap or by jump */
  onToggle?: (open: boolean) => void;
  /** Mounted only while the section is open */
  children: ReactNode;
}

const slideBody = slide(400);

export function WeatherCollapsibleSection({
  title,
  subtitle = '',
  icon,
  iconClass = 'bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-gray-400',
  open = false,
  sectionId,
  onToggle,
  children,
}: Props) {
  const [isOpen, setIsOpen] = useState(open);
  // A new value from outside takes over again
  const [outside, setOutside] = useState(open);
  if (open !== outside) {
    setOutside(open);
    setIsOpen(open);
  }
  const [mounted, body] = usePresence(isOpen, slideBody);

  const report = useEffectEvent((now: boolean) => onToggle?.(now));
  useEffect(() => {
    report(isOpen);
  }, [isOpen]);

  const openOnJump = useEffectEvent((event: Event) => {
    const detail = (event as CustomEvent<WeatherOpenSectionDetail>).detail;
    if (!sectionId || detail?.sectionId !== sectionId || isOpen) return;
    // The jump measures its target two frames later, the contents must be on the page by then
    flushSync(() => setIsOpen(true));
    event.preventDefault();
  });
  useEffect(() => {
    if (!sectionId) return;
    const onJump = (event: Event) => openOnJump(event);
    window.addEventListener(WEATHER_OPEN_SECTION_EVENT, onJump);
    return () => window.removeEventListener(WEATHER_OPEN_SECTION_EVENT, onJump);
  }, [sectionId]);

  return (
    <section className="wx-card overflow-hidden">
      <button
        type="button"
        className="w-full flex items-center justify-between gap-3 p-5 text-left hover:bg-gray-50/80 dark:hover:bg-zinc-800/50 transition-colors"
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {icon && <IconBadge name={icon} className={iconClass} />}
          <div className="min-w-0">
            <h3 className={cardTitleClass}>{title}</h3>
            {subtitle && !isOpen && <p className={`${cardSubtitleClass} line-clamp-2`}>{subtitle}</p>}
          </div>
        </div>
        <Icon name="caret-down" className={`h-5 w-5 text-gray-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>
      {mounted && (
        <div ref={body} className="px-5 pb-5 pt-0 border-t border-gray-100 dark:border-white/5">
          <StillWhenClosed open={isOpen}>{children}</StillWhenClosed>
        </div>
      )}
    </section>
  );
}
