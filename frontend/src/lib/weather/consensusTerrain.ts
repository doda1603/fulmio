import type { ConsensusTerrainType } from '../weatherService';

// Consensus weights by terrain type: which models count most where.
// The backend recalculates this for the widget (services/widget_consensus.go),
// TestConsensusTablesMatchFrontend reports when something changes here alone.

// Model weights for consensus calculation by terrain type
// Default weights: Auto 50%, ECMWF 35%, GFS 15%
const MODEL_WEIGHTS: Record<string, number> = {
  best_match: 0.50,
  ecmwf_ifs: 0.35,
  gfs_seamless: 0.15,
};

// Complex terrain weights: Auto 80%, ECMWF 20%, GFS 0%
// High-resolution Auto model excels in mountainous regions
const COMPLEX_TERRAIN_WEIGHTS: Record<string, number> = {
  best_match: 0.80,
  ecmwf_ifs: 0.20,
  gfs_seamless: 0.00,
};

// Coastal terrain weights: Auto 60%, ECMWF 30%, GFS 10%
// Sea-land interactions benefit from higher-resolution models
const COASTAL_WEIGHTS: Record<string, number> = {
  best_match: 0.60,
  ecmwf_ifs: 0.30,
  gfs_seamless: 0.10,
};

// Tropical terrain weights: Auto 40%, ECMWF 25%, GFS 35%
// GFS performs well in tropical convection and hurricane tracking
const TROPICAL_WEIGHTS: Record<string, number> = {
  best_match: 0.40,
  ecmwf_ifs: 0.25,
  gfs_seamless: 0.35,
};

// Ensemble vs Control (Hauptlauf) weighting per terrain type and day range
// Complex terrain: Hauptlauf dominant (high-resolution needed for mountains)
// Days 0-2: 80% Control, 20% Ensemble
// Days 3+:  60% Control, 40% Ensemble
export const COMPLEX_TERRAIN_RUN_WEIGHTS = {
  shortRange: { controlWeight: 0.80, ensembleWeight: 0.20, maxDay: 2 },
  longRange:  { controlWeight: 0.60, ensembleWeight: 0.40 },
};

// Coastal terrain: Hauptlauf slightly preferred for local sea-land effects
// Days 0-2: 65% Control, 35% Ensemble (local coastal effects need resolution)
// Days 3+:  50% Control, 50% Ensemble (maritime buffer vs front uncertainty)
export const COASTAL_RUN_WEIGHTS = {
  shortRange: { controlWeight: 0.65, ensembleWeight: 0.35, maxDay: 2 },
  longRange:  { controlWeight: 0.50, ensembleWeight: 0.50 },
};

// Tropical terrain: Ensemble becomes more important over time (convection chaos)
// Days 0-2: 50% Control, 50% Ensemble (both equally uncertain for convection)
// Days 3+:  40% Control, 60% Ensemble (ensemble more robust for tropical long-range)
export const TROPICAL_RUN_WEIGHTS = {
  shortRange: { controlWeight: 0.50, ensembleWeight: 0.50, maxDay: 2 },
  longRange:  { controlWeight: 0.40, ensembleWeight: 0.60 },
};

// Mountains: tight boxes around valleys and fjords that lie below 800 m and are still in the middle
// of the mountains (Innsbruck, Bozen, Bergen). Everything above 800 m counts anyway via the elevation of
// the place, so the Rocky Mountains, Andes, Himalayan highlands or Atlas need no box.
// Previously a few large rectangles covered whole countries: "Great Dividing Range" the east coast
// of Australia including Sydney, "Apennines" almost all of Italy, "Carpathians" the Hungarian
// Plain. The diagonals of the mountain ranges are rebuilt as a staircase of several boxes.
// consensusTerrain.test.ts checks this against mountain places and cities in the lowlands.
const COMPLEX_TERRAIN_REGIONS = [
  // === EUROPE ===
  { name: 'Alps Dauphine', minLat: 44.0, maxLat: 45.6, minLon: 5.6, maxLon: 7.25 },
  { name: 'Alps Savoy Valais Aosta', minLat: 45.6, maxLat: 46.5, minLon: 6.3, maxLon: 8.6 },
  { name: 'Alps Central Switzerland Ticino', minLat: 45.9, maxLat: 47.1, minLon: 7.6, maxLon: 9.3 },
  { name: 'Alps Graubunden Vorarlberg', minLat: 45.9, maxLat: 47.35, minLon: 9.3, maxLon: 10.2 },
  { name: 'Alps Tyrol Trentino Dolomites', minLat: 45.9, maxLat: 47.6, minLon: 10.2, maxLon: 12.4 },
  { name: 'Alps Tauern Carinthia Julian', minLat: 46.25, maxLat: 47.6, minLon: 12.4, maxLon: 14.6 },
  { name: 'Alps Berchtesgaden', minLat: 47.5, maxLat: 47.75, minLon: 12.6, maxLon: 13.2 },
  { name: 'Alps Styria Salzkammergut', minLat: 47.2, maxLat: 47.85, minLon: 13.2, maxLon: 15.9 },
  { name: 'Pyrenees', minLat: 42.3, maxLat: 43.05, minLon: -1.6, maxLon: 2.5 },
  { name: 'Western Carpathians', minLat: 48.6, maxLat: 49.6, minLon: 18.3, maxLon: 20.9 },
  { name: 'Eastern Carpathians North', minLat: 47.2, maxLat: 48.6, minLon: 24.0, maxLon: 25.8 },
  { name: 'Eastern Carpathians South', minLat: 46.0, maxLat: 47.2, minLon: 25.0, maxLon: 26.2 },
  { name: 'Southern Carpathians', minLat: 45.2, maxLat: 45.72, minLon: 22.5, maxLon: 26.2 },
  { name: 'Scottish Highlands South', minLat: 56.55, maxLat: 57.35, minLon: -5.8, maxLon: -3.3 },
  { name: 'Scottish Highlands North', minLat: 57.35, maxLat: 58.3, minLon: -5.8, maxLon: -4.5 },
  { name: 'Norway Ryfylke Setesdal', minLat: 59.0, maxLat: 59.8, minLon: 6.0, maxLon: 8.3 },
  { name: 'Norway Fjords', minLat: 59.8, maxLat: 62.9, minLon: 5.0, maxLon: 9.3 },
  { name: 'Dovre Trollheimen', minLat: 61.5, maxLat: 63.2, minLon: 9.3, maxLon: 12.6 },
  { name: 'Scandes Jamtland Helgeland', minLat: 63.3, maxLat: 66.0, minLon: 12.6, maxLon: 15.3 },
  { name: 'Scandes Nordland South', minLat: 66.0, maxLat: 67.2, minLon: 13.0, maxLon: 17.0 },
  { name: 'Scandes Nordland Troms Lapland', minLat: 67.2, maxLat: 70.2, minLon: 13.5, maxLon: 19.8 },
  { name: 'Iceland North East Highlands', minLat: 64.2, maxLat: 66.6, minLon: -20.8, maxLon: -13.4 },
  { name: 'Iceland South East', minLat: 63.4, maxLat: 64.2, minLon: -19.9, maxLon: -13.4 },
  { name: 'Iceland Westfjords', minLat: 65.3, maxLat: 66.5, minLon: -24.6, maxLon: -20.8 },
  { name: 'Apennines Liguria Emilia', minLat: 44.15, maxLat: 44.65, minLon: 9.2, maxLon: 10.2 },
  { name: 'Apennines Tuscany Emilia', minLat: 44.0, maxLat: 44.4, minLon: 10.2, maxLon: 11.2 },
  { name: 'Apennines Tuscany Romagna', minLat: 43.9, maxLat: 44.2, minLon: 11.2, maxLon: 12.2 },
  { name: 'Apennines Umbria Marche', minLat: 42.6, maxLat: 43.5, minLon: 12.8, maxLon: 13.4 },
  { name: 'Apennines Abruzzo', minLat: 41.7, maxLat: 42.6, minLon: 12.85, maxLon: 14.1 },
  { name: 'Apennines Molise', minLat: 41.3, maxLat: 41.75, minLon: 14.1, maxLon: 14.9 },
  { name: 'Apennines Lucania', minLat: 40.3, maxLat: 41.0, minLon: 15.1, maxLon: 16.0 },
  { name: 'Apennines Calabria', minLat: 39.0, maxLat: 39.6, minLon: 16.1, maxLon: 16.8 },
  { name: 'Dinaric Alps Bosnia', minLat: 43.4, maxLat: 44.3, minLon: 16.9, maxLon: 19.9 },
  { name: 'Dinaric Alps Herzegovina Montenegro', minLat: 42.9, maxLat: 43.4, minLon: 17.9, maxLon: 19.9 },
  { name: 'Dinaric Alps Montenegro South', minLat: 42.6, maxLat: 42.9, minLon: 18.6, maxLon: 19.9 },
  { name: 'Velebit Lika', minLat: 44.3, maxLat: 45.3, minLon: 14.95, maxLon: 15.9 },
  { name: 'Prokletije Sar Korab', minLat: 41.4, maxLat: 42.7, minLon: 19.6, maxLon: 21.0 },
  { name: 'Rila', minLat: 41.7, maxLat: 42.3, minLon: 23.2, maxLon: 23.9 },
  { name: 'Pirin Rhodopes', minLat: 41.4, maxLat: 41.95, minLon: 23.3, maxLon: 25.2 },
  { name: 'Caucasus West', minLat: 43.5, maxLat: 43.95, minLon: 40.05, maxLon: 41.2 },
  { name: 'Caucasus Elbrus', minLat: 43.25, maxLat: 43.95, minLon: 41.2, maxLon: 43.0 },
  { name: 'Caucasus Svaneti', minLat: 42.7, maxLat: 43.25, minLon: 41.8, maxLon: 43.0 },
  { name: 'Caucasus Central', minLat: 42.3, maxLat: 43.1, minLon: 43.0, maxLon: 45.6 },
  { name: 'Caucasus Dagestan', minLat: 41.9, maxLat: 42.7, minLon: 45.9, maxLon: 47.6 },
  // === NORTH AMERICA ===
  { name: 'Columbia Mountains Okanagan', minLat: 49.0, maxLat: 51.3, minLon: -121.7, maxLon: -116.0 },
  { name: 'Coast Mountains', minLat: 49.45, maxLat: 51.3, minLon: -124.0, maxLon: -121.7 },
  { name: 'North Cascades', minLat: 47.2, maxLat: 49.0, minLon: -121.9, maxLon: -120.5 },
  { name: 'Chugach Kenai', minLat: 59.9, maxLat: 61.2, minLon: -149.6, maxLon: -144.5 },
  { name: 'Alaska Range', minLat: 62.6, maxLat: 63.9, minLon: -152.0, maxLon: -146.0 },
  { name: 'Blue Ridge Smokies', minLat: 35.0, maxLat: 36.6, minLon: -83.8, maxLon: -81.8 },
  { name: 'Alleghenies', minLat: 37.0, maxLat: 39.1, minLon: -81.0, maxLon: -79.2 },
  { name: 'Monterrey', minLat: 25.4, maxLat: 25.9, minLon: -100.6, maxLon: -100.1 },
  // === SOUTH AMERICA ===
  { name: 'Patagonian Andes North', minLat: -47.5, maxLat: -42.0, minLon: -73.2, maxLon: -71.7 },
  { name: 'Patagonian Andes South', minLat: -55.2, maxLat: -47.5, minLon: -74.5, maxLon: -72.4 },
  { name: 'Tierra del Fuego', minLat: -55.1, maxLat: -54.4, minLon: -70.5, maxLon: -66.5 },
  // === ASIA ===
  { name: 'Kashmir Pir Panjal', minLat: 33.6, maxLat: 35.2, minLon: 73.3, maxLon: 76.0 },
  { name: 'Garhwal Kumaon', minLat: 30.0, maxLat: 31.2, minLon: 77.9, maxLon: 80.2 },
  { name: 'Nepal Far West', minLat: 28.6, maxLat: 30.0, minLon: 80.4, maxLon: 82.5 },
  { name: 'Nepal West', minLat: 28.0, maxLat: 29.2, minLon: 82.5, maxLon: 84.6 },
  { name: 'Nepal Central', minLat: 27.75, maxLat: 28.6, minLon: 84.6, maxLon: 86.5 },
  { name: 'East Nepal Sikkim Bhutan', minLat: 27.0, maxLat: 28.3, minLon: 86.5, maxLon: 92.2 },
  { name: 'Arunachal West', minLat: 27.3, maxLat: 29.4, minLon: 92.2, maxLon: 94.0 },
  { name: 'Arunachal East', minLat: 28.0, maxLat: 29.4, minLon: 94.0, maxLon: 97.4 },
  { name: 'Japanese Alps South', minLat: 35.4, maxLat: 36.5, minLon: 137.1, maxLon: 138.75 },
  { name: 'Japanese Alps North', minLat: 36.5, maxLat: 37.0, minLon: 137.5, maxLon: 138.6 },
  { name: 'Taiwan Central Range', minLat: 22.8, maxLat: 24.5, minLon: 120.85, maxLon: 121.25 },
  { name: 'Altai', minLat: 49.0, maxLat: 51.6, minLon: 85.0, maxLon: 89.5 },
  // === OCEANIA ===
  { name: 'Fiordland Southern Lakes', minLat: -45.9, maxLat: -44.3, minLon: 167.3, maxLon: 169.5 },
  { name: 'Southern Alps Central', minLat: -44.3, maxLat: -43.2, minLon: 169.3, maxLon: 170.9 },
  { name: 'Southern Alps North', minLat: -43.2, maxLat: -42.3, minLon: 171.3, maxLon: 172.5 },
  { name: 'Australian Alps', minLat: -37.4, maxLat: -36.3, minLon: 146.4, maxLon: 148.6 },
];

// Coastal regions with sea-land interaction effects.
// Europe: narrow strips of roughly 40 to 60 km along the coast instead of whole sea basins.
// Previously everything from the Netherlands to Kassel counted as "Nordseeküste" and half of Spain as
// "Mittelmeerküste". Islands count entirely. The boxes outside Europe are still coarse.
// The tide card has its own, deliberately wide preselection (lib/coastalRegions.ts).
const COASTAL_REGIONS = [
  // North Sea and Channel
  { name: 'Belgian and Dutch Coast', minLat: 51.0, maxLat: 53.0, minLon: 2.5, maxLon: 5.1 },
  { name: 'Dutch Wadden Coast', minLat: 52.9, maxLat: 53.6, minLon: 4.6, maxLon: 7.3 },
  { name: 'German Bight', minLat: 53.3, maxLat: 55.1, minLon: 6.6, maxLon: 9.3 },
  { name: 'Denmark and Kattegat', minLat: 54.8, maxLat: 57.8, minLon: 8.0, maxLon: 13.2 },
  { name: 'Oslofjord and Bohuslan', minLat: 57.8, maxLat: 60.0, minLon: 9.0, maxLon: 12.3 },
  // Baltic Sea
  { name: 'German Baltic Coast', minLat: 53.8, maxLat: 54.9, minLon: 9.3, maxLon: 14.3 },
  { name: 'Polish Baltic Coast', minLat: 53.7, maxLat: 54.9, minLon: 14.2, maxLon: 19.7 },
  { name: 'Kaliningrad to Courland', minLat: 54.3, maxLat: 57.8, minLon: 19.6, maxLon: 21.7 },
  { name: 'Gulf of Riga', minLat: 56.8, maxLat: 58.7, minLon: 21.7, maxLon: 24.9 },
  { name: 'Estonian North Coast', minLat: 58.7, maxLat: 59.8, minLon: 21.8, maxLon: 28.3 },
  { name: 'Gulf of Finland East', minLat: 59.6, maxLat: 60.8, minLon: 28.0, maxLon: 30.6 },
  { name: 'Finnish South Coast', minLat: 59.7, maxLat: 60.9, minLon: 21.0, maxLon: 28.0 },
  { name: 'Finnish West Coast', minLat: 60.9, maxLat: 63.6, minLon: 20.9, maxLon: 22.6 },
  { name: 'Bothnian Bay East', minLat: 63.6, maxLat: 65.9, minLon: 22.3, maxLon: 25.8 },
  { name: 'Swedish South Coast', minLat: 55.3, maxLat: 56.5, minLon: 13.2, maxLon: 16.2 },
  { name: 'Swedish East Coast', minLat: 56.1, maxLat: 58.2, minLon: 15.7, maxLon: 19.4 },
  { name: 'Bravik and Sormland Coast', minLat: 58.2, maxLat: 59.0, minLon: 16.0, maxLon: 18.0 },
  { name: 'Stockholm Archipelago', minLat: 58.7, maxLat: 60.2, minLon: 17.3, maxLon: 19.3 },
  { name: 'Swedish Bothnian Coast South', minLat: 60.2, maxLat: 62.8, minLon: 16.6, maxLon: 18.6 },
  { name: 'Swedish Bothnian Coast Mid', minLat: 62.8, maxLat: 64.3, minLon: 17.8, maxLon: 21.4 },
  { name: 'Swedish Bothnian Coast North', minLat: 64.3, maxLat: 65.9, minLon: 20.4, maxLon: 22.4 },
  // France
  { name: 'Calais Coast', minLat: 50.1, maxLat: 51.1, minLon: 1.5, maxLon: 2.6 },
  { name: 'Alabaster Coast', minLat: 49.5, maxLat: 50.3, minLon: 0.0, maxLon: 1.9 },
  { name: 'Normandy Coast', minLat: 49.1, maxLat: 49.8, minLon: -1.3, maxLon: 0.6 },
  { name: 'Cotentin and Channel Islands', minLat: 48.5, maxLat: 49.8, minLon: -2.8, maxLon: -1.3 },
  { name: 'Brittany', minLat: 47.2, maxLat: 48.9, minLon: -5.2, maxLon: -1.8 },
  { name: 'Loire to Gironde Coast', minLat: 45.5, maxLat: 47.4, minLon: -2.6, maxLon: -0.9 },
  { name: 'Gironde and Arcachon', minLat: 44.4, maxLat: 45.5, minLon: -1.4, maxLon: -0.5 },
  { name: 'Landes and Basque Coast', minLat: 43.3, maxLat: 44.4, minLon: -1.6, maxLon: -1.0 },
  { name: 'Languedoc Coast', minLat: 42.3, maxLat: 43.7, minLon: 2.6, maxLon: 4.5 },
  { name: 'Provence and Riviera', minLat: 43.0, maxLat: 43.9, minLon: 4.5, maxLon: 7.7 },
  // Iberia
  { name: 'Cantabrian Coast', minLat: 43.15, maxLat: 43.8, minLon: -9.4, maxLon: -1.7 },
  { name: 'Galicia and Portugal Coast', minLat: 36.9, maxLat: 43.2, minLon: -9.6, maxLon: -8.0 },
  { name: 'Algarve', minLat: 36.9, maxLat: 37.4, minLon: -8.0, maxLon: -7.3 },
  { name: 'Gulf of Cadiz', minLat: 36.0, maxLat: 37.3, minLon: -7.3, maxLon: -5.3 },
  { name: 'Costa del Sol', minLat: 36.0, maxLat: 37.0, minLon: -5.4, maxLon: -1.8 },
  { name: 'Costa Calida', minLat: 37.0, maxLat: 37.8, minLon: -1.9, maxLon: -0.7 },
  { name: 'Murcia and Vega Baja', minLat: 37.7, maxLat: 38.2, minLon: -1.2, maxLon: -0.5 },
  { name: 'Costa Blanca', minLat: 38.1, maxLat: 38.9, minLon: -0.8, maxLon: 0.3 },
  { name: 'Gulf of Valencia', minLat: 38.9, maxLat: 40.6, minLon: -0.7, maxLon: 0.6 },
  { name: 'Costa Daurada and Barcelona', minLat: 40.5, maxLat: 41.5, minLon: 0.4, maxLon: 2.5 },
  { name: 'Costa Brava', minLat: 41.3, maxLat: 42.5, minLon: 1.9, maxLon: 3.4 },
  // Italy
  { name: 'Riviera di Ponente West', minLat: 43.7, maxLat: 44.1, minLon: 7.5, maxLon: 8.3 },
  { name: 'Genoa Coast', minLat: 44.0, maxLat: 44.5, minLon: 8.1, maxLon: 9.5 },
  { name: 'La Spezia and Versilia', minLat: 43.9, maxLat: 44.3, minLon: 9.4, maxLon: 10.3 },
  { name: 'Tuscan Coast North', minLat: 43.2, maxLat: 44.0, minLon: 9.9, maxLon: 10.8 },
  { name: 'Maremma and Elba', minLat: 42.3, maxLat: 43.2, minLon: 10.0, maxLon: 11.4 },
  { name: 'Lazio Coast', minLat: 41.2, maxLat: 42.3, minLon: 11.4, maxLon: 13.0 },
  { name: 'Campania Coast', minLat: 40.5, maxLat: 41.3, minLon: 13.0, maxLon: 15.0 },
  { name: 'Calabria and Cilento', minLat: 37.9, maxLat: 40.5, minLon: 14.9, maxLon: 17.3 },
  { name: 'Venetian Lagoon and Trieste', minLat: 45.0, maxLat: 45.9, minLon: 12.0, maxLon: 13.9 },
  { name: 'Romagna Coast', minLat: 43.8, maxLat: 45.0, minLon: 12.0, maxLon: 13.0 },
  { name: 'Marche Coast', minLat: 43.2, maxLat: 43.9, minLon: 13.0, maxLon: 13.8 },
  { name: 'Abruzzo Coast', minLat: 42.3, maxLat: 43.2, minLon: 13.5, maxLon: 14.5 },
  { name: 'Molise and Gargano', minLat: 41.3, maxLat: 42.3, minLon: 14.7, maxLon: 16.3 },
  { name: 'Apulia', minLat: 39.7, maxLat: 41.4, minLon: 16.3, maxLon: 18.6 },
  // Adriatic east, Greece, Turkey and Black Sea
  { name: 'Istria and Kvarner', minLat: 44.7, maxLat: 45.6, minLon: 13.4, maxLon: 14.8 },
  { name: 'Dalmatia North', minLat: 43.9, maxLat: 44.8, minLon: 14.3, maxLon: 15.8 },
  { name: 'Dalmatia Central', minLat: 43.2, maxLat: 44.0, minLon: 15.6, maxLon: 17.2 },
  { name: 'Dalmatia South', minLat: 42.3, maxLat: 43.3, minLon: 16.6, maxLon: 18.9 },
  { name: 'Montenegro and Albania Coast', minLat: 40.3, maxLat: 42.4, minLon: 18.9, maxLon: 19.9 },
  { name: 'Albanian Riviera', minLat: 39.6, maxLat: 40.4, minLon: 19.3, maxLon: 20.3 },
  { name: 'Ionian Greece', minLat: 36.4, maxLat: 40.0, minLon: 19.6, maxLon: 22.0 },
  { name: 'Aegean', minLat: 34.5, maxLat: 41.0, minLon: 22.0, maxLon: 28.3 },
  { name: 'Marmara and Bosphorus', minLat: 40.3, maxLat: 41.4, minLon: 26.0, maxLon: 30.0 },
  { name: 'Turkish Riviera', minLat: 36.0, maxLat: 37.1, minLon: 28.3, maxLon: 36.3 },
  { name: 'Black Sea West', minLat: 41.9, maxLat: 46.0, minLon: 27.4, maxLon: 29.8 },
  { name: 'Turkish Black Sea Coast West', minLat: 41.0, maxLat: 41.8, minLon: 30.0, maxLon: 33.0 },
  { name: 'Turkish Black Sea Coast Mid', minLat: 41.6, maxLat: 42.1, minLon: 33.0, maxLon: 35.3 },
  { name: 'Turkish Black Sea Coast East', minLat: 40.9, maxLat: 41.75, minLon: 35.3, maxLon: 41.7 },
  // Levant and North Africa
  { name: 'Israel Coast', minLat: 31.3, maxLat: 33.1, minLon: 34.2, maxLon: 35.2 },
  { name: 'Lebanon to Iskenderun', minLat: 33.1, maxLat: 36.9, minLon: 35.1, maxLon: 36.2 },
  { name: 'Maghreb Coast West', minLat: 35.0, maxLat: 36.0, minLon: -6.0, maxLon: -0.5 },
  { name: 'Algerian Coast West', minLat: 35.7, maxLat: 36.7, minLon: -0.5, maxLon: 2.6 },
  { name: 'Algerian Coast East', minLat: 36.4, maxLat: 37.2, minLon: 2.6, maxLon: 9.0 },
  { name: 'Tunisian North Coast', minLat: 36.3, maxLat: 37.4, minLon: 9.0, maxLon: 11.3 },
  { name: 'Tunisian Sahel', minLat: 35.0, maxLat: 36.3, minLon: 10.2, maxLon: 11.3 },
  // Islands
  { name: 'British Isles', minLat: 49.5, maxLat: 61.0, minLon: -11.0, maxLon: 2.0 },
  { name: 'Faroe Islands', minLat: 61.3, maxLat: 62.5, minLon: -7.8, maxLon: -6.1 },
  { name: 'Canary Islands', minLat: 27.5, maxLat: 29.5, minLon: -18.5, maxLon: -13.0 },
  { name: 'Madeira', minLat: 32.3, maxLat: 33.2, minLon: -17.4, maxLon: -16.2 },
  { name: 'Azores', minLat: 36.5, maxLat: 40.0, minLon: -32.0, maxLon: -24.5 },
  { name: 'Balearic Islands', minLat: 38.5, maxLat: 40.5, minLon: 1.0, maxLon: 4.5 },
  { name: 'Sardinia and Corsica', minLat: 38.8, maxLat: 43.1, minLon: 8.1, maxLon: 9.9 },
  { name: 'Sicily', minLat: 36.6, maxLat: 38.4, minLon: 12.3, maxLon: 15.7 },
  { name: 'Malta', minLat: 35.7, maxLat: 36.2, minLon: 14.1, maxLon: 14.7 },
  { name: 'Cyprus', minLat: 34.5, maxLat: 35.8, minLon: 32.2, maxLon: 34.7 },
  // US coasts
  { name: 'US East Coast', minLat: 25.0, maxLat: 45.0, minLon: -81.0, maxLon: -66.0 },
  { name: 'US West Coast', minLat: 32.0, maxLat: 49.0, minLon: -125.0, maxLon: -117.0 },
  { name: 'Gulf Coast', minLat: 25.0, maxLat: 31.0, minLon: -98.0, maxLon: -80.0 },
  // Asian coasts
  { name: 'Japan Coast', minLat: 30.0, maxLat: 46.0, minLon: 128.0, maxLon: 146.0 },
  { name: 'Korean Peninsula', minLat: 33.0, maxLat: 43.0, minLon: 124.0, maxLon: 132.0 },
  { name: 'China Coast', minLat: 20.0, maxLat: 41.0, minLon: 110.0, maxLon: 125.0 },
  // Oceania
  { name: 'Australian Coast', minLat: -44.0, maxLat: -10.0, minLon: 112.0, maxLon: 154.0 },
  { name: 'New Zealand Coast', minLat: -47.5, maxLat: -34.0, minLon: 166.0, maxLon: 179.0 },
];

/**
 * Check if coordinates are in complex terrain (mountains, fjords)
 * where high-resolution Auto model performs significantly better
 */
function isComplexTerrain(lat: number, lon: number, elevation?: number): boolean {
  // Elevation-based detection: above 800 m counts as complex terrain anywhere.
  // The boxes below only add low valleys and fjords inside the mountains.
  if (elevation && elevation > 800) {
    return true;
  }

  for (const region of COMPLEX_TERRAIN_REGIONS) {
    if (lat >= region.minLat && lat <= region.maxLat &&
        lon >= region.minLon && lon <= region.maxLon) {
      return true;
    }
  }

  return false;
}

/**
 * Check if coordinates are in tropical region (between tropics)
 * GFS often performs better for tropical convection
 */
function isTropicalRegion(lat: number): boolean {
  // Between Tropic of Cancer (23.5°N) and Tropic of Capricorn (23.5°S)
  return Math.abs(lat) <= 23.5;
}

/**
 * Check if coordinates are in coastal region
 * Sea-land interactions create special forecast challenges
 */
export function isCoastalRegion(lat: number, lon: number): boolean {
  for (const region of COASTAL_REGIONS) {
    if (lat >= region.minLat && lat <= region.maxLat &&
        lon >= region.minLon && lon <= region.maxLon) {
      return true;
    }
  }
  return false;
}

/**
 * Determine terrain type for a location
 * Priority: complex > tropical > coastal > normal
 * (Complex terrain has highest forecast difficulty)
 */
export function getTerrainType(lat: number, lon: number, elevation?: number): ConsensusTerrainType {
  // Complex terrain takes priority (mountains override other categories)
  if (isComplexTerrain(lat, lon, elevation)) {
    return 'complex';
  }
  // Tropical next (affects convection patterns significantly)
  if (isTropicalRegion(lat)) {
    return 'tropical';
  }
  // Coastal regions
  if (isCoastalRegion(lat, lon)) {
    return 'coastal';
  }
  return 'normal';
}

/**
 * Get model weights based on terrain type
 */
export function getModelWeights(lat: number, lon: number, elevation?: number): Record<string, number> {
  const terrainType = getTerrainType(lat, lon, elevation);
  
  switch (terrainType) {
    case 'complex':
      return COMPLEX_TERRAIN_WEIGHTS;
    case 'tropical':
      return TROPICAL_WEIGHTS;
    case 'coastal':
      return COASTAL_WEIGHTS;
    default:
      return MODEL_WEIGHTS;
  }
}
