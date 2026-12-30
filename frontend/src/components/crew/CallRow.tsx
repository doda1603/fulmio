import { t } from '@lingui/core/macro';
import { callDetails, callWords } from '$lib/crew/calls';
import { clockOf } from '$lib/crew/time';
import type { CallLine, CrewMessage } from '$lib/crew/types';
import { Icon } from '../ui/Icon';
import { useCall, useCrew } from './context';

interface Props {
	message: CrewMessage;
	call: CallLine;
	/** Between two people */
	pair: boolean;
	readOnly: boolean;
}

/** A conversation that is over: whether somebody came, and how long it took. */
export function CallRow({ message, call, pair, readOnly }: Props) {
	const { me, call: line } = useCrew();
	const { channel } = useCall();
	const mine = message.author_id === me.id;
	const { title, note, missed } = callWords(call, mine, pair);
	const sign = <Icon name={!pair ? 'speaker-high' : missed || (mine && !call.answered) ? 'phone-x' : mine ? 'phone-outgoing' : 'phone-incoming'} className="h-5 w-5" />;
	const row = { 'data-row': message.client_id, 'data-id': message.id, 'data-head': '', tabIndex: -1 };

	if (!pair) {
		return (
			<article className="cw-row" {...row} aria-label={title}>
				<span className="cw-called-sign">{sign}</span>
				<div className="min-w-0 self-center">
					<p className="cw-called">
						<b>{title}</b>
						<span>{note}</span>
					</p>
					<p className="cw-called-note">{callDetails(call, me.id)}</p>
				</div>
			</article>
		);
	}

	return (
		<article className="cw-row" data-pair="" data-own={mine || undefined} {...row} aria-label={title}>
			<div className="cw-said">
				<div className="cw-bubble cw-called-bubble">
					<span className="cw-called-sign" data-missed={missed || undefined}>
						{sign}
					</span>
					<div className="min-w-0">
						<p className="font-semibold">{title}</p>
						{note && <p className="cw-called-note">{note}</p>}
						{missed && !readOnly && (
							<button type="button" className="cw-called-back" disabled={channel === message.channel_id} onClick={() => void line.join(message.channel_id)}>
								{t`Zurückrufen`}
							</button>
						)}
					</div>
					<time className="cw-called-time" dateTime={call.started_at}>
						{clockOf(call.started_at)}
					</time>
				</div>
			</div>
		</article>
	);
}
