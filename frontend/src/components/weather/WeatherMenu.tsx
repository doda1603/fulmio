import { t } from '@lingui/core/macro';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { IconName } from '$lib/icons/glyphs';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { scale, usePresence } from '$lib/react/transitions';
import { Icon } from '../ui/Icon';

export interface WeatherMenuItem {
  id: string;
  icon: IconName;
  label: string;
  hint?: string;
  /** From this width on, the entry is directly in the header and missing from the menu */
  hideFrom?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  attention?: boolean;
  onSelect: () => void;
}

interface Props {
  items: WeatherMenuItem[];
  /** Dot on the button, e.g. for outdated data */
  attention?: boolean;
}

const HIDE_FROM = { sm: 'sm:hidden', md: 'md:hidden', lg: 'lg:hidden' } as const;

const ENABLED = 'button:not([disabled])';

const popUp = scale({ start: 0.96, duration: 120 });

export function WeatherMenu({ items, attention = false }: Props) {
  const [open, setOpen] = useState(false);
  const [mounted, menu] = usePresence(open, popUp);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const uid = useId();

  function close(returnFocus = false) {
    setOpen(false);
    if (returnFocus) trigger.current?.focus();
  }

  function select(item: WeatherMenuItem) {
    close();
    item.onSelect();
  }

  function onKeyDown(e: KeyboardEvent) {
    if (!open || !list.current) return;
    const buttons = [...list.current.querySelectorAll<HTMLButtonElement>(ENABLED)].filter((b) => b.offsetParent !== null);
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      buttons[(index + 1) % buttons.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      buttons[(index - 1 + buttons.length) % buttons.length]?.focus();
    } else if (e.key === 'Tab') {
      close();
    }
  }

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLButtonElement>(ENABLED)?.focus();
    const outside = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  return (
    <div className="relative" ref={root}>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={`${uid}-menu`}
        aria-label={t`Mehr`}
        title={t`Mehr`}
        className={`relative flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
          open
            ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900'
            : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/10'
        }`}
      >
        <Icon name="dots-three" className="h-6 w-6" />
        {attention && !open && (
          <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-white dark:ring-zinc-900" aria-hidden="true" />
        )}
      </button>

      {mounted && (
        <div
          ref={(node) => {
            list.current = node;
            menu(node);
          }}
          id={`${uid}-menu`}
          role="menu"
          tabIndex={-1}
          onKeyDown={onKeyDown}
          className="absolute right-0 top-full z-40 mt-2 w-64 origin-top-right overflow-hidden rounded-2xl border border-gray-200 bg-white p-1.5 shadow-xl dark:border-white/10 dark:bg-zinc-900"
        >
          <StillWhenClosed open={open}>
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => select(item)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-gray-100 focus-visible:bg-gray-100 focus-visible:outline-none disabled:opacity-50 dark:hover:bg-white/10 dark:focus-visible:bg-white/10 ${
                  item.hideFrom ? HIDE_FROM[item.hideFrom] : ''
                }`}
              >
                <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-700 dark:bg-white/10 dark:text-gray-200">
                  <Icon name={item.icon} className="h-[18px] w-[18px]" />
                  {item.attention && <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-500" aria-hidden="true" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-gray-900 dark:text-white">{item.label}</span>
                  {item.hint && <span className="block text-xs leading-snug text-gray-500 dark:text-gray-400">{item.hint}</span>}
                </span>
              </button>
            ))}
          </StillWhenClosed>
        </div>
      )}
    </div>
  );
}
