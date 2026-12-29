/** How a language writes amounts, for parseItemInput. All parts of regular expressions count without regard to case. */
export interface AmountWords {
	/** Without the metric ones, those are the same everywhere */
	units: string[];
	numbers: Record<string, string>;
	about: string;
	/** Between the two ends of a range: "2 bis 3" */
	to: string;
	/** May stand between the unit and the name: "2 tins of tomatoes" */
	of?: string;
	/** Before a size: "3 Dosen à 400g" */
	each: string;
	/** What an approximate amount is stored as */
	aboutLabel: string;
	/** What several of a size are stored as if they have a unit: "3 Dosen à 400g" */
	eachLabel: string;
	/** Several in one: with groups `multi` for how many and `pack` for what they come in, `count` is put before it */
	multipack: string;
	multipackLabel: (size: string, pack: string | undefined) => string;
	/** "ein paar Äpfel", with the groups `amount` and `name` */
	vague: RegExp;
	/** A number after these belongs to the name: "Windeln Größe 4" */
	namedNumber: RegExp;
	/** "eine halbe Gurke" is half a cucumber, not one half cucumber. Takes and returns the whole text. */
	half: (text: string) => string;
}

export const METRIC = ['kg', 'g', 'gr', 'l', 'ltr', 'liter', 'litre', 'liters', 'litres', 'ml', 'cl'];

export const de: AmountWords = {
	units: [
		'x', '×', 'stk', 'stk.', 'stück', 'stücke', 'st', 'st.', 'kg', 'g', 'gr', 'l', 'ltr', 'liter', 'ml', 'cl', 'cm',
		'pfund', 'pfd', 'pck', 'pck.', 'pkg', 'pack', 'packs', 'packung', 'packungen', 'päckchen', 'paket', 'pakete',
		'dose', 'dosen', 'flasche', 'flaschen', 'fl', 'fl.', 'bund', 'beutel', 'becher', 'glas', 'gläser', 'gläschen',
		'kiste', 'kisten', 'kasten', 'kästen', 'karton', 'kartons', 'sack', 'säcke', 'tüte', 'tüten', 'netz', 'netze',
		'schale', 'schalen', 'schachtel', 'schachteln', 'tafel', 'tafeln', 'rolle', 'rollen', 'scheibe', 'scheiben',
		'kopf', 'köpfe', 'stange', 'stangen', 'zehe', 'zehen', 'knolle', 'knollen', 'laib', 'tube', 'tuben', 'topf',
		'töpfe', 'eimer', 'würfel', 'zweig', 'zweige', 'dutzend', 'paar', 'el', 'tl', 'prise', 'prisen'
	],
	numbers: {
		ein: '1', eine: '1', einen: '1', zwei: '2', drei: '3', vier: '4', fünf: '5', sechs: '6',
		sieben: '7', acht: '8', neun: '9', zehn: '10', elf: '11', zwölf: '12',
		halbe: '½', halber: '½', halbes: '½', halben: '½', anderthalb: '1½', eineinhalb: '1½', zweieinhalb: '2½'
	},
	about: 'ca\\.?|circa|etwa|ungefähr|rund',
	to: 'bis|oder',
	each: 'à',
	aboutLabel: 'ca. ',
	eachLabel: ' à ',
	multipack: '(?<multi>\\d{1,2}|100)er(?:[\\s-]*(?<pack>pack|packung|karton|kiste|kasten|träger|set))?',
	multipackLabel: (size, pack) => `${size}er${pack ? ` ${pack}` : ''}`,
	// "ein paar Äpfel", but "ein Paar Wiener" is a pair
	vague: /^(?<amount>[Ee]in paar|[Ee]inige|[Mm]ehrere|[Ee]twas|[Ee]in bisschen|[Ee]in wenig)\s+(?<name>.+)$/u,
	// "Windeln Größe 4", "Mehl Type 405", "Tabs 3 in 1"
	namedNumber: /(?:^|\s)(?:größe|gr\.?|type?|nr\.?|stufe|lsf|vitamin(?:\s\p{L})?|omega|in)$/iu,
	half: (text) => text.replace(/^eine?n?\s+(?=halbe)/i, '')
};

export const en: AmountWords = {
	units: [
		'x', '×', 'pc', 'pcs', 'pcs.', 'piece', 'pieces', 'kg', 'g', 'gr', 'l', 'ltr', 'liter', 'litre', 'liters', 'litres', 'ml', 'cl', 'cm',
		'lb', 'lbs', 'pound', 'pounds', 'oz', 'ounce', 'ounces', 'pint', 'pints', 'gallon', 'gallons', 'cup', 'cups', 'pack', 'packs', 'packet', 'packets',
		'package', 'packages', 'tin', 'tins', 'can', 'cans', 'bottle', 'bottles', 'jar', 'jars', 'bag', 'bags', 'box', 'boxes', 'carton', 'cartons', 'case', 'cases',
		'crate', 'crates', 'tub', 'tubs', 'pot', 'pots', 'tray', 'trays', 'punnet', 'punnets', 'net', 'nets', 'bunch', 'bunches', 'bar', 'bars', 'roll', 'rolls',
		'slice', 'slices', 'head', 'heads', 'stick', 'sticks', 'clove', 'cloves', 'bulb', 'bulbs', 'loaf', 'loaves', 'tube', 'tubes', 'bucket', 'buckets',
		'cube', 'cubes', 'sprig', 'sprigs', 'dozen', 'pair', 'pairs', 'tbsp', 'tsp', 'pinch', 'pinches', 'handful', 'handfuls'
	],
	numbers: {
		a: '1', an: '1', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
		eleven: '11', twelve: '12'
	},
	about: 'approx\\.?|approximately|about|around|roughly|ca\\.?',
	to: 'to|or',
	of: 'of',
	each: 'à|of|at',
	aboutLabel: 'approx. ',
	eachLabel: ' x ',
	multipack: '(?:(?<multi>\\d{1,2}|100)[\\s-]?pack|(?:pack|box|case|crate) of (?<multi2>\\d{1,2}|100))(?:\\s+of)?',
	multipackLabel: (size) => `${size}-pack`,
	vague: /^(?<amount>[Aa] few|[Ss]ome|[Ss]everal|[Aa] couple|[Aa] bit|[Aa] little|[Aa] handful)(?:\s+of)?\s+(?<name>.+)$/u,
	// "Nappies size 4", "Sun cream factor 50", "Tablets 3 in 1"
	namedNumber: /(?:^|\s)(?:size|type|no\.?|number|level|stage|factor|spf|vitamin(?:\s\p{L})?|omega|in)$/iu,
	// "half a cucumber", "one and a half cucumbers"
	half: (text) => text.replace(/^(?:(a|an|one|two|three)\s+and\s+)?(?:a\s+)?half(?:\s+of)?(?:\s+an?)?\s+/i, (_, whole?: string) => `${whole ? en.numbers[whole.toLowerCase()] : ''}½ `)
};
