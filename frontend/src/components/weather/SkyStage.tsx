import type { CSSProperties } from 'react';
import { moonLitPath, SKY_CLOUD_RGB, SKY_SCENE_KEYS, skyGradient, type CelestialPosition, type SkyScene } from '$lib/weather/skyScene';
import { SKY_CLOUDS_FAR, SKY_CLOUDS_NEAR, SKY_STARS, skyParts, type SkyCloud, type SkyOrb } from '$lib/weather/skyStage';
import './skyStage.css';

interface Props {
	scene: SkyScene;
	/** sun or moon at the time of the scene */
	celestial: CelestialPosition;
	moon: { illumination: number; waxing: boolean };
	/**
	 * window: fills the dashboard hero, where sun and moon are only a soft glow.
	 * panel: large area with a free top right corner (sign-in), sun and moon as a
	 * disc; the caller sets the arc via --x0, --x1, --peak, --base and --orb.
	 * The weather page itself shows the landscape instead of this sky (weather/world/).
	 */
	variant?: 'window' | 'panel';
}

export function SkyStage({ scene, celestial, moon, variant = 'window' }: Props) {
	const parts = skyParts(scene, celestial);
	const moonLit = moonLitPath(moon.illumination, moon.waxing);

	return (
		<div className={`sky-stage sky-${variant}`} aria-hidden="true">
			<div className="sky-body">
				{/* One layer per scene: on a change, the sky cross-fades softly */}
				{SKY_SCENE_KEYS.map((key) => (
					<div key={key} className="sky-layer" style={{ background: skyGradient(key, variant === 'panel' ? 180 : 165), opacity: scene.key === key ? 1 : 0 }} />
				))}

				<div className="sky-horizon" style={{ opacity: parts.horizon }} />

				<div className="sky-fade" style={{ opacity: scene.stars }}>
					{SKY_STARS.map((star, i) => (
						<span
							key={i}
							className="sky-star"
							style={{
								left: `${star.x}%`,
								top: `${star.y}%`,
								width: star.size,
								height: star.size,
								animationDelay: `-${star.delay}s`,
								animationDuration: `${star.duration}s`
							}}
						/>
					))}
					{scene.stars > 0.6 && <span className="sky-meteor" />}
				</div>

				<div className="sky-rainbow" style={{ opacity: scene.rainbow ? 1 : 0 }} />

				<div className="sky-orb" style={orbStyle(parts.sun)}>
					<span className="sky-sun-bloom" />
					<span className="sky-sun-rays" />
					<span className="sky-sun" style={{ '--warm': parts.sun.warmth } as CSSProperties} />
				</div>

				<div className="sky-orb" style={orbStyle(parts.moon)}>
					<span className="sky-moon-bloom" />
					<svg className="sky-moon" viewBox="0 0 32 32">
						<circle cx="16" cy="16" r="13" fill="rgb(226 232 255 / 0.16)" />
						{moonLit && <path d={moonLit} fill="#f4f1de" />}
					</svg>
				</div>

				<Clouds clouds={SKY_CLOUDS_FAR} rgb={SKY_CLOUD_RGB[scene.key]} opacity={parts.farClouds} />
				<Clouds clouds={SKY_CLOUDS_NEAR} rgb={SKY_CLOUD_RGB[scene.key]} opacity={parts.nearClouds} />
			</div>
		</div>
	);
}

function orbStyle({ progress, altitude, opacity }: SkyOrb) {
	return { '--p': progress, '--alt': altitude, opacity } as CSSProperties;
}

function Clouds({ clouds, rgb, opacity }: { clouds: readonly SkyCloud[]; rgb: string; opacity: number }) {
	return (
		<div className="sky-fade" style={{ '--cloud': rgb, opacity } as CSSProperties}>
			{clouds.map((cloud, i) => (
				<span
					key={i}
					className="sky-cloud"
					style={
						{
							left: `${cloud.x}%`,
							top: `${cloud.y}%`,
							width: `${cloud.w}%`,
							'--scale': cloud.scale,
							'--alpha': cloud.alpha,
							animationDuration: `${cloud.duration}s`
						} as CSSProperties
					}
				/>
			))}
		</div>
	);
}
