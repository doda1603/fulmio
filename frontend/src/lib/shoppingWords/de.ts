import type { AisleWords } from './types';

/**
 * German. Parts of words, a leading "=" counts only as a word of its own. Careful with short ones:
 * "essig" is part of "flüssig".
 */
export const de: AisleWords = {
	keywords: {
		obst: [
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
		],
		backwaren: [
			'brot', 'brötchen', 'semmel', 'baguette', 'toast', 'croissant', 'brezel', 'breze', 'laugen', 'ciabatta',
			'fladenbrot', 'wrap', 'tortilla', 'kuchen', 'zwieback', 'knäcke', 'pita', 'bagel', 'muffin', 'berliner',
			'pumpernickel', 'hefezopf', 'naan', 'stollen', 'donut', 'focaccia', 'schrippe', 'weckle', 'ciabattini',
			'blätterteig', 'pizzateig', 'kuchenboden', 'tortenboden', 'strudel', 'plunder'
		],
		kuehlregal: [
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
		],
		fleisch: [
			'fleisch', 'hack', 'hähnchen', 'huhn', 'hühner', 'chicken', 'pute', 'ente', 'gans', 'rind', 'kalb', 'schwein',
			'lamm', 'steak', 'schnitzel', 'gulasch', 'roulade', 'geschnetzeltes', 'wurst', 'würste', 'würstchen', 'salami',
			'schinken', 'speck', 'bacon', 'sucuk', 'leberkäse', 'fleischkäse', 'kassler', 'lyoner', 'wiener', 'nürnberger',
			'krakauer', 'cabanossi', 'mett', 'lachs', 'fisch', 'garnele', 'shrimp', 'scampi', 'krabben', 'muscheln',
			'tintenfisch', 'kabeljau', 'seelachs', 'zander', 'matjes', 'hering', 'forelle', 'makrele', 'dorade', 'aufschnitt',
			'leberwurst', 'bratwurst', 'frikadelle', 'bulette', 'döner', 'kebab', 'gyros', 'cevapcici', 'cordon bleu',
			'filet', 'chorizo', 'mortadella', 'serrano', 'prosciutto', 'nuggets', 'hüftsteak', 'burger patties',
			'burgerpatties'
		],
		vorrat: [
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
		],
		snacks: [
			'gummibär', 'konfekt',
			'schokolade', 'schoko', 'chips', 'nachos', 'keks', 'kekse', 'gummibärchen', 'haribo', 'bonbon', 'süßigkeit',
			'lakritz', 'marshmallow', 'nuss', 'nüsse', 'erdnüsse', 'cashew', 'mandel', 'pistazie', 'haselnuss', 'walnuss',
			'studentenfutter', 'dattel', 'trockenfrüchte', 'popcorn', 'cracker', 'salzstangen', 'salzbrezel', 'riegel',
			'waffel', 'praline', 'flips', 'kaugummi', 'lebkuchen', 'spekulatius', 'plätzchen', 'dominostein', 'marzipan',
			'nougat', 'traubenzucker', 'schokokuss', 'schokoküsse', 'toffee', 'karamell', 'pringles', 'oreo', 'snickers',
			'=mars', 'twix', 'bounty', 'kitkat', 'milka', 'lindt', 'toffifee', 'smarties', 'duplo', 'hanuta', 'knoppers',
			'kinder bueno', 'ritter sport', 'überraschungsei', 'schokoeier', 'ostereier', 'schokohase', 'weihnachtsmann',
			'=tuc', 'fruchtgummi', 'lutscher', 'eiswaffel'
		],
		fruehstueck: [
			'kaffeepulver',
			'kaffee', 'espresso', 'kaffeebohnen', 'kaffeepad', 'kaffeefilter', 'kapsel', 'nespresso', 'senseo', 'tee',
			'teebeutel', 'kakao', 'kakaopulver', 'trinkschokolade', 'cappuccino', 'kaba', 'nesquik', 'rooibos', 'matcha',
			'earl grey', 'darjeeling', 'lavazza', 'dallmayr', 'jacobs'
		],
		tiefkuehl: [
			'tiefkühl', 'pizza', 'flammkuchen', 'pommes', 'fischstäbchen', 'schlemmerfilet', 'eiswürfel', 'crushed ice',
			'speiseeis', 'eiscreme', 'tiefgefroren', 'gefroren', 'kroketten', 'rösti', 'kartoffelecken', 'wedges',
			'rahmspinat', 'buttergemüse', 'pfannengemüse', 'eis', 'magnum', 'bami', 'nasi', 'frühlingsrolle', '=iglo',
			'=ben & jerry', 'germknödel', 'backfisch'
		],
		getraenke: [
			'almdudler',
			'wasser', 'sprudel', 'saft', 'cola', 'fanta', 'sprite', 'pepsi', 'limo', 'limonade', 'spezi', 'mezzo mix',
			'eistee', 'bier', 'pils', 'weizenbier', 'hefeweizen', 'helles', '=weizen', 'kölsch', 'wein', 'sekt', 'prosecco',
			'champagner', 'cremant', 'rose', 'schorle', 'energy', 'red bull', 'monster', '=mate', 'club mate', 'smoothie',
			'shot', 'whisky', 'whiskey', 'wodka', 'vodka', '=gin', '=rum', 'tequila', 'likör', 'aperol', 'campari', 'hugo',
			'spritz', 'radler', 'apfelschorle', 'tonic', 'ginger ale', 'ginger beer', 'bitter lemon', 'sirup getränk',
			'holunderblütensirup', 'himbeersirup', 'getränkesirup', 'kombucha', 'kokoswasser', 'nektar', 'punsch',
			'kohlensäure', 'sodastream', 'isodrink', 'gatorade', 'powerade', 'schnaps', 'ouzo', 'wermut', 'volvic',
			'gerolsteiner'
		],
		drogerie: [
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
		],
		haushalt: [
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
	compounds: true,
	frozen: /(^|[\s(-])(tk|tiefkuehl\w*|(tief)?gefroren\w*)($|[\s),-])/,
	preserved: /(^|\s)(dosen\w+|dosen?|glas|konserven?|eingelegte\w?|getrocknete?\w?|gemahlene?\w?|gehackte?\w?|passierte?\w?|in (eigenem saft|\w*oel|wasser))($|[\s),])/,
	freshHerb: /(^|\s)frische?\w?\s.*(rosmarin|thymian|oregano|majoran|salbei|lorbeer)|(rosmarin|thymian|oregano|majoran|salbei|lorbeer)\w*\s.*frisch/,
	linkWords: /\s(?:mit|ohne|in|im|am|aus|fuer|von|zum|zur)\s/,
	asides: /^(un)?(gesalzen|gezuckert|gesuesst|gewuerzt|gepfeffert)\w*$|^(schoko|nuss|honig|karamell|kokos|vanille|natur)$/
};
