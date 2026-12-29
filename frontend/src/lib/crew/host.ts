import { authService, currentUser, type User } from '../authService';
import { mayUse } from '../moduleAccess';
import { tellSystem } from '../native/calls';
import { holdUpdate } from '../pwa/appUpdate';
import { notices } from '../push/notices';
import { get, type Readable } from '../store';
import { crewApi } from './api';
import { away, type Crew } from './away';
import { createCall } from './call';
import { deviceCache } from './deviceCache';
import { forgetImages } from './images';
import { connectLive } from './live';
import { createWish, limitsIn, tighter } from './media';
import { createCrewSession } from './session';
import { createSound } from './sound';
import { createTalk } from './talk';

function createCrew(userId: string): Crew {
	const session = createCrewSession({
		api: crewApi,
		cache: deviceCache,
		connect: connectLive,
		userId,
		token: () => authService.getToken(),
		onDenied: () => void authService.getCurrentUser(),
		onVoice: (event) => {
			call.onEvent(event);
			if (event.t === 'voice' && event.channel === call.getView().channel) talk.onVoice(event);
		},
		onRun: (event) => talk.onRun(event)
	});
	const sound = createSound();
	const call = createCall({ say: session.say, ice: crewApi.ice, sound, userId });
	const talk = createTalk({ ask: crewApi.ask, clip: crewApi.clip, stop: crewApi.stop, sound });
	// Without a microphone there is nothing to tell an agent, without a conversation nothing to hear
	call.subscribe(() => {
		const { channel, muted } = call.getView();
		if (!channel || muted) talk.quiet(!channel);
	});
	const wish = createWish(userId);
	const hold = () => {
		const { servers, channels } = session.getView();
		const here = channels.find((c) => c.id === call.getView().channel);
		const wanted = get(wish);
		call.allow({ ...wanted, ...tighter(wanted, limitsIn(servers, here)) });
	};
	for (const source of [session, call, wish]) source.subscribe(hold);
	return { session, call, talk, wish };
}

export interface HostDeps {
	create: (userId: string) => Crew;
	user: Readable<User | null>;
	/** Keeps the app from reloading by itself, see holdUpdate */
	hold: () => () => void;
	/** Tells what has been read, so that push messages about it go away. Returns how to stop. */
	follow: (session: Crew['session'], userId: string) => () => void;
	/** A conversation begins or ends, for the system around the page */
	talking: (on: boolean) => void;
}

/**
 * Keeps Crew running as long as it is needed: while its page is on screen, and beyond that
 * for a conversation. Signing out or losing the module ends it wherever somebody is.
 */
export function createCrewHost({ create, user, hold, follow, talking }: HostDeps) {
	let crew: Crew | null = null;
	let owner = '';
	let onPage = false;
	/** Undoes what start() did, empty while nothing runs */
	const undo: (() => void)[] = [];

	function allowed(): boolean {
		const now = get(user);
		return now?.id === owner && mayUse(now, 'crew');
	}

	function start(mine: Crew) {
		let release: (() => void) | undefined;
		let said = false;
		const say = (on: boolean) => {
			if (on !== said) talking(on);
			said = on;
		};
		const hangUp = () => mine.call.leave();
		window.addEventListener('pagehide', hangUp);
		undo.push(
			() => window.removeEventListener('pagehide', hangUp),
			follow(mine.session, owner),
			() => release?.(),
			() => say(false),
			mine.call.subscribe(() => {
				const { channel, problem } = mine.call.getView();
				say(!!channel);
				if (channel) {
					release ??= hold();
					return;
				}
				release?.();
				release = undefined;
				if (onPage) return;
				end();
				if (problem) away.set({ problem });
			}),
			user.subscribe(() => {
				if (!allowed()) end();
			})
		);
		void mine.session.start();
	}

	function end() {
		const old = crew;
		if (!old) return;
		// First of all: hanging up tells its listeners, and this must not run twice
		crew = null;
		for (const step of undo.splice(0)) step();
		old.call.leave();
		old.session.stop();
		away.set(null);
	}

	return {
		/** For the page that is about to appear: what still runs, otherwise a new one. */
		take(): Crew {
			const id = get(user)?.id ?? '';
			if (!crew || owner !== id) crew = create(id);
			owner = id;
			return crew;
		},

		/** The page is on screen. Can come again after leave(): in development React mounts every page twice. */
		enter(mine: Crew) {
			crew = mine;
			onPage = true;
			away.set(null);
			if (undo.length === 0 && allowed()) start(mine);
		},

		/** The page is gone. */
		leave() {
			onPage = false;
			forgetImages();
			if (!crew) return;
			if (!crew.call.getView().channel || !allowed()) {
				end();
				return;
			}
			// An agent only listens where everybody can see that it does. What it was asked it still answers.
			crew.talk.end();
			// Nor does a camera stay on where nobody sees it. A shared screen does, that is what people leave for.
			crew.call.hide('camera');
			crew.session.close();
			away.set({ crew });
		}
	};
}

export const crewHost = createCrewHost({ create: createCrew, user: currentUser, hold: holdUpdate, follow: notices.follow, talking: tellSystem });
