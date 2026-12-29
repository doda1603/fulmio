import { showFor, SHOWS, showText } from '$lib/weather/world/shows';
import { useStage, type StageWeather, type WorldStage } from '$lib/weather/world/stage';
import css from './NatureOutlook.module.css';

interface Props {
  stage: WorldStage;
  /** Name of the show and a sentence about it */
  caption?: boolean;
  /** Last outlook, reaches down to the footer */
  finale?: boolean;
}

/** Open outlook between the cards: here the nature show shines at full brightness */
export function NatureOutlook({ stage, caption = false, finale = false }: Props) {
  const failed = useStage(stage, (s) => s.showFailed);
  if (failed) return null;

  return (
    <div
      className={`${css.no} ${finale ? css['no-finale'] : ''}`}
      data-finale={finale ? '' : undefined}
      ref={(node) => {
        if (!node) return;
        stage.outlooks.add(node);
        return () => void stage.outlooks.delete(node);
      }}
    >
      {caption && <Caption stage={stage} />}
    </div>
  );
}

const showOf = ({ moment, place, time }: StageWeather) => showFor(moment, place, time);

function Caption({ stage }: { stage: WorldStage }) {
  const title = useStage(stage, ({ weather }) => weather && SHOWS[showOf(weather)].title);
  const text = useStage(stage, ({ weather }) => weather && showText(showOf(weather), weather.moment.sunElevation));
  if (title === null) return null;

  return (
    <figure className={css['no-caption']}>
      <p className={css['no-title']}>{title}</p>
      <figcaption className={css['no-text']}>{text}</figcaption>
    </figure>
  );
}
