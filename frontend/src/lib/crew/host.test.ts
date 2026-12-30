import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../authService';
import { get, writable } from '../store';
import { away, type Crew } from './away';
import { createCrewHost } from './host';

const account = (id: string, crew = true) => ({ id, username: id, effective_modules: { crew } }) as unknown as User;

function fakeCrew() {
	let view = { channel: null as string | null, problem: null as string | null };
	const listeners = new Set<() => void>();
	const set = (change: Partial<typeof view>) => {
		view = { ...view, ...change };
		for (const listener of listeners) listener();
	};
	const crew = {
		session: { start: vi.fn(async () => {}), stop: vi.fn(), close: vi.fn() },
		talk: { end: vi.fn() },
		tape: { finish: vi.fn(async () => null) },
		player: { stop: vi.fn() },
		keyring: { stop: vi.fn() },
		call: {
			getView: () => view,
			subscribe: (listener: () => void) => {
				listeners.add(listener);
				return () => void listeners.delete(listener);
			},
			hide: vi.fn(),
			leave: vi.fn(() => view.channel && set({ channel: null }))
		}
	};
	return { ...crew, set, listeners, as: crew as unknown as Crew };
}

function setup() {
	const user = writable<User | null>(account('anna'));
	const made: ReturnType<typeof fakeCrew>[] = [];
	const release = vi.fn();
	const hold = vi.fn(() => release);
	const unfollow = vi.fn();
	const follow = vi.fn(() => unfollow);
	const talking = vi.fn();
	const host = createCrewHost({
		create: () => {
			made.push(fakeCrew());
			return made.at(-1)!.as;
		},
		user,
		hold,
		follow,
		talking
	});
	const open = () => {
		const crew = host.take();
		host.enter(crew);
		return crew;
	};
	return { user, made, hold, release, follow, unfollow, talking, host, open };
}

describe('Crew über seine Seite hinaus', () => {
	let s: ReturnType<typeof setup>;
	beforeEach(() => {
		away.set(null);
		s = setup();
	});

	it('endet mit der Seite, wenn niemand redet', () => {
		s.open();
		s.host.leave();
		expect(s.made[0].session.stop).toHaveBeenCalledOnce();
		// What somebody is saying is kept, and nothing plays on without a surface
		expect(s.made[0].tape.finish).toHaveBeenCalledOnce();
		expect(s.made[0].player.stop).toHaveBeenCalledOnce();
		expect(s.made[0].listeners.size).toBe(0);
		expect(get(away)).toBeNull();
		expect(s.follow).toHaveBeenCalledExactlyOnceWith(s.made[0].session, 'anna');
		expect(s.unfollow).toHaveBeenCalledOnce();
		s.open();
		expect(s.made).toHaveLength(2);
	});

	it('hält ein Gespräch am Leben und gibt es der Seite wieder', () => {
		const crew = s.open();
		s.made[0].set({ channel: 'runde' });
		s.host.leave();
		expect(get(away)).toEqual({ crew });
		expect(s.made[0].call.leave).not.toHaveBeenCalled();
		expect(s.made[0].session.stop).not.toHaveBeenCalled();
		expect(s.made[0].session.close).toHaveBeenCalledOnce();

		expect(s.open()).toBe(crew);
		expect(get(away)).toBeNull();
		// The connection was there all the time
		expect(s.made[0].session.start).toHaveBeenCalledOnce();
	});

	it('lässt keinen Agenten zuhören, wo es niemand sieht', () => {
		s.open();
		s.made[0].set({ channel: 'runde' });
		expect(s.made[0].talk.end).not.toHaveBeenCalled();
		s.host.leave();
		expect(s.made[0].talk.end).toHaveBeenCalledOnce();
	});

	it('schaltet die Kamera aus, lässt aber einen geteilten Bildschirm', () => {
		s.open();
		s.made[0].set({ channel: 'runde' });
		s.host.leave();
		expect(s.made[0].call.hide.mock.calls).toEqual([['camera']]);
	});

	it('räumt auf, wenn das Gespräch in einem anderen Modul endet, und nennt den Grund', () => {
		s.open();
		s.made[0].set({ channel: 'runde' });
		s.host.leave();
		s.made[0].set({ channel: null, problem: 'Das Gespräch ist für dich zu Ende.' });
		expect(s.made[0].session.stop).toHaveBeenCalledOnce();
		expect(get(away)).toEqual({ problem: 'Das Gespräch ist für dich zu Ende.' });
		s.open();
		expect(get(away)).toBeNull();
	});

	it('verschwindet nach dem Auflegen ohne Hinweis', () => {
		s.open();
		s.made[0].set({ channel: 'runde' });
		s.host.leave();
		s.made[0].as.call.leave();
		expect(get(away)).toBeNull();
		expect(s.made[0].session.stop).toHaveBeenCalledOnce();
	});

	it('überlebt auf der Seite das Ende eines Gesprächs', () => {
		s.open();
		s.made[0].set({ channel: 'runde' });
		s.made[0].set({ channel: null });
		expect(s.made[0].session.stop).not.toHaveBeenCalled();
	});

	it.each([
		['Abmelden', null],
		['einem anderen Konto', account('ben')],
		['dem Verlust des Moduls', account('anna', false)]
	])('legt bei %s auf, egal wo', (_, next) => {
		s.open();
		s.made[0].set({ channel: 'runde' });
		s.host.leave();
		s.user.set(next);
		expect(s.made[0].call.leave).toHaveBeenCalledOnce();
		expect(s.made[0].session.stop).toHaveBeenCalledOnce();
		expect(get(away)).toBeNull();
	});

	it('nimmt kein Gespräch mit, wenn die Seite wegen eines gesperrten Moduls geht', () => {
		s.open();
		s.made[0].set({ channel: 'runde' });
		s.user.set(account('anna', false));
		s.host.leave();
		expect(get(away)).toBeNull();
		expect(s.made[0].session.stop).toHaveBeenCalledOnce();
	});

	it('gibt einem neuen Konto nie die Crew des alten', () => {
		const crew = s.host.take();
		s.user.set(account('ben'));
		expect(s.host.take()).not.toBe(crew);
	});

	it('legt auf, wenn die App geschlossen wird', () => {
		s.open();
		s.made[0].set({ channel: 'runde' });
		s.host.leave();
		window.dispatchEvent(new Event('pagehide'));
		expect(s.made[0].call.leave).toHaveBeenCalled();
		expect(get(away)).toBeNull();
	});

	it('hält Updates zurück, solange jemand redet, auch anderswo', () => {
		s.open();
		expect(s.hold).not.toHaveBeenCalled();
		s.made[0].set({ channel: 'runde' });
		s.made[0].set({ channel: 'runde' });
		s.host.leave();
		expect(s.hold).toHaveBeenCalledOnce();
		expect(s.release).not.toHaveBeenCalled();
		s.made[0].as.call.leave();
		expect(s.release).toHaveBeenCalledOnce();
	});

	it('sagt dem System, wann ein Gespräch läuft, auch wenn das Konto dabei verschwindet', () => {
		s.open();
		s.made[0].set({ channel: 'a' });
		s.made[0].set({ channel: 'a' });
		s.made[0].set({ channel: null });
		s.made[0].set({ channel: 'b' });
		s.user.set(null);
		expect(s.talking.mock.calls).toEqual([[true], [false], [true], [false]]);
	});

	it('verträgt, dass React die Seite beim Entwickeln zweimal einhängt', () => {
		const crew = s.open();
		s.host.leave();
		s.host.enter(crew);
		expect(s.made[0].session.start).toHaveBeenCalledTimes(2);
		s.made[0].set({ channel: 'runde' });
		s.host.leave();
		expect(get(away)).toEqual({ crew });
	});
});
