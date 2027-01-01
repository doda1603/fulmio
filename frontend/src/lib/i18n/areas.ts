// Modules with files of their own for their texts, so that not every start loads all of them. A file belongs
// here only if nothing outside of the module imports it: the texts of an area are loaded in front of its pages
// (router.tsx), everybody else would get to see "7i8C3_". What the start or the dashboard uses stays in `app`.
// A test follows the imports and says which file is in the wrong place.

/** Files below src/, as patterns for Lingui */
export const AREAS = {
	shopping: ['components/shopping/*', 'lib/shopping{Categories,Gamification,Habits,Session,Templates,View}.ts', 'routes/shopping-list{,-join}.tsx'],
	crew: ['components/crew/!(CallDock).tsx', 'components/crew/*.ts', 'lib/crew/!(api|away|calls|digest|filter|hue|time).ts', 'routes/crew.tsx'],
	admin: ['components/admin/*', 'lib/{adminInsights,adminService,financePlanService}.ts', 'routes/admin.tsx'],
	courses: ['components/courses/*', 'routes/courses.tsx'],
	financePlan: ['components/FinancePlan.tsx', 'components/financePlan/**/*.{ts,tsx}', 'lib/financePlan/!(dashboard|format|model|simulate).ts', 'routes/finanzplan.tsx'],
	forex: ['components/forex/*', 'lib/{currencies,forexService}.ts', 'routes/forex.tsx'],
	getApp: ['components/getApp/*', 'routes/{android,computer}.tsx'],
	legal: ['components/legal/!(LegalLinks).tsx', 'routes/{imprint,licenses,privacy,terms}.tsx'],
	weather: [
		'components/weather/!(PushPreferencesForm|WeatherPush).tsx',
		'components/weather/{simple,world}/*.tsx',
		'components/{AirQuality,EnsembleChartSection,EnsemblePlume,FavoritesFullscreen,LocationSearch,Minutely15Forecast,WeatherApp}.tsx',
		'lib/{bathymetry,dwdPollen,marine}Service.ts',
		'lib/weather/{activityWindows,dataAge,dayHours,dayOverview,everydayTips,forecastSkill,homeTips,levels,outlookNote,precipMotion,precipOutlook,todayDetails,todayInstruments,weatherSession,yesterdayCompare}.ts',
		'lib/weather/{radarMap,radarOverlays,share*,winter,winterChart}.ts',
		'lib/weather/world/shows.ts',
		'routes/weather.tsx'
	],
	consumption: ['components/consumption/*', 'lib/solar*.ts', 'routes/verbrauch.tsx']
} as const;

/** `app` is there from the start */
export type Area = 'app' | keyof typeof AREAS;
