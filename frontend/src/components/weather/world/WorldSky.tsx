import { useLayoutEffect, useRef } from 'react';
import type { WorldStage } from '$lib/weather/world/stage';
import css from './WorldSky.module.css';

/**
 * Stage without the large header: loading, error and empty states simply place their content
 * over the landscape. The dimensions are set in CSS and only measured here.
 */
export function WorldSky({ stage }: { stage: WorldStage }) {
  const sky = useRef<HTMLDivElement>(null);
  const floor = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const [skyEl, floorEl] = [sky.current!, floor.current!];
    const measure = () =>
      stage.update({ headroom: 96, horizon: skyEl.offsetHeight, height: floorEl.offsetHeight, orb: null });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(skyEl);
    observer.observe(floorEl);
    return () => observer.disconnect();
  }, [stage]);

  return (
    <div className={css.ws} aria-hidden="true">
      <div className={css['ws-floor']} ref={floor} />
      <div className={css['ws-sky']} ref={sky} />
    </div>
  );
}
