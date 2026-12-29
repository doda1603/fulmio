import { readable, writable, get } from '../store';

const browser = typeof window !== 'undefined';

type Theme = 'light' | 'dark' | 'system';

class ThemeManager {
	private mediaQuery: MediaQueryList | null = null;
	public store = writable<Theme>('system');

	constructor() {
		if (browser) {
			this.mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
			this.init();
		}
	}

	private init() {
		if (!browser) return;

		const savedTheme = localStorage.getItem('theme') as Theme | null;
		const prefersDark = this.mediaQuery?.matches ?? false;

		if (savedTheme === 'dark' || savedTheme === 'light' || savedTheme === 'system') {
			this.setTheme(savedTheme, false);
		} else if (prefersDark) {
			this.setTheme('dark', false);
		} else {
			this.setTheme('light', false);
		}

		this.mediaQuery?.addEventListener('change', (e) => {
			const currentTheme = get(this.store);
			if (currentTheme === 'system') {
				this.applySystemTheme(e.matches);
			}
		});
	}

	private applySystemTheme(prefersDark: boolean) {
		if (!browser) return;
		const root = document.documentElement;
		if (prefersDark) {
			root.classList.add('dark');
		} else {
			root.classList.remove('dark');
		}
	}

	public setTheme(theme: Theme, persist = true) {
		if (!browser) return theme;

		const root = document.documentElement;

		if (theme === 'dark') {
			root.classList.add('dark');
		} else if (theme === 'light') {
			root.classList.remove('dark');
		} else {
			this.applySystemTheme(this.mediaQuery?.matches ?? false);
		}

		if (persist) {
			localStorage.setItem('theme', theme);
		}

		this.store.set(theme);
		return theme;
	}

	public toggleTheme() {
		const currentTheme = get(this.store);
		let newTheme: Theme;
		
		if (currentTheme === 'dark') {
			newTheme = 'system';
		} else if (currentTheme === 'light') {
			newTheme = 'dark';
		} else {
			newTheme = 'light';
		}

		this.setTheme(newTheme);
		return newTheme;
	}

	public getCurrentTheme(): Theme {
		return get(this.store);
	}
}

export const themeManager = new ThemeManager();
export const theme = themeManager.store;

/**
 * What the page really shows right now. `theme` can be 'system' and does not
 * fire when the system switches, so this watches the class on <html> instead.
 */
export const resolvedDark = readable(false, (set) => {
	if (!browser) return;
	const root = document.documentElement;
	const sync = () => set(root.classList.contains('dark'));
	sync();
	const observer = new MutationObserver(sync);
	observer.observe(root, { attributes: true, attributeFilter: ['class'] });
	return () => observer.disconnect();
});
