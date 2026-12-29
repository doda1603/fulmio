import type { WorldStage } from '../../../lib/weather/world/stage';

/**
 * Tells the landscape where the header is on the page: `sky` ends at the waterline,
 * `root` at the bottom edge of the picture. Measured against `[data-weather-page]`.
 */
export function measureStage(
  root: HTMLElement,
  sky: HTMLElement,
  stage: WorldStage,
  onOrigin?: (origin: { x: number; y: number }) => void,
): () => void {
  const page = root.closest<HTMLElement>('[data-weather-page]') ?? document.body;

  const measure = () => {
    const frame = page.getBoundingClientRect();
    const box = root.getBoundingClientRect();
    const top = Math.round(box.top - frame.top);
    root.style.setProperty('--wh-top', `${top}px`);
    stage.update({
      headroom: top,
      horizon: Math.round(sky.getBoundingClientRect().bottom - frame.top),
      height: Math.round(root.getBoundingClientRect().bottom - frame.top),
    });
    onOrigin?.({ x: box.left - frame.left, y: box.top - frame.top });
  };

  measure();
  // The header line above can grow (notice, place dots), so the page frame is observed too
  const observer = new ResizeObserver(measure);
  observer.observe(root);
  observer.observe(page);
  return () => observer.disconnect();
}
