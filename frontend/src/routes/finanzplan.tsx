import { AuthGuard } from '../components/AuthGuard';
import { FinancePlan } from '../components/FinancePlan';
import { ModuleGuard } from '../components/ModuleGuard';

export function Component() {
	return (
		<>
			<title>Finanzplan | Fulmio</title>
			<AuthGuard>
				<ModuleGuard module="finance_plan">
					<FinancePlan />
				</ModuleGuard>
			</AuthGuard>
		</>
	);
}
