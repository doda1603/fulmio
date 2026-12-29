/** Aisles by their id. What fits nowhere is "sonstiges" and has no words. */
export type AisleId = 'obst' | 'backwaren' | 'kuehlregal' | 'fleisch' | 'vorrat' | 'snacks' | 'fruehstueck' | 'tiefkuehl' | 'getraenke' | 'drogerie' | 'haushalt';

/** How a language names what is in the store. All of it is compared in lower case and without accents, "ä" is "ae". */
export interface AisleWords {
	/** Several words are looked for in the whole name and go first. A leading "=" counts only as a word of its own. */
	keywords: Record<AisleId, string[]>;
	/** Words grow together ("Kartoffelchips"): a keyword counts anywhere in a word, the last one wins. Otherwise only at its end. */
	compounds: boolean;
	/** Other forms of a word to look for if the one that was typed is not in the list: "berries" may be "berry" */
	forms?: (word: string) => string[];
	frozen: RegExp;
	/** From a can or jar, dried or ground: no longer where the fresh ones are */
	preserved: RegExp;
	freshHerb: RegExp;
	/** What comes before them is the product: "Joghurt mit Erdbeeren" */
	linkWords: RegExp;
	/** Say how something tastes or was treated ("Pudding Schoko", "Butter gesalzen"), unless they stand alone */
	asides: RegExp;
}
