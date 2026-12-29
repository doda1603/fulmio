import { config } from './config';
import { authService } from './authService';
import type { UserCourseSelection } from './coursesService';

export interface ShoppingPreview {
	items: Array<{
		id: string;
		list_id?: string;
		user_id?: string;
		name: string;
		quantity?: string;
		is_purchased: boolean;
		sort_order: number;
		created_at: string;
		updated_at: string;
	}>;
	count: number;
}

export interface CoursesPreview {
	courses: UserCourseSelection[];
	count: number;
}

export interface ConsumptionPreview {
	meter_count: number;
	location_count: number;
	latest_reading_at?: string;
	days_since_last?: number;
	monthly_estimated_cost?: number;
}

/** Finance plan: only what the server knows without the encrypted content. The card reads the numbers from the device. */
export interface FinancePlanPreview {
	id: string;
	has_data: boolean;
	version: number;
	data_updated_at: string | null;
	/** Who saved last, if it was someone else */
	updated_by?: string;
	/** The other members */
	partners: string[];
}

export interface DashboardData {
	shopping?: ShoppingPreview;
	courses?: CoursesPreview;
	consumption?: ConsumptionPreview;
	finance_plan?: FinancePlanPreview;
}

export async function getDashboardData(): Promise<DashboardData> {
	const response = await fetch(`${config.apiBaseUrl}/dashboard`, {
		headers: authService.getAuthHeaders()
	});

	if (!response.ok) {
		throw new Error('Failed to fetch dashboard data');
	}

	return response.json();
}
