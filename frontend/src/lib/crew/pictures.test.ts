import { afterEach, describe, expect, it, vi } from 'vitest';
import { BEST_WISH, type Wish } from './media';
import { CAMERA_TOTAL, canShare, linesOf, pictureProblem, preferVp9, qualityOf, SCREEN_TOTAL, soundRate, voiceRate, type Shape } from './pictures';

afterEach(() => vi.unstubAllGlobals());

describe('Kamera und Bildschirm', () => {
	const full = { width: 1920, height: 1080 };
	const wide = { width: 1920, height: 1200 };
	const wish = (part: Partial<Wish> = {}): Wish => ({ ...BEST_WISH, ...part });
	const sevenTimes = <T,>(of: (watchers: number) => T) => [1, 2, 3, 4, 5, 6, 7].map(of);
	/** Lines a picture of 1080 goes out with */
	const lines = (watchers: number, part: Partial<Wish> = {}) => Math.round(1080 / qualityOf('camera', watchers, wish(part), full).scaleResolutionDownBy);

	it('hält alles zusammen in Grenzen, egal wie viele zusehen', () => {
		for (const smooth of [false, true])
			for (let watchers = 1; watchers <= 7; watchers++) {
				expect(watchers * qualityOf('camera', watchers, wish(), full).maxBitrate).toBeLessThanOrEqual(CAMERA_TOTAL);
				expect(watchers * qualityOf('screen', watchers, wish({ smooth }), wide).maxBitrate).toBeLessThanOrEqual(SCREEN_TOTAL);
				expect(watchers * voiceRate(watchers, wish())).toBeLessThanOrEqual(640_000);
				expect(watchers * soundRate(watchers, wish())).toBeLessThanOrEqual(960_000);
			}
	});

	it('schickt das Beste, was in die Grenzen passt', () => {
		expect(sevenTimes((n) => lines(n))).toEqual([1080, 720, 720, 720, 480, 480, 480]);
		expect(sevenTimes((n) => qualityOf('screen', n, wish(), wide).maxFramerate)).toEqual([60, 60, 30, 30, 15, 15, 15]);
		expect(sevenTimes((n) => voiceRate(n, wish()) / 1000).map(Math.floor)).toEqual([128, 128, 128, 128, 128, 106, 91]);
		// Letters on a shared screen stay readable, however many look
		expect(sevenTimes((n) => qualityOf('screen', n, wish(), wide).scaleResolutionDownBy)).toEqual(Array(7).fill(1));
	});

	it('hält sich an das, was jemand will', () => {
		expect(sevenTimes((n) => lines(n, { camera: 480 }))).toEqual(Array(7).fill(480));
		expect(lines(1, { camera: 360 })).toBe(360);
		expect(qualityOf('camera', 1, wish({ camera: 360 }), full).maxBitrate).toBe(600_000);
		const small = qualityOf('screen', 1, wish({ screen: 720, frames: 15 }), full);
		expect(small).toEqual({ maxBitrate: 3_000_000, scaleResolutionDownBy: 1.5, maxFramerate: 15 });
		expect([voiceRate(1, wish({ voice: 64 })), voiceRate(7, wish({ voice: 32 }))]).toEqual([64_000, 32_000]);
		expect([0, 64, 32].map((voice) => soundRate(1, wish({ voice })))).toEqual([192_000, 128_000, 64_000]);
	});

	it('schickt auf einer schwachen Leitung kleiner statt ruckelig, und lässt Platz zum Wachsen', () => {
		const at = (room: number, watchers = 1) => qualityOf('camera', watchers, wish(), full, { room, lines: Infinity });
		expect([5e6, 2e6, 6e5, 1e5, 0].map((room) => Math.round(1080 / at(room).scaleResolutionDownBy))).toEqual([1080, 720, 480, 360, 360]);
		expect(at(1e5).maxBitrate).toBe(at(5e6).maxBitrate);
		// Good lines do not make up for many people
		expect(at(5e6, 6)).toEqual(at(Infinity, 6));
	});

	it('hält sich bei H.264 an die Größe, auf die sich die Browser geeinigt haben', () => {
		const sender = (mimeType: string, sdpFmtpLine?: string) => ({ getParameters: () => ({ codecs: [{ mimeType, sdpFmtpLine }, { mimeType: 'video/VP8' }] }) }) as unknown as RTCRtpSender;
		expect(linesOf(sender('video/H264', 'level-asymmetry-allowed=1;profile-level-id=42e01f'))).toBe(720);
		expect(linesOf(sender('video/H264', 'profile-level-id=640c28'))).toBe(1080);
		expect(linesOf(sender('video/H264'))).toBe(720);
		expect([linesOf(sender('video/VP8')), linesOf(undefined), linesOf({ getParameters: () => ({}) as RTCRtpSendParameters })]).toEqual([Infinity, Infinity, Infinity]);
		expect(qualityOf('camera', 1, wish(), full, { room: Infinity, lines: 720 })).toEqual({ maxBitrate: 2_000_000, scaleResolutionDownBy: 1.5, maxFramerate: 30 });
	});

	it('macht bei Spielen das Bild kleiner statt ruckelig', () => {
		const game = (watchers: number) => qualityOf('screen', watchers, wish({ smooth: true }), { width: 2560, height: 1440 });
		expect(sevenTimes((n) => game(n).maxFramerate)).toEqual([60, 60, 60, 60, 60, 30, 30]);
		expect(sevenTimes((n) => Math.round(1440 / game(n).scaleResolutionDownBy))).toEqual([1440, 1080, 1080, 720, 720, 720, 720]);
	});

	it('misst Bilder nach ihrer Fläche und lässt fast Passendes, wie es ist', () => {
		const at = (shape: Shape, screen: number) => qualityOf('screen', 1, wish({ screen }), shape).scaleResolutionDownBy;
		expect(at(wide, 1080)).toBe(1);
		expect(at({ width: 1080, height: 1920 }, 1080)).toBe(1);
		expect(at({ width: 640, height: 400 }, 720)).toBe(1);
		expect(at({ width: 3840, height: 2160 }, 1080)).toBe(2);
		expect(at({ width: 7680, height: 4320 }, 0)).toBe(2);
	});

	it('macht die Stimme schlanker, wenn unterwegs zu viel verloren geht', () => {
		expect(voiceRate(1, wish(), true)).toBe(32_000);
		expect(voiceRate(1, wish({ voice: 32 }), true)).toBe(32_000);
	});

	it('wird nie besser, wenn mehr zusehen', () => {
		for (const kind of ['camera', 'screen'] as const)
			for (let watchers = 1; watchers < 7; watchers++) {
				const [fewer, more] = [watchers, watchers + 1].map((n) => qualityOf(kind, n, wish(), full));
				expect(more.maxBitrate).toBeLessThanOrEqual(fewer.maxBitrate);
				expect(more.scaleResolutionDownBy).toBeGreaterThanOrEqual(fewer.scaleResolutionDownBy);
			}
	});

	it('bietet das Teilen nur an, wo es geht', () => {
		const device = (userAgent: string, able: boolean, maxTouchPoints = 0) => vi.stubGlobal('navigator', { userAgent, maxTouchPoints, mediaDevices: able ? { getDisplayMedia() {} } : {} });
		device('Macintosh', true);
		expect(canShare()).toBe(true);
		device('Windows NT 10.0', true, 10);
		expect(canShare()).toBe(true);
		device('Macintosh', false);
		expect(canShare()).toBe(false);
		device('iPhone', true, 5);
		expect(canShare()).toBe(false);
		device('Macintosh', true, 5);
		expect(canShare()).toBe(false);
		device('Linux; Android 16', true);
		expect(canShare()).toBe(false);
	});

	it('nimmt VP9 für den Bildschirm, wo es das gibt', () => {
		const way = { setCodecPreferences: vi.fn() };
		const able = (...names: string[]) => vi.stubGlobal('RTCRtpReceiver', { getCapabilities: () => ({ codecs: names.map((n) => ({ mimeType: `video/${n}` })) }) });
		able('VP8', 'rtx', 'VP9', 'H264');
		preferVp9(way as unknown as RTCRtpTransceiver);
		expect(way.setCodecPreferences.mock.calls[0][0].map((c: { mimeType: string }) => c.mimeType)).toEqual(['video/VP9', 'video/VP8', 'video/rtx', 'video/H264']);
		able('H264');
		preferVp9(way as unknown as RTCRtpTransceiver);
		preferVp9({} as RTCRtpTransceiver);
		expect(way.setCodecPreferences).toHaveBeenCalledOnce();
	});

	it('schweigt, wenn jemand die Auswahl schließt', () => {
		const refused = Object.assign(new Error(), { name: 'NotAllowedError' });
		expect(pictureProblem('screen', refused)).toBeNull();
		expect(pictureProblem('camera', refused)).toContain('Einstellungen');
		expect(pictureProblem('camera', Object.assign(new Error(), { name: 'NotFoundError' }))).toContain('Keine Kamera');
	});
});
