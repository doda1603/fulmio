import type { DashboardData } from '$lib/dashboardService';

/** What the grid hands to every card, each takes its own part. */
export interface CardProps {
	/** Null until the backend has answered. A module missing in it has nothing to show. */
	data: DashboardData | null;
}
