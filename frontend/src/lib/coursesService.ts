import { t } from '@lingui/core/macro';
import { authService } from './authService';
import { config } from './config';
import { language } from './i18n/language';
import { serverText } from './i18n/serverText';

export interface CoinCourse {
	id: string;
	symbol: string;
	name: string;
	rank: number;
	price_usd: number;
	percent_change_1h: number;
	percent_change_24h: number;
	percent_change_7d: number;
	market_cap_usd: number;
	volume24_usd: number;
	supply: number;
}

export interface UserCourseSelection {
	id: string;
	user_id: string;
	coin_id: string;
	coin_symbol: string;
	coin_name: string;
	created_at: string;
}

export type DetailedCourseSelection = UserCourseSelection & {
	course?: CoinCourse | null;
};

interface CoursesResponse {
	courses: CoinCourse[];
}

interface SelectionResponse {
	selection: UserCourseSelection;
	course?: CoinCourse | null;
}

const baseUrl = `${config.apiBaseUrl}/courses`;

async function handleResponse<T>(response: Response): Promise<T> {
	if (!response.ok) {
		let message = t`Unbekannter Fehler`;
		try {
			const data = await response.json();
			// Without `lang` this route answers in English, whatever the language of the account
			message = serverText({ lang: language, ...data }, message);
			console.error('coursesService error response', data);
		} catch (error) {
			console.error('coursesService failed to parse error payload', error);
		}
		throw new Error(message);
	}
	return response.json() as Promise<T>;
}

export async function fetchCourses(limit: number = 100): Promise<CoinCourse[]> {
	const response = await fetch(`${baseUrl}?limit=${limit}`, {
		headers: authService.getAuthHeaders(),
	});
	const data = await handleResponse<CoursesResponse>(response);
	console.debug('coursesService.fetchCourses', { count: data.courses?.length ?? 0 });
	return data.courses ?? [];
}

export async function fetchSelections(): Promise<DetailedCourseSelection[]> {
	const response = await fetch(`${baseUrl}/selections`, {
		headers: authService.getAuthHeaders(),
	});
	const data = await handleResponse<{ selections: DetailedCourseSelection[] }>(response);
	return data.selections ?? [];
}

export async function addSelection(coinId: string): Promise<SelectionResponse> {
	const response = await fetch(`${baseUrl}/selections`, {
		method: 'POST',
		headers: authService.getAuthHeaders(),
		body: JSON.stringify({ coin_id: coinId }),
	});
	return handleResponse<SelectionResponse>(response);
}

export async function removeSelection(coinId: string): Promise<void> {
	const response = await fetch(`${baseUrl}/selections/${coinId}`, {
		method: 'DELETE',
		headers: authService.getAuthHeaders(),
	});
	if (!response.ok) {
		const data = await response.json().catch(() => null);
		throw new Error(serverText({ lang: language, ...data }, t`Entfernen fehlgeschlagen`));
	}
}
