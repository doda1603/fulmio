import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

/** Where the server sends messages for this phone, and the keys to seal them with */
export interface NativeSubscription {
	endpoint: string;
	p256dh: string;
	auth: string;
}

interface PushState {
	/** False in an app built without push, see mobile/README.md */
	available: boolean;
	permission: NotificationPermission;
}

export interface UpdateState {
	possible: boolean;
	allowed?: boolean;
	quiet?: boolean;
}

/** What the apps can do for the page. In Swift: mobile/ios/App/App/FulmioPlugin.swift, in Java: FulmioPlugin.java. */
export interface FulmioPlugin {
	/** Begins a file to hand on. The answer names it for the pieces that follow. */
	openFile(options: { name: string }): Promise<{ id: string }>;
	/** Base64, a whole file at once would need several times its size in memory */
	addToFile(options: { id: string; data: string }): Promise<void>;
	/** The menu of the system. `shared` is false if somebody closed it. */
	share(options: { title?: string; text?: string; url?: string; files?: string[] }): Promise<{ shared: boolean }>;
	/** Keeps the screen on, only iOS: the page may not do it there */
	keepAwake(options: { on: boolean }): Promise<void>;
	/** Android takes the microphone from an app in the background unless it says that it is needed */
	setTalking(options: { on: boolean }): Promise<void>;
	/** Only iOS: there the page would ask a second time, in the name of "localhost" */
	locate(options: { precise: boolean; timeout: number; maximumAge: number }): Promise<{ latitude: number; longitude: number; accuracy: number; timestamp: number }>;

	// Messages. What the page makes of them is in push.ts.
	pushState(): Promise<PushState>;
	askForPush(): Promise<PushState>;
	pushSubscription(): Promise<{ subscription?: NativeSubscription }>;
	subscribePush(): Promise<{ subscription?: NativeSubscription }>;
	unsubscribePush(): Promise<void>;
	shownNotices(): Promise<{ notices: { tag: string; at: number }[] }>;
	closeNotice(options: { tag: string; at: number }): Promise<void>;
	/** Only iOS: Android puts a dot of its own on the icon */
	setBadge(options: { count: number }): Promise<void>;

	// Updates without a store, only on Android. What the page makes of them is in selfUpdate.ts.
	/** `possible` is false in the version from Google Play. `quiet`: once allowed, Android asks nothing any more. */
	updateState(): Promise<UpdateState>;
	/** Leads to the settings and answers when somebody comes back */
	allowUpdates(): Promise<UpdateState>;
	/** Fetches the new version and checks it, resolves once it is here */
	loadUpdate(options: { url: string; size: number; sha256: string }): Promise<void>;
	/** The app ends with it. With `later` not before nobody uses it any more. */
	installUpdate(options: { later: boolean }): Promise<void>;
	/** Takes back what `later` has begun */
	putOffUpdate(): Promise<void>;
	addListener(event: 'updateLoading', then: (progress: { percent: number }) => void): Promise<PluginListenerHandle>;
	addListener(event: 'updateFailed', then: (why: { cancelled: boolean; later: boolean }) => void): Promise<PluginListenerHandle>;

	/** Somebody has tapped on a message. Kept until the page listens. */
	addListener(event: 'pushOpened', then: (tapped: { url: string }) => void): Promise<PluginListenerHandle>;
	/** The test message with this mark is there */
	addListener(event: 'pushArrived', then: (message: { mark: string }) => void): Promise<PluginListenerHandle>;
	/** The phone has got another address for messages */
	addListener(event: 'pushChanged', then: () => void): Promise<PluginListenerHandle>;
}

export const fulmio = registerPlugin<FulmioPlugin>('Fulmio');
