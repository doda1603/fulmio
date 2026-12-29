import { registerPlugin } from '@capacitor/core';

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
}

export const fulmio = registerPlugin<FulmioPlugin>('Fulmio');
