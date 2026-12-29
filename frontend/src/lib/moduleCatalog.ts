import type { ModulePermissions } from './authService';
import type { IconName } from './icons/glyphs';

/** Modules a user can choose at registration or be invited to. */
export type SelectableModuleKey = keyof ModulePermissions;

export interface SelectableModule {
    key: SelectableModuleKey;
    name: string;
    /** Emoji, still used by admin and module selection */
    icon: string;
    /** Phosphor icon for new interfaces (sign-in, registration) */
    glyph: IconName;
    description: string;
    /** One line for the module selection */
    tagline: string;
}

// Record type: a new key in ModulePermissions causes a type error here until it is added.
// Insertion order is the display order.
const catalog: Record<SelectableModuleKey, Omit<SelectableModule, 'key'>> = {
    weather: { name: 'Wetter', icon: '🌤️', glyph: 'cloud-sun', description: 'Das beste Wettermodul der Welt. Detaillierte Vorhersagen mit stündlichen und täglichen Prognosen und aktuellen Wetterdaten für jeden Standort.', tagline: 'Vorhersage, Radar, Warnungen und Push für jeden Ort' },
    finance_plan: { name: 'Finanzplan', icon: '🧭', glyph: 'compass', description: 'Wohin entwickelt sich euer Geld? Einnahmen, Ausgaben, Rücklagen, Zieletappen und Rente in Szenarien Monat für Monat durchgerechnet. Ende-zu-Ende verschlüsselt mit einem eigenen Passwort, auf Wunsch gemeinsam mit Partner.', tagline: 'Kapital, Ziele und Rente über die Jahre, verschlüsselt' },
    crew: { name: 'Crew', icon: '💬', glyph: 'chats-circle', description: 'Chats, Videoanrufe und Dateien für deine Leute, dazu KI-Agenten.', tagline: 'Kanäle für dich und deine Leute' },
    shopping_list: { name: 'Einkaufsliste', icon: '🛒', glyph: 'shopping-cart-simple', description: 'Erstelle Einkaufslisten für dich alleine oder teile sie in Echtzeit mit anderen – praktisch für den Haushalt, die WG oder nur für dich persönlich.', tagline: 'Listen für dich oder in Echtzeit geteilt' },
    courses: { name: 'Cryptokurse', icon: '📈', glyph: 'currency-btc', description: 'Aktuelle Live-Kurse von Kryptowährungen wie Bitcoin, Ethereum und vielen weiteren auf einen Blick.', tagline: 'Live-Kurse von Bitcoin, Ethereum und mehr' },
    forex: { name: 'Währungsrechner', icon: '💱', glyph: 'arrows-left-right', description: 'Rechne Beträge zwischen verschiedenen Währungen um – mit aktuellen Wechselkursen und Favoritenliste.', tagline: 'Beträge zwischen Währungen umrechnen' },
    consumption_tracker: { name: 'Verbrauchstracker', icon: '⚡', glyph: 'gauge', description: 'Erfasse Zählerstände für Strom, Wasser, Gas und mehr. Mehrere Zähler zu einem Zuhause zusammenfassen, Statistiken und Verbrauchsvorhersagen inklusive.', tagline: 'Zählerstände, Verbrauch und Kosten im Blick' },
};

export const SELECTABLE_MODULES: SelectableModule[] = (Object.keys(catalog) as SelectableModuleKey[]).map(
    (key) => ({ key, ...catalog[key] })
);
