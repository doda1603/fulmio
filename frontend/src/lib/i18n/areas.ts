// Modules with files of their own for their texts, so that not every start loads all of them. A file belongs
// here only if nothing outside of the module imports it: the texts of an area are loaded in front of its pages
// (router.tsx), everybody else would get to see "7i8C3_". What the start or the dashboard uses stays in `app`.
// A test follows the imports and says which file is in the wrong place.

/** Files below src/, as patterns for Lingui */
export const AREAS = {
	shopping: ['components/shopping/*', 'lib/shopping{Categories,Gamification,Habits,Session,Templates,View}.ts', 'routes/shopping-list{,-join}.tsx'],
	crew: ['components/crew/!(CallDock).tsx', 'components/crew/*.ts', 'lib/crew/!(api|away|digest|filter|hue|time).ts', 'routes/crew.tsx'],
	consumption: ['components/consumption/*', 'lib/solar*.ts', 'routes/verbrauch.tsx']
} as const;

/** `app` is there from the start */
export type Area = 'app' | keyof typeof AREAS;
