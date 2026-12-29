import type { ModulePermissions, User } from './authService';

/** Whether the user may open a module: allowed by the admin and switched on by themselves. */
export function mayUse(user: User | null, module: keyof ModulePermissions): boolean {
	if (!user) return false;
	const permissions = user.effective_modules ?? user.module_permissions;
	return permissions?.[module] !== false;
}
