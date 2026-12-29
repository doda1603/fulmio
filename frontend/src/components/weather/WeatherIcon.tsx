import { useStore } from '$lib/react/useStore';
import { resolvedDark } from '$lib/stores/theme';
import { useDarkSurface } from '$lib/weather/surface';
import { weatherIconSrc } from '$lib/weather/utils';

interface Props {
	/** Path from `getWeatherIconPng` and related functions, or a weather emoji */
	icon: string | null | undefined;
	/**
	 * What the icon sits on. `sky`: sky and always-dark areas (hero, dark
	 * strips). `card`: always-light area. `auto`: card that follows the app theme.
	 */
	surface?: 'auto' | 'sky' | 'card';
	className?: string;
	/** Load right away instead of only when it comes into view (icons on the first screen) */
	eager?: boolean;
}

export function WeatherIcon({ icon, surface = 'auto', className = '', eager = false }: Props) {
	// The weather page is always dark, whatever theme the app has
	const darkPage = useDarkSurface();
	const darkTheme = useStore(resolvedDark);
	const palette = surface === 'sky' || (surface === 'auto' && (darkPage || darkTheme)) ? 'sky' : 'card';
	// `loading` before `src`: Safari starts to load as soon as it sees the address
	return <img loading={eager ? undefined : 'lazy'} src={weatherIconSrc(icon, palette)} alt="" className={`object-contain ${className}`} />;
}
