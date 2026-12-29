import { useEffect, useRef } from 'react';
import type { WorldStage } from '$lib/weather/world/stage';
import { ShowPainter } from './showPainter';
import css from './NatureShow.module.css';

interface Props {
  stage: WorldStage;
  /** A large chart is open: draw less often and more coarsely */
  economy?: boolean;
}

/**
 * Nature show matching the weather: it stays fixed in view behind the content, and scrolling is the
 * camera move. Behind cards it is dimmed, in the outlooks it shines.
 */
export function NatureShow({ stage, economy = false }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const painter = useRef<ShowPainter | null>(null);

  useEffect(() => {
    // The canvas is created along with the painter: cleanup releases the graphics memory,
    // and the same canvas cannot be drawn on a second time
    const canvas = document.createElement('canvas');
    canvas.className = css['ns-canvas'];
    box.current!.append(canvas);
    const created = new ShowPainter(canvas, stage, (ready) => canvas.classList.toggle(css['ns-ready'], ready));
    painter.current = created;
    return () => {
      painter.current = null;
      created.destroy();
      canvas.remove();
    };
  }, [stage]);

  useEffect(() => {
    painter.current?.setEconomy(economy);
  }, [stage, economy]);

  return <div className={css.ns} aria-hidden="true" ref={box} />;
}
