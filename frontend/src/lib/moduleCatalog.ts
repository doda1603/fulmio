import { t } from '@lingui/core/macro';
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
    weather: { name: t`Wetter`, icon: '🌤️', glyph: 'cloud-sun', description: t`Das beste Wettermodul der Welt. Detaillierte Vorhersagen mit stündlichen und täglichen Prognosen und aktuellen Wetterdaten für jeden Standort.`, tagline: t`Vorhersage, Radar, Warnungen und Push für jeden Ort` },
    finance_plan: { name: t`Finanzplan`, icon: '🧭', glyph: 'compass', description: t`Wohin entwickelt sich euer Geld? Einnahmen, Ausgaben, Rücklagen, Zieletappen und Rente in Szenarien Monat für Monat durchgerechnet. Ende-zu-Ende verschlüsselt, dein Fulmio-Passwort öffnet ihn. Auf Wunsch gemeinsam mit Partner.`, tagline: t`Kapital, Ziele und Rente über die Jahre, verschlüsselt` },
    crew: { name: 'Crew', icon: '💬', glyph: 'chats-circle', description: t`Chats, Videoanrufe und Dateien für deine Leute, dazu KI-Agenten.`, tagline: t`Kanäle für dich und deine Leute` },
    shopping_list: { name: t`Einkaufsliste`, icon: '🛒', glyph: 'shopping-cart-simple', description: t`Erstelle Einkaufslisten für dich alleine oder teile sie in Echtzeit mit anderen – praktisch für den Haushalt, die WG oder nur für dich persönlich.`, tagline: t`Listen für dich oder in Echtzeit geteilt` },
    courses: { name: t`Cryptokurse`, icon: '📈', glyph: 'currency-btc', description: t`Aktuelle Live-Kurse von Kryptowährungen wie Bitcoin, Ethereum und vielen weiteren auf einen Blick.`, tagline: t`Live-Kurse von Bitcoin, Ethereum und mehr` },
    forex: { name: t`Währungsrechner`, icon: '💱', glyph: 'arrows-left-right', description: t`Rechne Beträge zwischen verschiedenen Währungen um – mit aktuellen Wechselkursen und Favoritenliste.`, tagline: t`Beträge zwischen Währungen umrechnen` },
    consumption_tracker: { name: t`Verbrauchstracker`, icon: '⚡', glyph: 'gauge', description: t`Erfasse Zählerstände für Strom, Wasser, Gas und mehr. Mehrere Zähler zu einem Zuhause zusammenfassen, Statistiken und Verbrauchsvorhersagen inklusive.`, tagline: t`Zählerstände, Verbrauch und Kosten im Blick` },
};

export const SELECTABLE_MODULES: SelectableModule[] = (Object.keys(catalog) as SelectableModuleKey[]).map(
    (key) => ({ key, ...catalog[key] })
);
