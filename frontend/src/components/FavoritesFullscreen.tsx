import { plural, t } from '@lingui/core/macro';
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  type RefObject,
} from 'react';
import { FavoritesService, type FavoriteLocation, type SortOption } from '$lib/favoritesService';
import type { Location } from '$lib/geocodingService';
import type { IconName } from '$lib/icons/glyphs';
import { failureOf } from '$lib/react/errors';
import { useFlip } from '$lib/react/useFlip';
import { useLatest } from '$lib/react/useLatest';
import { useStore } from '$lib/react/useStore';
import { toast } from '$lib/ui/toast';
import { minuteClock } from '$lib/weather/clock';
import { classifyRainRate, rateFrom15min } from '$lib/weather/precipIntensity';
import { formatTime } from '$lib/weather/utils';
import { nearbyTerrain } from '$lib/weather/world/elevationTiles';
import { placeGradient, placeScene } from '$lib/weather/world/placeScene';
import { reliefAt } from '$lib/weather/world/state';
import { placeSeed, proceduralTerrain } from '$lib/weather/world/terrain';
import { WeatherService, type FavoritesWeatherData } from '$lib/weatherService';
import { LocationSearch } from './LocationSearch';
import { Icon } from './ui/Icon';
import { PlaceScene } from './weather/world/PlaceScene';
import css from './FavoritesFullscreen.module.css';

export interface FavoritesFullscreenHandle {
  /** Reloads the list when something about the places has changed outside */
  loadFavorites: () => Promise<void>;
}

interface Props {
  currentLocation?: Location | null;
  onLocationSelected?: (location: Location) => void;
  onFavoriteAdded?: (favorite: FavoriteLocation) => void;
  onFavoriteRemoved?: (id: string) => void;
  selectedModel?: string;
  onClose?: () => void;
  isOpen?: boolean;
  ref?: Ref<FavoritesFullscreenHandle>;
}

const SORT_OPTIONS = FavoritesService.getSortOptions();
/** Icons per sort order; the emoji fields from getSortOptions are no longer shown. */
const SORT_ICONS: Record<SortOption, IconName> = {
  newest: 'clock',
  oldest: 'calendar-blank',
  'name-asc': 'sort-ascending',
  'name-desc': 'sort-descending',
  nickname: 'star',
  country: 'globe-hemisphere-west',
  manual: 'hand-tap',
};
const FLIP_MS = 180;
const nothing = () => {};

/** "Meine Orte". The list and its weather remain as long as the weather page is open. */
export function FavoritesFullscreen({
  onLocationSelected = nothing,
  onFavoriteAdded = nothing,
  onFavoriteRemoved = nothing,
  selectedModel = 'best_match',
  onClose = nothing,
  isOpen = false,
  ref,
}: Props) {
  const list = useRef<HTMLDivElement>(null);
  const measure = useFlip(list, FLIP_MS);
  const [favorites, setFavorites] = useState<FavoriteLocation[]>([]);
  const [sortOption, setSortOption] = useState<SortOption>('newest');
  const weather = useFavoritesWeather(isOpen, favorites, selectedModel);

  /** When something moves in the list, every card glides from its old position to the new one */
  function showFavorites(next: FavoriteLocation[]) {
    measure();
    setFavorites(next);
  }

  async function loadFavorites(): Promise<FavoriteLocation[]> {
    const next = FavoritesService.sortFavorites(await FavoritesService.getFavorites());
    showFavorites(next);
    return next;
  }

  useImperativeHandle(ref, () => ({ loadFavorites: async () => void (await loadFavorites()) }));

  useEffect(() => {
    void FavoritesService.getSortSettingsAsync().then((settings) => setSortOption(settings.option));
  }, []);

  const loaded = useRef(false);
  const loadOnce = useEffectEvent(() => {
    if (loaded.current) return;
    loaded.current = true;
    void loadFavorites();
  });
  useEffect(() => {
    if (isOpen) loadOnce();
  }, [isOpen]);

  // ---- Reordering ----

  /** New order that has not been saved yet */
  const newOrder = useRef<FavoriteLocation[] | null>(null);

  function moveFavorite(from: number, to: number) {
    if (from < 0 || to < 0 || to >= favorites.length || from === to) return;
    const next = [...favorites];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    newOrder.current = next;
    showFavorites(next);
  }

  function saveManualOrder() {
    const order = newOrder.current;
    if (!order) return;
    newOrder.current = null;
    FavoritesService.updateManualOrder(order.map((favorite) => favorite.id));
    setSortOption('manual');
  }

  function changeSortOption(option: SortOption) {
    setSortOption(option);
    const { manualOrder } = FavoritesService.getSortSettings();
    FavoritesService.saveSortSettings({ option, manualOrder });
    showFavorites(FavoritesService.sortFavorites(favorites));
  }

  // ---- Adding, removing, default place ----

  // After the server has answered, what the page passes in at that point counts
  const added = useLatest(onFavoriteAdded);
  const removed = useLatest(onFavoriteRemoved);

  const adding = useRef(false);
  const [searchRound, setSearchRound] = useState(0);

  /** Add a place directly from the search field of the list */
  async function addPlace(location: Location) {
    if (adding.current) return;
    const known = favorites.some(
      (favorite) =>
        Math.abs(favorite.location.latitude - location.latitude) < 0.0001 &&
        Math.abs(favorite.location.longitude - location.longitude) < 0.0001,
    );
    if (known) {
      toast.info(t`${location.name} ist schon gemerkt`);
      setSearchRound((round) => round + 1);
      return;
    }
    adding.current = true;
    const failure = await failureOf(async () => {
      const favorite = await FavoritesService.addFavorite(location);
      await loadFavorites();
      added.current(favorite);
      toast.success(t`${location.name} gemerkt`);
    }, t`Ort konnte nicht gemerkt werden`);
    if (failure) toast.error(failure);
    adding.current = false;
    setSearchRound((round) => round + 1);
  }

  /** Reports whether there are places left afterwards */
  async function removeFavorite(favorite: FavoriteLocation): Promise<boolean> {
    const name = FavoritesService.formatFavoriteDisplay(favorite);
    if (!confirm(t`„${name}“ aus deinen Orten entfernen?`)) return true;
    let left = favorites.length;
    const failure = await failureOf(async () => {
      await FavoritesService.removeFavorite(favorite.id);
      left = (await loadFavorites()).length;
      removed.current(favorite.id);
      toast.success(t`Ort entfernt`);
    }, t`Ort konnte nicht entfernt werden`);
    if (failure) toast.error(failure);
    return left > 0;
  }

  async function setDefaultFavorite(favorite: FavoriteLocation) {
    if (favorite.isDefault) return;
    const failure = await failureOf(async () => {
      await FavoritesService.setDefaultFavorite(favorite.id);
      await loadFavorites();
      toast.success(t`Als Standard-Ort gesetzt`);
    }, t`Fehler beim Setzen des Standard-Orts`);
    if (failure) toast.error(failure);
  }

  if (!isOpen) return null;

  return (
    <FavoritesDialog
      list={list}
      favorites={favorites}
      weather={weather}
      sortOption={sortOption}
      searchRound={searchRound}
      onSort={changeSortOption}
      onMove={moveFavorite}
      onMoved={saveManualOrder}
      onAdd={(location) => void addPlace(location)}
      onRemove={removeFavorite}
      onSetDefault={(favorite) => void setDefaultFavorite(favorite)}
      onSelect={(favorite) => {
        onLocationSelected(favorite.location);
        onClose();
      }}
      onClose={onClose}
    />
  );
}

// ---- Window ----

interface DialogProps {
  list: RefObject<HTMLDivElement | null>;
  favorites: FavoriteLocation[];
  weather: Record<string, FavoriteWeatherInfo>;
  sortOption: SortOption;
  /** Increases after every place added: the search field should be empty again */
  searchRound: number;
  onSort: (option: SortOption) => void;
  onMove: (from: number, to: number) => void;
  /** Released: the order can be saved */
  onMoved: () => void;
  onAdd: (location: Location) => void;
  /** Returns whether there are places left afterwards */
  onRemove: (favorite: FavoriteLocation) => Promise<boolean>;
  onSetDefault: (favorite: FavoriteLocation) => void;
  onSelect: (favorite: FavoriteLocation) => void;
  onClose: () => void;
}

/** Exists only while the list is open: editing and menu start from scratch every time */
function FavoritesDialog({
  list,
  favorites,
  weather,
  sortOption,
  searchRound,
  onSort,
  onMove,
  onMoved,
  onAdd,
  onRemove,
  onSetDefault,
  onSelect,
  onClose,
}: DialogProps) {
  const now = useStore(minuteClock);
  const [animationReady, setAnimationReady] = useState(false);
  // Normally a tap opens the place. Reordering, default place and removing are in edit mode.
  const [editing, setEditing] = useState(false);
  const [showSortMenu, setShowSortMenu] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const { dragId, startDrag } = useGripDrag(list, favorites, onMove, onMoved);

  useEffect(() => {
    // Small delay to ensure render happens before transitions
    const timer = setTimeout(() => setAnimationReady(true), 50);
    return () => clearTimeout(timer);
  }, []);

  // Dialog: move focus in and back, lock page scrolling
  useEffect(() => {
    const returnFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const html = document.documentElement;
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = html.style.overflow;
    document.body.style.overflow = 'hidden';
    html.style.overflow = 'hidden';
    const focusTimer = setTimeout(() => closeButton.current?.focus(), 0);

    return () => {
      clearTimeout(focusTimer);
      document.body.style.overflow = prevBodyOverflow;
      html.style.overflow = prevHtmlOverflow;
      if (returnFocusEl && document.contains(returnFocusEl)) returnFocusEl.focus();
    };
  }, []);

  const handleEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    if (showSortMenu) setShowSortMenu(false);
    else if (editing) setEditing(false);
    else onClose();
  });
  useEffect(() => {
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, []);

  /** Tab stays inside the dialog. */
  function handlePanelKeydown(event: ReactKeyboardEvent) {
    if (event.key !== 'Tab' || !panel.current) return;
    const focusable = Array.from(
      panel.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetParent !== null);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function handleGripKeydown(event: ReactKeyboardEvent<HTMLElement>, index: number) {
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const grip = event.currentTarget;
    onMove(index, index + step);
    onMoved();
    // The handle moves with its card, the focus should stay on it
    requestAnimationFrame(() => grip.focus());
  }

  async function remove(favorite: FavoriteLocation) {
    if (!(await onRemove(favorite))) setEditing(false);
  }

  return (
    // Overlay: full screen on mobile, centered panel from sm up
    <div
      className={`fav-overlay fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm transition-opacity duration-300 ${animationReady ? 'opacity-100' : 'opacity-0'}`}
    >
      <div
        className="flex h-full w-full sm:items-center sm:justify-center sm:p-6"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
        role="presentation"
      >
        {/* Keyboard handling for the whole window, it is not a control of its own */}
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
        <div
          ref={panel}
          className={`${css['fav-panel']} wx-page dark relative flex h-full w-full flex-col overflow-hidden transition-all duration-300 sm:h-auto sm:max-h-[min(85vh,52rem)] sm:max-w-xl sm:rounded-[2rem] sm:border sm:border-white/15 sm:shadow-2xl ${animationReady ? 'translate-y-0' : 'translate-y-4'}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby="favorites-dialog-title"
          tabIndex={-1}
          onKeyDown={handlePanelKeydown}
        >
          {/* Header: title, edit, close; below it search or sorting */}
          <header className={`${css['safe-area-top']} relative z-20 border-b border-white/10 px-4 pb-3 sm:px-5`}>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 id="favorites-dialog-title" className="text-2xl font-extrabold tracking-tight text-white">
                  {t`Meine Orte`}
                </h2>
                {favorites.length > 0 && (
                  <p className="text-xs text-white/70">
                    {`${plural(favorites.length, { one: '# Ort', other: '# Orte' })} · ${editing ? t`am Griff ziehen zum Ordnen` : t`Tippen zum Anzeigen`}`}
                  </p>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {favorites.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(!editing);
                      setShowSortMenu(false);
                    }}
                    aria-pressed={editing}
                    className={`min-h-11 rounded-full px-4 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${
                      editing ? 'bg-white text-zinc-900 hover:bg-zinc-200' : 'bg-white/10 text-white hover:bg-white/20'
                    }`}
                  >
                    {editing ? t`Fertig` : t`Bearbeiten`}
                  </button>
                )}
                <button
                  type="button"
                  ref={closeButton}
                  onClick={onClose}
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                  aria-label={t`Meine Orte schließen`}
                >
                  <Icon name="x" className="w-5 h-5 text-white" />
                </button>
              </div>
            </div>

            <div className="mt-3">
              {editing ? (
                favorites.length > 1 && (
                  <SortMenu
                    open={showSortMenu}
                    onOpenChange={setShowSortMenu}
                    value={sortOption}
                    onValueChange={(option) => {
                      onSort(option);
                      setShowSortMenu(false);
                    }}
                  />
                )
              ) : (
                <LocationSearch key={searchRound} placeholder={t`Ort hinzufügen`} onLocationSelected={onAdd} />
              )}
            </div>
          </header>

          {/* List of places */}
          <div
            ref={list}
            className={`fav-list flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-4 sm:px-5 space-y-3 scrollbar-hide ${dragId ? 'select-none' : ''}`}
          >
            {favorites.length === 0 ? (
              // Empty state
              <div className="flex flex-col items-center justify-center h-full py-16 text-center">
                <Icon name="star" duotone className="mb-4 h-15 w-15 text-amber-500" />
                <h3 className="text-xl font-semibold text-white mb-2">{t`Noch keine Orte gemerkt`}</h3>
                <p className="text-white/70 max-w-xs">{t`Such oben nach einem Ort, dann erscheint er hier mit seinem Himmel.`}</p>
              </div>
            ) : (
              favorites.map((favorite, index) => (
                <FavoriteCard
                  key={favorite.id}
                  favorite={favorite}
                  weather={weather[favorite.id]}
                  now={now}
                  delay={index * 50}
                  animate={animationReady && !editing}
                  editing={editing}
                  dragging={dragId === favorite.id}
                  onSelect={() => onSelect(favorite)}
                  onSetDefault={() => onSetDefault(favorite)}
                  onRemove={() => void remove(favorite)}
                  onGripDown={(event) => startDrag(event, favorite.id)}
                  onGripKeyDown={(event) => handleGripKeydown(event, index)}
                />
              ))
            )}
            <div className={css['fav-list-end']} aria-hidden="true" />
          </div>
        </div>
      </div>
    </div>
  );
}

interface SortMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: SortOption;
  onValueChange: (option: SortOption) => void;
}

function SortMenu({ open, onOpenChange, value, onValueChange }: SortMenuProps) {
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        className="flex min-h-11 w-full items-center gap-2.5 rounded-2xl bg-white/10 px-3 text-left text-sm text-white transition-colors hover:bg-white/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Icon name="arrows-down-up" className="h-5 w-5 text-white/70" />
        <span className="min-w-0 flex-1 truncate">
          {t`Sortierung:`}{' '}<span className="font-semibold">{SORT_OPTIONS.find((option) => option.value === value)?.label ?? ''}</span>
        </span>
        <Icon name="caret-down" className={`h-4 w-4 text-white/70 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          className="absolute inset-x-0 top-full z-50 mt-2 overflow-hidden rounded-2xl bg-white py-2 shadow-2xl dark:bg-zinc-800"
          role="menu"
          aria-label={t`Sortierung`}
        >
          {SORT_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="menuitemradio"
              aria-checked={value === option.value}
              onClick={() => onValueChange(option.value)}
              className={`flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-gray-100 dark:hover:bg-zinc-700 ${
                value === option.value
                  ? 'bg-blue-50 font-medium text-blue-700 dark:bg-blue-900/30 dark:text-blue-300'
                  : 'text-gray-700 dark:text-gray-200'
              }`}
            >
              <Icon name={SORT_ICONS[option.value] ?? 'list'} className="h-4 w-4" />
              <span>{option.label}</span>
              {value === option.value && <Icon name="check" className="w-4 h-4 ml-auto" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Dragging by the handle, with mouse and finger. Listeners are on the window: while reordering, React also
 * moves the dragged card, and its handle loses the pointer in the process.
 */
function useGripDrag(
  list: RefObject<HTMLDivElement | null>,
  favorites: FavoriteLocation[],
  onMove: (from: number, to: number) => void,
  onMoved: () => void,
) {
  const [drag, setDrag] = useState<{ id: string; pointerId: number } | null>(null);

  const follow = useEffectEvent((event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId || !list.current) return;
    const from = favorites.findIndex((favorite) => favorite.id === drag.id);
    const cards = Array.from(list.current.querySelectorAll<HTMLElement>('[data-fav-id]'));
    const middle = (i: number) => {
      const rect = cards[i].getBoundingClientRect();
      return rect.top + rect.height / 2;
    };
    // Only swap once the pointer has passed the middle of another card:
    // otherwise two cards jump back and forth during the move animation
    for (let i = 0; i < from; i++) {
      if (event.clientY < middle(i)) return onMove(from, i);
    }
    for (let i = cards.length - 1; i > from; i--) {
      if (event.clientY > middle(i)) return onMove(from, i);
    }
  });

  const drop = useEffectEvent((event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    setDrag(null);
    onMoved();
  });

  useEffect(() => {
    if (!drag) return;
    window.addEventListener('pointermove', follow);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', drop);
    return () => {
      window.removeEventListener('pointermove', follow);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', drop);
    };
  }, [drag]);

  function startDrag(event: ReactPointerEvent<HTMLElement>, id: string) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // No preventDefault: the handle should get focus when tapped,
    // so that the arrow keys work afterwards too
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ id, pointerId: event.pointerId });
  }

  return { dragId: drag?.id ?? null, startDrag };
}

// ---- Place card ----

interface CardProps {
  favorite: FavoriteLocation;
  weather: FavoriteWeatherInfo | undefined;
  now: Date;
  /** How long (ms) the card waits for the one above it when appearing */
  delay: number;
  animate: boolean;
  editing: boolean;
  dragging: boolean;
  onSelect: () => void;
  onSetDefault: () => void;
  onRemove: () => void;
  onGripDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onGripKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
}

function FavoriteCard({
  favorite,
  weather,
  now,
  delay,
  animate,
  editing,
  dragging,
  onSelect,
  onSetDefault,
  onRemove,
  onGripDown,
  onGripKeyDown,
}: CardProps) {
  const { location, isDefault } = favorite;
  const ready = weather && !weather.loading && !weather.error ? weather : null;
  const displayName = FavoritesService.formatFavoriteDisplay(favorite);
  const region = location.admin1_name || location.country || '';
  const scene = ready && placeScene(ready, location, now);
  const landscape = landscapeOf(location);

  return (
    <div
      data-fav-id={favorite.id}
      className={`${css['fav-card']} relative w-full overflow-hidden rounded-[1.75rem] text-white transition-[height,box-shadow] duration-200 ${
        editing ? 'h-[4.5rem]' : 'h-32'
      } ${dragging ? 'z-10 shadow-2xl ring-2 ring-white/80' : ''} ${animate ? css['animate-slide-up'] : ''}`}
      style={{ animationDelay: `${delay}ms`, background: editing && scene ? placeGradient(scene) : undefined }}
    >
      {scene && !editing && <PlaceScene scene={scene} terrain={landscape.terrain} seed={landscape.seed} />}

      {editing ? (
        <div className="relative flex h-full items-center gap-1.5 pl-1 pr-2.5">
          <button
            type="button"
            className={`${css['fav-grip']} flex h-12 w-10 shrink-0 cursor-grab items-center justify-center rounded-2xl text-white/90 transition-colors hover:bg-white/15 active:cursor-grabbing focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80`}
            aria-label={t`${displayName} verschieben, auch mit den Pfeiltasten hoch und runter`}
            onPointerDown={onGripDown}
            onKeyDown={onGripKeyDown}
          >
            <Icon name="dots-six-vertical" className="h-6 w-6" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-semibold leading-tight">{displayName}</p>
            <p className="truncate text-xs text-white/85">{isDefault ? t`Standard-Ort` : region}</p>
          </div>
          <button
            type="button"
            onClick={onSetDefault}
            aria-pressed={isDefault}
            aria-label={isDefault ? t`${displayName} ist der Standard-Ort` : t`${displayName} als Standard-Ort setzen`}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
              isDefault ? 'bg-yellow-300 text-yellow-950' : 'bg-black/35 text-white hover:bg-black/55'
            }`}
          >
            <Icon name="star" duotone={isDefault} className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={onRemove}
            aria-label={t`${displayName} entfernen`}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-black/35 text-white transition-colors hover:bg-red-500/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
          >
            <Icon name="trash" className="h-5 w-5" />
          </button>
        </div>
      ) : (
        <>
          {/* The whole card selects the place */}
          <button
            type="button"
            className="absolute inset-0 z-0 rounded-[1.75rem] cursor-pointer focus:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-white/80"
            onClick={onSelect}
            aria-label={isDefault ? t`${displayName} anzeigen (Standard-Ort)` : t`${displayName} anzeigen`}
          />

          {/* Place and location on the left, temperature on the right; room for sun or moon stays in between */}
          <div className={`${css['fav-text']} pointer-events-none relative flex h-full justify-between gap-3 px-4 pt-3.5 pb-2.5`}>
            <div className="flex min-w-0 max-w-[62%] flex-col justify-between">
              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-1.5">
                  <h3 className="truncate text-xl font-bold leading-tight">{displayName}</h3>
                  {isDefault && <Icon name="star" duotone className="h-4 w-4 shrink-0 text-yellow-300" />}
                </div>
                <p className="mt-0.5 truncate text-xs tabular-nums text-white/85">
                  {`${region}${ready?.timeZone ? `${region ? ' · ' : ''}${formatTime(now, ready.timeZone)}` : ''}`}
                </p>
              </div>
              <p className="truncate text-xs tabular-nums text-white/85">
                {weather?.loading && <span className="inline-block h-3 w-28 animate-pulse rounded-full bg-white/25" />}
                {!weather?.loading && weather?.error && t`Wetter nicht verfügbar`}
                {ready && summaryOf(ready)}
              </p>
            </div>

            <div className="flex shrink-0 items-end">
              {weather?.loading ? (
                <span className="h-10 w-16 animate-pulse rounded-xl bg-white/25" />
              ) : ready && ready.temperature != null ? (
                <span className={css['fav-degrees']}>{degrees(ready.temperature)}</span>
              ) : (
                <span className="text-2xl text-white/60">–</span>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

const degrees = (value: number) => `${Math.round(value)}°`;

const summaryOf = ({ description, temperatureMax, temperatureMin }: FavoriteWeatherInfo): string =>
  temperatureMax != null && temperatureMin != null
    ? `${description} · H ${degrees(temperatureMax)} T ${degrees(temperatureMin)}`
    : description;

/** Mountains and key figure per place: the real profile once the place has been opened */
function landscapeOf({ latitude, longitude, elevation }: Location) {
  const seed = placeSeed(latitude, longitude);
  const known = nearbyTerrain(latitude, longitude);
  // null means: the elevation data shows no mountains there
  const relief = known === null ? 0.08 : reliefAt(latitude, longitude, elevation ?? null);
  return { seed, terrain: known ?? proceduralTerrain(seed, relief, elevation ?? 0) };
}

// ---- Weather of the places ----

/** What a place card needs: values, text and the ingredients for its sky. */
interface FavoriteWeatherInfo {
  loading: boolean;
  error?: string;
  temperature: number | null;
  temperatureMax: number | null;
  temperatureMin: number | null;
  cloudCover: number;
  /** mm/h */
  precipitation: number;
  /** cm/h */
  snowfall: number;
  weatherCode: number | null;
  timeZone?: string;
  description: string;
}

const NO_WEATHER: FavoriteWeatherInfo = {
  loading: false,
  temperature: null,
  temperatureMax: null,
  temperatureMin: null,
  cloudCover: 0,
  precipitation: 0,
  snowfall: 0,
  weatherCode: null,
  description: '',
};
const LOADING: FavoriteWeatherInfo = { ...NO_WEATHER, loading: true };

function mapFavoritesDataToWeatherInfo(data: FavoritesWeatherData): FavoriteWeatherInfo {
  if (data.error || !data.current) {
    return { ...NO_WEATHER, error: data.error || t`Keine Daten` };
  }

  const { current, daily } = data;
  const cloud = Math.max(0, Math.min(100, current.cloudCover));

  return {
    ...NO_WEATHER,
    temperature: current.temperature,
    temperatureMax: daily?.temperatureMax ?? null,
    temperatureMin: daily?.temperatureMin ?? null,
    cloudCover: cloud,
    // Open-Meteo `current` returns sums over 15 min; the sky expects hourly values.
    precipitation: rateFrom15min(current.precipitation),
    snowfall: rateFrom15min(current.snowfall),
    weatherCode: current.weatherCode,
    timeZone: data.timezone,
    description: getWeatherDescription(current.isDay, cloud, (current.rain ?? 0) + (current.showers ?? 0)),
  };
}

function getWeatherDescription(isDay: boolean, cloudCover: number, rain: number): string {
  // rain: Open-Meteo `current` rain+showers (interval 900 s) = sum of the previous 15 min, without snow.
  const intensity = classifyRainRate(rateFrom15min(rain));
  if (intensity === 'heavy') return t`Starker Regen`;
  if (intensity === 'moderate') return t`Regen`;
  if (intensity === 'light') return t`Leichter Regen`;
  if (cloudCover >= 80) return t`Bedeckt`;
  if (cloudCover >= 50) return t`Bewölkt`;
  if (cloudCover >= 20) return t`Leicht bewölkt`;
  return isDay ? t`Sonnig` : t`Klar`;
}

/** Lightweight batch fetch: a single request for all favorites */
async function fetchWeatherOf(favorites: FavoriteLocation[]): Promise<Record<string, FavoriteWeatherInfo>> {
  const batch = await WeatherService.fetchFavoritesWeatherBatch(
    favorites.map(({ location }) => ({ lat: location.latitude, lon: location.longitude })),
  );
  return Object.fromEntries(
    favorites.map(({ id, location }) => {
      const data = batch.get(`${location.latitude.toFixed(4)}_${location.longitude.toFixed(4)}`);
      return [id, data ? mapFavoritesDataToWeatherInfo(data) : { ...NO_WEATHER, error: t`Fehler beim Laden` }];
    }),
  );
}

/** Weather per place, loaded on opening and when places are added or removed */
function useFavoritesWeather(
  isOpen: boolean,
  favorites: FavoriteLocation[],
  selectedModel: string,
): Record<string, FavoriteWeatherInfo> {
  const [answers, setAnswers] = useState<Record<string, FavoriteWeatherInfo>>({});
  /** Places and model of the last request */
  const asked = useRef<string | null>(null);

  // Independent of the order: reordering does not reload the weather
  const ids = favorites
    .map((favorite) => favorite.id)
    .sort()
    .join(',');
  const key = ids && selectedModel ? `${selectedModel}:${ids}` : null;

  const load = useEffectEvent(() => {
    if (asked.current === key) return;
    asked.current = key;
    if (!key) return;
    void fetchWeatherOf(favorites).then((weather) => {
      if (asked.current === key) setAnswers(weather);
    });
  });
  useEffect(() => {
    if (isOpen) load();
  }, [isOpen, key]);

  // Cards already loaded keep their weather, only new ones show the loading state
  return key ? Object.fromEntries(favorites.map(({ id }) => [id, answers[id] ?? LOADING])) : {};
}
