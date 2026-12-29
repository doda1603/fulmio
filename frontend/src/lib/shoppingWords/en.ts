import type { AisleWords } from './types';

/**
 * English, British and American names, in the singular. A keyword counts as a word or as the end of one
 * ("strawberry" is a berry), what must not do that has a "=". What changes the product stands as a
 * phrase: "peanut butter" is no butter, and "peppers" are vegetables while "pepper" is a spice.
 */
export const en: AisleWords = {
	keywords: {
		obst: [
			'apple', 'banana', 'pear', '=orange', 'mandarin', 'tangerine', 'clementine', 'satsuma', 'lemon', 'lime', 'grape',
			'berry', 'cherry', 'peach', 'nectarine', 'apricot', 'plum', 'mango', 'kiwi', 'melon', 'avocado', 'pomegranate', '=fig',
			'papaya', 'lychee', 'quince', 'fruit', 'tomato', 'cucumber', 'peppers', 'bell pepper', 'red pepper', 'green pepper',
			'yellow pepper', 'sweet pepper', 'courgette', 'zucchini', 'aubergine', 'eggplant', 'carrot', 'potato', 'sweet potato',
			'onion', 'shallot', 'garlic', 'ginger', 'salad', 'lettuce', '=rocket', 'arugula', 'spinach', 'broccoli', 'cauliflower',
			'cabbage', 'kale', 'kohlrabi', 'chard', 'chicory', 'pak choi', 'bok choy', 'parsnip', 'leek', 'celery', 'celeriac',
			'mushroom', 'pumpkin', 'squash', 'radish', 'beetroot', '=beet', 'asparagus', 'fennel', 'corn on the cob', 'sweetcorn',
			'sweet corn', '=corn', 'parsley', 'basil', '=chive', 'coriander', 'cilantro', '=dill', '=mint', '=herb', 'cress',
			'vegetable', '=veg', 'veggie', 'sprout', 'artichoke', 'chilli', '=chili', 'jalapeno', 'green bean', 'runner bean',
			'broad bean', 'french bean', '=pea', 'edamame', 'mangetout', 'sugar snap', 'scallion', 'rhubarb', 'okra', '=swede',
			'turnip', 'rutabaga', '=yam', 'plantain', 'coconut', 'lemongrass'
		],
		backwaren: [
			'bread', '=loaf', '=roll', 'bread roll', '=bun', 'baguette', 'toast', 'croissant', 'bagel', 'pretzel', 'ciabatta',
			'focaccia', 'pita', 'pitta', '=naan', '=wrap', 'tortilla', 'sourdough', 'muffin', 'crumpet', 'scone', 'cake', '=pie',
			'pastry', 'brownie', 'doughnut', 'donut', 'flapjack', 'sausage roll', 'cinnamon roll', 'pumpernickel', 'pizza dough',
			'pizza base', 'strudel', 'panettone', '=sandwich'
		],
		kuehlregal: [
			'milk', 'yoghurt', 'yogurt', 'cheese', 'butter', '=cream', 'sour cream', 'creme fraiche', 'creme legere', 'mozzarella',
			'feta', 'parmesan', 'gouda', 'cheddar', 'halloumi', '=brie', 'camembert', 'emmental', '=edam', 'gorgonzola', 'stilton',
			'gruyere', 'pecorino', 'manchego', 'burrata', 'ricotta', 'mascarpone', 'paneer', '=egg', 'margarine', 'skyr', 'kefir',
			'=quark', 'pudding', 'custard', 'yeast', 'tofu', 'tempeh', 'seitan', 'hummus', 'houmous', 'tzatziki', 'guacamole',
			'coleslaw', 'potato salad', 'pasta salad', 'egg salad', 'fresh pasta', 'half and half', 'philadelphia'
		],
		fleisch: [
			'meat', 'mince', 'minced beef', 'ground beef', 'ground turkey', 'beef', 'pork', 'lamb', 'veal', 'chicken', 'turkey',
			'=duck', 'goose', 'steak', 'schnitzel', 'goulash', 'sausage', 'salami', '=ham', 'bacon', 'gammon', 'chorizo',
			'prosciutto', 'pepperoni', 'mortadella', 'pastrami', 'cold cut', '=rib', '=chop', 'fillet', 'filet', 'burger', 'hot dog',
			'meatball', 'kebab', 'gyros', '=fish', 'salmon', '=cod', 'haddock', 'trout', 'mackerel', 'herring', 'sea bass',
			'halibut', 'prawn', 'shrimp', '=crab', 'lobster', 'mussel', 'squid', 'nugget', '=liver', '=pate'
		],
		vorrat: [
			'pasta', 'noodle', 'spaghetti', 'penne', 'fusilli', 'macaroni', 'tagliatelle', 'lasagne', 'lasagna', 'ravioli',
			'tortellini', 'gnocchi', '=rice', 'risotto', 'bulgur', 'couscous', 'quinoa', 'millet', 'polenta', 'semolina', 'lentil',
			'chickpea', 'kidney bean', 'baked bean', 'black bean', 'white bean', 'butter bean', '=bean', 'flour', 'sugar', '=salt',
			'pepper', 'peppercorn', 'spice', 'seasoning', 'mixed herb', 'cinnamon', '=clove', 'cardamom', 'cumin', 'curry',
			'turmeric', 'nutmeg', 'oregano', 'thyme', 'rosemary', '=sage', 'bay leaf', 'paprika', '=oil', 'vinegar', 'balsamic',
			'mustard', 'horseradish', 'ketchup', '=mayo', 'mayonnaise', 'relish', 'chutney', 'sauce', 'dressing', 'pesto', 'gravy',
			'=stock', 'stock cube', 'broth', 'bouillon', 'sriracha', 'tabasco', 'passata', 'tomato puree', 'tomato paste',
			'baking powder', 'baking soda', 'bicarbonate', 'vanilla extract', 'cornflour', 'cornstarch', 'corn starch', 'gelatine',
			'gelatin', 'dried yeast', 'dry yeast', 'sprinkle', 'cocoa powder', 'chocolate chip', 'coconut milk', 'condensed milk',
			'evaporated milk', '=oat', 'oatmeal', 'porridge', 'muesli', 'granola', 'cereal', 'cornflake', 'corn flake', 'honey',
			'=jam', '=jelly', 'marmalade', 'nutella', 'marmite', 'yeast extract', 'spread', 'peanut butter', 'almond butter', 'nut butter', 'syrup', 'sweetener',
			'stevia', 'olive', 'olive oil', 'caper', 'pickle', 'gherkin', 'sauerkraut', 'soup', 'crouton', 'breadcrumb',
			'applesauce', 'tuna', 'sardine', 'anchovy', 'linseed', 'flaxseed', 'chia seed', 'sesame', 'tahini', 'sunflower seed',
			'pumpkin seed', 'pine nut', 'raisin', 'sultana', 'dried cranberry', 'protein powder', 'curry paste', '=miso', '=nori',
			'wasabi', 'rice paper', 'ramen', 'instant', 'stuffing', 'barley', 'buckwheat'
		],
		snacks: [
			'chocolate', 'milk chocolate', 'dark chocolate', 'white chocolate', 'crisp', '=chip', 'nacho', 'biscuit', 'cookie',
			'cracker', 'candy', '=sweet', 'gummy', 'liquorice', 'licorice', 'marshmallow', '=nut', 'peanut', 'cashew', 'almond',
			'pistachio', 'hazelnut', 'walnut', 'pecan', 'trail mix', '=date', 'popcorn', 'rice cake', 'cereal bar', 'granola bar',
			'protein bar', 'chocolate bar', 'waffle', 'praline', 'truffle', '=gum', 'gingerbread', 'marzipan', 'nougat', 'toffee',
			'caramel', 'fudge', 'lollipop', 'lolly', 'shortbread', 'easter egg', 'pringles', 'oreo', 'snickers', '=mars', 'twix',
			'bounty', 'kitkat', 'haribo', 'lindt', 'digestive'
		],
		fruehstueck: [
			'coffee', 'espresso', 'coffee bean', 'coffee filter', 'coffee pod', 'nespresso', '=tea', 'tea bag', 'teabag', 'cocoa',
			'hot chocolate', 'drinking chocolate', 'cappuccino', 'rooibos', 'matcha', 'earl grey', 'chamomile', 'camomile'
		],
		tiefkuehl: [
			'pizza', '=fries', 'oven chip', 'fish finger', 'fish stick', 'ice cube', 'crushed ice', 'ice cream', 'icecream', '=ice',
			'sorbet', 'gelato', 'ice lolly', 'popsicle', 'croquette', 'hash brown', 'wedge', 'spring roll', 'garlic bread', 'magnum'
		],
		getraenke: [
			'water', 'juice', 'cola', 'coke', 'fanta', 'sprite', 'pepsi', 'lemonade', 'soda', 'orange squash', 'lemon squash',
			'cordial', 'iced tea', 'ice tea', 'beer', 'lager', '=ale', 'stout', 'cider', '=wine', 'prosecco', 'champagne', '=cava',
			'energy drink', 'red bull', 'smoothie', 'whisky', 'whiskey', 'vodka', '=gin', '=rum', 'tequila', 'liqueur', 'brandy',
			'aperol', 'campari', 'tonic', 'ginger ale', 'ginger beer', 'bitter lemon', 'kombucha', 'coconut water', '=drink',
			'milkshake'
		],
		drogerie: [
			'shampoo', 'conditioner', 'shower gel', 'body wash', 'face wash', 'hand wash', 'soap', 'toothpaste', 'toothbrush',
			'floss', 'mouthwash', 'deodorant', '=deo', 'hand cream', 'face cream', 'sun cream', 'suncream', 'sunscreen',
			'shaving cream', 'shaving foam', 'lotion', 'moisturiser', 'moisturizer', 'razor', 'toilet paper', 'toilet roll',
			'loo roll', 'loo paper', 'tissue', 'tampon', 'sanitary towel', 'sanitary pad', 'panty liner', 'nappy', 'diaper',
			'baby wipe', 'wet wipe', 'baby food', 'baby formula', 'baby oil', 'cotton wool', 'cotton pad', 'cotton bud',
			'cotton swab', 'plaster', 'band aid', 'bandage', 'vitamin', 'magnesium', 'ibuprofen', 'paracetamol', 'aspirin',
			'painkiller', 'nasal spray', 'cough syrup', 'cough drop', 'cough sweet', 'hair gel', 'hairspray', 'hair spray',
			'hair dye', 'make up', 'makeup', 'mascara', 'lipstick', 'lip balm', 'nail polish', 'nail varnish', 'condom',
			'contact lens', 'lens solution', 'earplug', 'perfume', 'hand sanitiser', 'hand sanitizer', 'bubble bath', 'bath salt',
			'nivea', 'colgate'
		],
		haushalt: [
			'washing up liquid', 'dish soap', 'dishwasher tablet', 'dishwasher tab', 'dishwasher salt', 'rinse aid',
			'washing powder', 'washing liquid', 'detergent', 'softener', 'cleaner', 'bleach', 'sponge', 'scourer', 'kitchen roll',
			'kitchen towel', 'kitchen paper', 'paper towel', '=wipe', 'bin bag', 'bin liner', 'trash bag', 'garbage bag', 'foil',
			'cling film', 'plastic wrap', 'baking paper', 'parchment paper', 'greaseproof paper', 'freezer bag', 'sandwich bag',
			'vacuum bag', 'battery', 'light bulb', 'lightbulb', 'candle', 'tea light', 'tealight', 'napkin', 'serviette', 'descaler',
			'cloth', 'tea towel', 'duster', '=glove', '=lighter', '=match', 'charcoal', 'firelighter', 'dog food', 'cat food',
			'pet food', 'cat litter', 'dog treat', 'cat treat', 'dog biscuit', 'bird seed', 'potting soil', 'compost', 'fertiliser',
			'fertilizer', 'toothpick', 'cocktail stick', '=straw', 'skewer', 'paper plate', 'paper cup', 'stain remover',
			'air freshener', 'sticky tape', 'sellotape', 'duct tape', 'superglue', '=glue', 'lunch box', 'wrapping paper', 'broom',
			'dustpan', 'clothes peg', 'clothespin'
		]
	},
	compounds: false,
	forms(word) {
		if (word.length < 4 || !word.endsWith('s') || word.endsWith('ss')) return [];
		return [word.replace(/s$/, ''), word.replace(/es$/, ''), word.replace(/ies$/, 'y'), word.replace(/ves$/, 'f')];
	},
	frozen: /(^|[\s(-])(frozen|freezer)($|[\s),-])/,
	preserved: /(^|\s)(tins?|tinned|cans?|canned|jars?|dried|ground|chopped|crushed|pickled|in (brine|water|oil|juice|\w+ oil))($|[\s),])/,
	freshHerb: /(^|\s)fresh\s.*(rosemary|thyme|oregano|sage|bay lea)|(rosemary|thyme|oregano|sage)\s.*fresh/,
	linkWords: /\s(?:with|without|in|for|from)\s/,
	asides: /^(un)?(salted|sweetened|flavoured|flavored)$|^(chocolate|nut|honey|caramel|coconut|vanilla|plain|natural)$/
};
