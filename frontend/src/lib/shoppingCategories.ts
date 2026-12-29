import type { IconName } from './icons/glyphs';
import { editDistance, normalizeForSearch } from './shoppingInput';

/**
 * Supermarket aisles in typical walking order. Items are assigned automatically by keyword,
 * a category stored on the item (chosen by the user) always wins.
 */
export interface ShoppingCategory {
	id: string;
	label: string;
	icon: IconName;
	/** Parts of words. A leading "=" counts only as a word of its own. */
	keywords: string[];
}

export const SHOPPING_CATEGORIES: ShoppingCategory[] = [
	{
		id: 'obst',
		label: 'Obst & Gemüse',
		icon: 'carrot',
		keywords: [
			'eisberg', 'romana', 'knobi',
			'apfel', 'äpfel', 'banane', 'birne', 'orange', 'mandarine', 'clementine', 'zitrone', 'limette', 'traube',
			'erdbeer', 'himbeer', 'heidelbeer', 'blaubeer', 'brombeer', 'johannisbeer', 'stachelbeer', 'kirsche', 'pfirsich',
			'nektarine', 'aprikose', 'pflaume', 'zwetschge', 'mirabelle', 'mango', 'ananas', 'kiwi', 'melone', 'avocado',
			'granatapfel', 'feige', 'beeren', 'obst', 'papaya', 'litschi', 'physalis', 'maracuja', 'passionsfrucht',
			'grapefruit', 'pomelo', 'quitte', 'kaki', 'kokosnuss', 'tomate', 'gurke', 'paprika', 'zucchini', 'zuchini',
			'aubergine', 'karotte', 'möhre', 'kartoffel', 'drillinge', 'zwiebel', 'knoblauch', 'ingwer', 'salat', 'rucola',
			'rauke', 'spinat', 'brokkoli', 'broccoli', 'blumenkohl', 'kohl', 'kohlrabi', 'mangold', 'chicoree', 'radicchio',
			'wirsing', 'pak choi', 'pastinake', 'petersilienwurzel', 'lauch', 'porree', 'sellerie', 'pilz', 'champignon',
			'pfifferling', 'seitling', 'shiitake', 'kürbis', 'butternut', 'hokkaido', 'radieschen', 'rettich', 'rote bete',
			'spargel', 'fenchel', 'mais', 'petersilie', 'basilikum', 'schnittlauch', 'koriander', 'dill', 'minze', 'kräuter',
			'kresse', 'bärlauch', 'gemüse', 'süßkartoffel', 'suppengrün', 'sprossen', 'artischocke', 'chili', 'peperoni',
			'jalapeno', 'bohnen', 'erbsen', 'edamame', 'zuckerschote', 'frühlingszwiebel', 'schalotte', 'rhabarber', 'okra',
			'topinambur', 'salatherzen'
		]
	},
	{
		id: 'backwaren',
		label: 'Brot & Backwaren',
		icon: 'bread',
		keywords: [
			'brot', 'brötchen', 'semmel', 'baguette', 'toast', 'croissant', 'brezel', 'breze', 'laugen', 'ciabatta',
			'fladenbrot', 'wrap', 'tortilla', 'kuchen', 'zwieback', 'knäcke', 'pita', 'bagel', 'muffin', 'berliner',
			'pumpernickel', 'hefezopf', 'naan', 'stollen', 'donut', 'focaccia', 'schrippe', 'weckle', 'ciabattini',
			'blätterteig', 'pizzateig', 'kuchenboden', 'tortenboden', 'strudel', 'plunder'
		]
	},
	{
		id: 'kuehlregal',
		label: 'Milch, Käse & Eier',
		icon: 'cheese',
		keywords: [
			'käseaufschnitt',
			'milch', 'joghurt', 'jogurt', 'quark', 'käse', 'butter', 'sahne', 'schmand', 'creme fraiche', 'creme legere',
			'creme double', 'cremefine', 'frischkäse', 'mozzarella', 'mozarella', 'feta', 'parmesan', 'gouda', 'halloumi',
			'eier', '=ei', 'margarine', 'skyr', 'kefir', 'buttermilch', 'pudding', 'ayran', 'hefe', 'tofu', 'tempeh',
			'seitan', 'hummus', 'mascarpone', 'ricotta', 'schlagsahne', 'camembert', 'brie', 'emmentaler', 'edamer',
			'tilsiter', 'gorgonzola', 'gruyere', 'cheddar', 'pecorino', 'manchego', 'burrata', 'obatzda', 'tzatziki',
			'zaziki', 'guacamole', 'milchschnitte', 'actimel', 'activia', 'fruchtzwerge', 'philadelphia', 'almette',
			'exquisa', 'lassi', 'milchreis becher', 'grießpudding', 'kartoffelsalat', 'nudelsalat', 'eiersalat',
			'fleischsalat', 'krautsalat', 'heringssalat', 'geflügelsalat', 'maultaschen', 'schupfnudeln', 'frischteig',
			'hefeteig', 'haferdrink', 'mandeldrink', 'sojadrink', 'reisdrink', 'hafersahne', 'sojajoghurt'
		]
	},
	{
		id: 'fleisch',
		label: 'Fleisch, Wurst & Fisch',
		icon: 'cow',
		keywords: [
			'fleisch', 'hack', 'hähnchen', 'huhn', 'hühner', 'chicken', 'pute', 'ente', 'gans', 'rind', 'kalb', 'schwein',
			'lamm', 'steak', 'schnitzel', 'gulasch', 'roulade', 'geschnetzeltes', 'wurst', 'würste', 'würstchen', 'salami',
			'schinken', 'speck', 'bacon', 'sucuk', 'leberkäse', 'fleischkäse', 'kassler', 'lyoner', 'wiener', 'nürnberger',
			'krakauer', 'cabanossi', 'mett', 'lachs', 'fisch', 'garnele', 'shrimp', 'scampi', 'krabben', 'muscheln',
			'tintenfisch', 'kabeljau', 'seelachs', 'zander', 'matjes', 'hering', 'forelle', 'makrele', 'dorade', 'aufschnitt',
			'leberwurst', 'bratwurst', 'frikadelle', 'bulette', 'döner', 'kebab', 'gyros', 'cevapcici', 'cordon bleu',
			'filet', 'chorizo', 'mortadella', 'serrano', 'prosciutto', 'nuggets', 'hüftsteak', 'burger patties',
			'burgerpatties'
		]
	},
	{
		id: 'vorrat',
		label: 'Vorrat & Konserven',
		icon: 'jar',
		keywords: [
			'hefe trocken',
			'nudel', 'pasta', 'spaghetti', 'spagetti', 'penne', 'fusilli', 'farfalle', 'rigatoni', 'tagliatelle', 'makkaroni',
			'lasagne', 'reis', 'risotto', 'bulgur', 'couscous', 'quinoa', 'hirse', 'polenta', 'grieß', 'linsen',
			'kichererbsen', 'kidneybohnen', 'schwarze bohnen', 'weiße bohnen', 'baked beans', 'kidney', 'mehl', 'zucker', 'salz', 'pfeffer', 'gewürz', 'paprikapulver', 'pulver',
			'zimt', 'nelken', 'kardamom', 'kümmel', 'curry', 'kurkuma', 'muskat', 'oregano', 'thymian', 'majoran', 'rosmarin',
			'lorbeer', 'salbei', 'garam masala', 'italienische kräuter', 'kräuter der provence', 'edelsüß', 'rosenscharf',
			'öl', 'essig', 'balsamico', 'senf', 'ketchup', 'mayo', 'mayonnaise', 'majo', 'remoulade', 'soße', 'sauce',
			'dressing', 'pesto', 'brühe', 'fond', 'sriracha', 'tabasco', 'sambal', 'konserve', 'passata', 'tomatenmark',
			'gehackte tomaten', 'passierte tomaten', 'stückige tomaten', 'geschälte tomaten', 'getrocknete tomaten',
			'backpulver', 'natron', 'vanillezucker', 'vanilleextrakt', 'vanilleschote', 'vanillearoma', 'stärke', 'gelatine',
			'agar', 'trockenhefe', 'backkakao', 'backaroma', 'streusel', 'kuvertüre', 'schokotropfen', 'oblaten',
			'marzipanrohmasse', 'kokosraspel', 'kokosflocken', 'kokosmilch', 'kondensmilch', 'haferflocken', 'haferkleie',
			'flocken', 'müsli', 'granola', 'porridge', 'cornflakes', 'honig', 'marmelade', 'konfitüre', 'gelee', 'nutella',
			'nougatcreme', 'schokocreme', 'nusscreme', 'aufstrich', 'erdnussbutter', 'erdnussmus', 'sirup', 'dicksaft',
			'süßstoff', 'stevia', 'erythrit', 'xylit', 'sojasoße', 'brühwürfel', 'oliven', 'kapern', 'cornichon',
			'gewürzgurke', 'essiggurke', 'senfgurke', 'dillgurke', 'saure gurken', 'sauerkraut', 'rotkraut', 'mixed pickles',
			'silberzwiebel', 'röstzwiebel', 'gnocchi', 'suppe', 'ravioli', 'tortellini', 'tortelloni', 'knödel', 'spätzle',
			'klöße', 'semmelbrösel', 'paniermehl', 'croutons', 'püree', 'mus', 'apfelmus', 'thunfisch', 'sardine', 'sardelle',
			'anchovis', 'leinsamen', 'chiasamen', 'chia', 'sesam', 'tahini', 'tahin', 'sonnenblumenkerne', 'kürbiskerne',
			'pinienkerne', 'rosinen', 'cranberries', 'proteinpulver', 'currypaste', 'tomatenpaste', 'paste', 'miso', 'nori',
			'wasabi', 'reispapier', 'glasnudel', 'ramen', 'instant', 'miracoli', 'maggi', 'knorr', 'barilla', 'butterschmalz',
			'kokosfett', 'grünkern', 'buchweizen', 'dinkel', 'eintopf', 'fertiggericht'
		]
	},
	{
		id: 'snacks',
		label: 'Süßes & Snacks',
		icon: 'cookie',
		keywords: [
			'gummibär', 'konfekt',
			'schokolade', 'schoko', 'chips', 'nachos', 'keks', 'kekse', 'gummibärchen', 'haribo', 'bonbon', 'süßigkeit',
			'lakritz', 'marshmallow', 'nuss', 'nüsse', 'erdnüsse', 'cashew', 'mandel', 'pistazie', 'haselnuss', 'walnuss',
			'studentenfutter', 'dattel', 'trockenfrüchte', 'popcorn', 'cracker', 'salzstangen', 'salzbrezel', 'riegel',
			'waffel', 'praline', 'flips', 'kaugummi', 'lebkuchen', 'spekulatius', 'plätzchen', 'dominostein', 'marzipan',
			'nougat', 'traubenzucker', 'schokokuss', 'schokoküsse', 'toffee', 'karamell', 'pringles', 'oreo', 'snickers',
			'=mars', 'twix', 'bounty', 'kitkat', 'milka', 'lindt', 'toffifee', 'smarties', 'duplo', 'hanuta', 'knoppers',
			'kinder bueno', 'ritter sport', 'überraschungsei', 'schokoeier', 'ostereier', 'schokohase', 'weihnachtsmann',
			'=tuc', 'fruchtgummi', 'lutscher', 'eiswaffel'
		]
	},
	{
		id: 'fruehstueck',
		label: 'Kaffee & Tee',
		icon: 'coffee',
		keywords: [
			'kaffeepulver',
			'kaffee', 'espresso', 'kaffeebohnen', 'kaffeepad', 'kaffeefilter', 'kapsel', 'nespresso', 'senseo', 'tee',
			'teebeutel', 'kakao', 'kakaopulver', 'trinkschokolade', 'cappuccino', 'kaba', 'nesquik', 'rooibos', 'matcha',
			'earl grey', 'darjeeling', 'lavazza', 'dallmayr', 'jacobs'
		]
	},
	{
		id: 'tiefkuehl',
		label: 'Tiefkühl',
		icon: 'snowflake',
		keywords: [
			'tiefkühl', 'pizza', 'flammkuchen', 'pommes', 'fischstäbchen', 'schlemmerfilet', 'eiswürfel', 'crushed ice',
			'speiseeis', 'eiscreme', 'tiefgefroren', 'gefroren', 'kroketten', 'rösti', 'kartoffelecken', 'wedges',
			'rahmspinat', 'buttergemüse', 'pfannengemüse', 'eis', 'magnum', 'bami', 'nasi', 'frühlingsrolle', '=iglo',
			'=ben & jerry', 'germknödel', 'backfisch'
		]
	},
	{
		id: 'getraenke',
		label: 'Getränke',
		icon: 'beer-bottle',
		keywords: [
			'almdudler',
			'wasser', 'sprudel', 'saft', 'cola', 'fanta', 'sprite', 'pepsi', 'limo', 'limonade', 'spezi', 'mezzo mix',
			'eistee', 'bier', 'pils', 'weizenbier', 'hefeweizen', 'helles', '=weizen', 'kölsch', 'wein', 'sekt', 'prosecco',
			'champagner', 'cremant', 'rose', 'schorle', 'energy', 'red bull', 'monster', '=mate', 'club mate', 'smoothie',
			'shot', 'whisky', 'whiskey', 'wodka', 'vodka', '=gin', '=rum', 'tequila', 'likör', 'aperol', 'campari', 'hugo',
			'spritz', 'radler', 'apfelschorle', 'tonic', 'ginger ale', 'ginger beer', 'bitter lemon', 'sirup getränk',
			'holunderblütensirup', 'himbeersirup', 'getränkesirup', 'kombucha', 'kokoswasser', 'nektar', 'punsch',
			'kohlensäure', 'sodastream', 'isodrink', 'gatorade', 'powerade', 'schnaps', 'ouzo', 'wermut', 'volvic',
			'gerolsteiner'
		]
	},
	{
		id: 'drogerie',
		label: 'Drogerie & Hygiene',
		icon: 'hand-soap',
		keywords: [
			'=tempos', 'haargummi', 'babytücher',
			'shampoo', 'duschgel', 'seife', 'zahnpasta', 'zahncreme', 'zahnbürste', 'zahnseide', '=deo', 'deospray',
			'deoroller', 'deostick', 'creme', 'lotion', 'rasier', 'klopapier', 'toilettenpapier', 'taschentücher',
			'taschentuch', '=tempo', 'tampon', 'binden', 'slipeinlage', 'windel', 'pampers', 'watte', 'wattepad',
			'wattestäbchen', 'sonnencreme', 'sonnenmilch', 'sonnenschutz', 'pflaster', 'tablette', 'vitamin', 'magnesium',
			'zink', 'ibuprofen', 'paracetamol', 'aspirin', 'nasenspray', 'hustensaft', 'hustenbonbon', 'mundspülung',
			'mundwasser', 'haargel', 'haarspray', 'haarkur', 'haarfarbe', 'conditioner', 'spülung', 'make-up', 'mascara',
			'lippenstift', 'lippenpflege', 'labello', 'nagellack', 'abschmink', 'abschminktücher', 'flüssigkeit', 'mizellen', 'kosmetiktücher', 'feuchttücher',
			'feuchtes toilettenpapier', 'kondome', 'kontaktlinsen', 'babybrei', 'babynahrung', 'babygläschen', 'babypuder',
			'babyöl', 'körperöl', 'massageöl', 'badesalz', 'schaumbad', 'ohropax', 'ohrstöpsel', 'fieberthermometer',
			'desinfektion', 'nivea', 'elmex', 'colgate', 'parfum', 'parfüm', 'verband'
		]
	},
	{
		id: 'haushalt',
		label: 'Haushalt',
		icon: 'broom',
		keywords: [
			'essigessenz',
			'spülmittel', 'spüli', 'geschirrspül', 'spültabs', 'spülmaschinen', 'klarspüler', 'tabs', 'waschmittel',
			'waschpulver', 'waschkapsel', 'weichspüler', 'putzmittel', 'reiniger', 'scheuermilch', 'schwamm', 'schwämme',
			'küchenrolle', 'küchenpapier', 'küchentücher', 'küchentuch', 'müllbeutel', 'müllsack', 'müllsäcke', 'gelbe säcke',
			'gelber sack', 'alufolie', 'frischhaltefolie', 'folie', 'backpapier', 'butterbrotpapier', 'gefrierbeutel',
			'zipbeutel', 'staubsaugerbeutel', 'batterie', 'glühbirne', 'leuchtmittel', 'led-lampe', 'kerze', 'teelicht',
			'servietten', 'zewa', 'entkalker', 'wc-stein', 'wc stein', 'lappen', 'tücher', 'bodentuch', 'bodenwischtücher',
			'handschuhe', 'feuerzeug', 'streichhölzer', 'grillkohle', 'holzkohle', 'briketts', 'anzünder', 'futter',
			'leckerli', 'katzenstreu', 'tierfutter', 'blumenerde', 'dünger', 'zahnstocher', 'strohhalm', 'schaschlikspieße',
			'muffinförmchen', 'pappteller', 'pappbecher', 'fleckenentferner', 'fleckensalz', 'spülmaschinensalz',
			'spülmaschinentabletten', 'regeneriersalz', 'zitronensäure', 'rohrreiniger', 'lufterfrischer', 'duftkerze',
			'klebeband', 'tesafilm', 'tesa', 'sekundenkleber', 'brotdose', 'brotbox', 'frischhaltedose', 'geschenkpapier',
			'persil', 'ariel', 'lenor', '=fairy', '=pril', 'somat', 'calgon', 'domestos', 'sagrotan', 'swiffer', 'besen',
			'kehrblech', 'wäscheklammer', 'glasreiniger'
		]
	},
	{
		id: 'sonstiges',
		label: 'Sonstiges',
		icon: 'basket',
		keywords: []
	}
];

export const FALLBACK_CATEGORY_ID = 'sonstiges';

const byId = new Map(SHOPPING_CATEGORIES.map((c) => [c.id, c]));

export function getCategory(id: string | null | undefined): ShoppingCategory {
	return byId.get(id ?? '') ?? byId.get(FALLBACK_CATEGORY_ID)!;
}

// ---------- Guessing the aisle ----------

/** Lower case, "ä" and "ae" alike, no accents: "Crème fraîche" is "creme fraiche", "Kaese" is "Käse". */
function plain(text: string): string {
	return normalizeForSearch(text)
		.normalize('NFD')
		.replace(/\p{M}/gu, '');
}

interface Keyword {
	id: string;
	text: string;
	/** Several words, looked for in the whole name. */
	phrase: boolean;
	/** Only as a word of its own ("Rum", not "Zentrum"). */
	exact: boolean;
}

const KEYWORDS: Keyword[] = SHOPPING_CATEGORIES.flatMap(({ id, keywords }) =>
	keywords.map((keyword) => {
		const text = plain(keyword.replace(/^=/, ''));
		return { id, text, phrase: /[ -]/.test(text), exact: keyword.startsWith('=') };
	})
);

// Short keywords like "eis" or "öl" would match inside unrelated words (not "Steak" for "tee"),
// so they only count as a whole word or as the end of a compound word.
const SHORT_KEYWORD_MAX_LENGTH = 3;

/** End index of the last match of the keyword in a word, or -1. */
function matchEnd(word: string, { text, exact }: Keyword): number {
	if (exact) return word === text ? word.length : -1;
	if (text.length <= SHORT_KEYWORD_MAX_LENGTH) return word.endsWith(text) ? word.length : -1;
	const index = word.lastIndexOf(text);
	return index === -1 ? -1 : index + text.length;
}

/**
 * German compounds are decided by their last part ("Kartoffelchips" are snacks, "Erdbeerjoghurt"
 * is dairy), so the match ending last wins, and among those the longest ("Erdnussbutter" over "Butter").
 */
function guessWord(word: string): string | null {
	let best: { id: string; end: number; length: number } | null = null;
	for (const keyword of KEYWORDS) {
		if (keyword.phrase) continue;
		const end = matchEnd(word, keyword);
		if (end === -1) continue;
		const length = keyword.text.length;
		if (!best || end > best.end || (end === best.end && length > best.length)) best = { id: keyword.id, end, length };
	}
	return best?.id ?? null;
}

/** What things are made of or taste of. In "Pizza Salami" and "Eistee Pfirsich" the other word decides. */
const INGREDIENT_AISLES = new Set(['obst', 'fleisch']);
/** Say how something tastes or was treated ("Pudding Schoko", "Butter gesalzen"), unless they stand alone. */
const ASIDES = /^(un)?(gesalzen|gezuckert|gesuesst|gewuerzt|gepfeffert)\w*$|^(schoko|nuss|honig|karamell|kokos|vanille|natur)$/;

function guessWords(text: string): string | null {
	let phrase: Keyword | null = null;
	for (const keyword of KEYWORDS) {
		if (keyword.phrase && keyword.text.length > (phrase?.text.length ?? 0) && ` ${text}`.includes(` ${keyword.text}`)) phrase = keyword;
	}
	if (phrase) return phrase.id;
	const words = text.split(/[^\p{L}\p{N}&]+/u);
	const main = words.filter((word) => !ASIDES.test(word));
	const found = (main.some(guessWord) ? main : words).map(guessWord).filter((id): id is string => id !== null);
	return found.findLast((id) => !INGREDIENT_AISLES.has(id)) ?? found.at(-1) ?? null;
}

const FROZEN = /(^|[\s(-])(tk|tiefkuehl\w*|(tief)?gefroren\w*)($|[\s),-])/;
/** From a can or jar, dried or ground: no longer where the fresh ones are. */
const PRESERVED = /(^|\s)(dosen\w+|dosen?|glas|konserven?|eingelegte\w?|getrocknete?\w?|gemahlene?\w?|gehackte?\w?|passierte?\w?|in (eigenem saft|\w*oel|wasser))($|[\s),])/;
const FRESH_HERB = /(^|\s)frische?\w?\s.*(rosmarin|thymian|oregano|majoran|salbei|lorbeer)|(rosmarin|thymian|oregano|majoran|salbei|lorbeer)\w*\s.*frisch/;

function guessUncached(name: string): string {
	const text = plain(name);
	// An explicit frozen marker beats the product ("TK Spinat" is in the freezer, not with the vegetables)
	if (FROZEN.test(text)) return 'tiefkuehl';
	if (FRESH_HERB.test(text)) return 'obst';
	// "Joghurt mit Erdbeeren", "Wasser ohne Kohlensäure": what comes first is the product
	const head = text.split(/\s(?:mit|ohne|in|im|am|aus|fuer|von|zum|zur)\s/)[0];
	const id = guessWords(head) ?? guessWords(text) ?? guessTypo(text) ?? FALLBACK_CATEGORY_ID;
	if (PRESERVED.test(text) && (id === 'obst' || id === 'fleisch' || id === 'snacks' || id === FALLBACK_CATEGORY_ID)) return 'vorrat';
	return id;
}

/** "Brokoli", "Mozzarela": only when nothing else was found, and only for longer words. */
function guessTypo(text: string): string | null {
	for (const word of text.split(/[^\p{L}]+/u)) {
		if (word.length < 6) continue;
		const near = KEYWORDS.find(
			({ text: keyword, phrase, exact }) =>
				!phrase && !exact && keyword.length >= 6 && Math.abs(keyword.length - word.length) <= 1 && editDistance(word, keyword) === 1
		);
		if (near) return near.id;
	}
	return null;
}

// The statistics ask for every purchase ever made, again after each check-off
const MAX_REMEMBERED = 3_000;
const remembered = new Map<string, string>();

/** Guesses the aisle for an item name. */
export function guessCategory(name: string): string {
	let id = remembered.get(name);
	if (id === undefined) {
		id = guessUncached(name);
		if (remembered.size >= MAX_REMEMBERED) remembered.clear();
		remembered.set(name, id);
	}
	return id;
}

export function categoryIdFor(item: { name: string; category?: string | null }): string {
	return item.category && byId.has(item.category) ? item.category : guessCategory(item.name);
}
