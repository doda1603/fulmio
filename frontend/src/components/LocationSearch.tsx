import { t } from '@lingui/core/macro';
import { useRef, useState, type KeyboardEvent } from 'react';
import { GeocodingService, type Location } from '$lib/geocodingService';
import { errorText } from '$lib/react/errors';
import { useLatest } from '$lib/react/useLatest';
import { toast } from '$lib/ui/toast';
import { formatDecimal } from '$lib/weather/utils';
import { Icon } from './ui/Icon';
import css from './LocationSearch.module.css';

interface Props {
  placeholder?: string;
  disabled?: boolean;
  onLocationSelected?: (location: Location) => void;
}

/** What was found, nothing after an error: a toast says why */
async function findLocations(query: string): Promise<Location[]> {
  try {
    return await GeocodingService.searchLocations(query, 8);
  } catch (error) {
    toast.error(errorText(error, t`Suche fehlgeschlagen`));
    return [];
  }
}

export function LocationSearch({ placeholder, disabled = false, onLocationSelected }: Props) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Location[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const searchTimeout = useRef<ReturnType<typeof setTimeout>>(undefined);
  const searchInput = useRef<HTMLInputElement>(null);
  const latestQuery = useLatest(searchQuery);

  function hideResults() {
    setSearchResults([]);
    setShowResults(false);
  }

  async function performSearch(query: string) {
    if (!query.trim() || query.length < 2) {
      hideResults();
      return;
    }
    setIsSearching(true);
    const results = await findLocations(query);
    setSearchResults(results);
    setShowResults(results.length > 0);
    setIsSearching(false);
  }

  // Debounced search
  function handleInput(query: string) {
    setSearchQuery(query);
    clearTimeout(searchTimeout.current);
    if (query.length < 2) {
      hideResults();
      return;
    }
    // By then the field may have been cleared or filled by a choice from the list
    searchTimeout.current = setTimeout(() => void performSearch(latestQuery.current), 300);
  }

  function selectLocation(location: Location) {
    setSearchQuery(GeocodingService.formatLocationName(location));
    hideResults();
    onLocationSelected?.(location);
  }

  function clearSearch() {
    setSearchQuery('');
    hideResults();
    searchInput.current?.focus();
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') setShowResults(false);
  }

  function handleFocus() {
    if (searchResults.length > 0) setShowResults(true);
  }

  function handleBlur() {
    // Delay hiding results to allow clicking on them
    setTimeout(() => setShowResults(false), 200);
  }

  return (
    <div className="relative w-full">
      {/* Search Input */}
      <div className="relative">
        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
          <Icon name="magnifying-glass" className="w-5 h-5 text-gray-400" />
        </div>

        <input
          ref={searchInput}
          value={searchQuery}
          onChange={(event) => handleInput(event.currentTarget.value)}
          onKeyDown={handleKeydown}
          onFocus={handleFocus}
          onBlur={handleBlur}
          type="text"
          placeholder={placeholder ?? t`Stadt suchen...`}
          disabled={disabled}
          className="w-full pl-10 pr-12 py-3 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-500 dark:placeholder-gray-400 focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:bg-gray-100 dark:disabled:bg-gray-700 disabled:cursor-not-allowed transition-colors duration-200"
        />

        {/* Loading Spinner or Clear Button */}
        <div className="absolute inset-y-0 right-0 pr-3 flex items-center">
          {isSearching ? (
            <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-600" />
          ) : (
            searchQuery && (
              <button
                onClick={clearSearch}
                type="button"
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
                aria-label={t`Suche löschen`}
              >
                <Icon name="x" className="w-5 h-5" />
              </button>
            )
          )}
        </div>
      </div>

      {/* Search Results Dropdown */}
      {showResults && (
        <div
          className={`${css.results} absolute z-50 w-full mt-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg shadow-lg max-h-80 overflow-y-auto`}
        >
          {searchResults.length === 0 && !isSearching ? (
            <div className="p-4 text-center">
              <div className="text-gray-400 mb-2">
                <Icon name="magnifying-glass" className="mx-auto h-6 w-6" />
              </div>
              <p className="text-sm text-gray-500 dark:text-gray-400">{t`Keine Orte gefunden`}</p>
            </div>
          ) : (
            searchResults.map((location) => <Result key={location.id} location={location} onSelect={() => selectLocation(location)} />)
          )}
        </div>
      )}
    </div>
  );
}

function Result({ location, onSelect }: { location: Location; onSelect: () => void }) {
  const region = GeocodingService.getRegionalInfo(location);
  const { elevation, population } = location;

  return (
    <button
      onClick={onSelect}
      className="w-full px-4 py-3 text-left hover:bg-gray-50 dark:hover:bg-gray-700 border-b border-gray-100 dark:border-gray-700 last:border-b-0 focus:bg-gray-50 dark:focus:bg-gray-700 focus:outline-none transition-colors duration-150"
    >
      <div className="flex items-center justify-between">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <Icon name="map-pin" duotone className="h-5 w-5 text-blue-500 dark:text-blue-400" />
            <div>
              <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{location.name}</p>
              <div className="text-xs text-gray-500 dark:text-gray-400">
                {region && (
                  <p className="truncate">
                    <span className="font-medium">{`${GeocodingService.getRegionalUnitName(location)}:`}</span> {region}
                  </p>
                )}
                <p className="truncate">{GeocodingService.getLocationDescription(location)}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Additional Info */}
        <div className="flex flex-col items-end text-xs text-gray-400 dark:text-gray-500 ml-2">
          {!!elevation && <span>{`${elevation}m`}</span>}
          {!!population && population > 1000 && <span>{t`${formatDecimal(population / 1000, 0)}k Einw.`}</span>}
        </div>
      </div>
    </button>
  );
}
