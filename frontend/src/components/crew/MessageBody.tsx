import type { ReactNode } from 'react';
import { isEmojiOnly, mentionsName, parseBody, type Span } from '$lib/crew/format';

function Spans({ spans, me }: { spans: Span[]; me: string }) {
	return spans.map((span, i) => {
		switch (span.t) {
			case 'text':
				return span.text;
			case 'code':
				return <code key={i}>{span.text}</code>;
			case 'link':
				return (
					<a key={i} href={span.href} target="_blank" rel="noopener noreferrer nofollow">
						{span.text}
					</a>
				);
			case 'mention':
				return (
					<span key={i} className="cw-at" data-me={mentionsName(span.text, me) || undefined}>
						{span.text}
					</span>
				);
			case 'bold':
				return (
					<strong key={i}>
						<Spans spans={span.spans} me={me} />
					</strong>
				);
			case 'italic':
				return (
					<em key={i}>
						<Spans spans={span.spans} me={me} />
					</em>
				);
			case 'strike':
				return (
					<s key={i}>
						<Spans spans={span.spans} me={me} />
					</s>
				);
		}
	});
}

const Lines = ({ lines, me }: { lines: Span[][]; me: string }) =>
	lines.map((spans, i) => (
		<span key={i}>
			{i > 0 && '\n'}
			<Spans spans={spans} me={me} />
		</span>
	));

/** `writing`: an agent is still at it, more text follows. `stamp` stands behind the last word, if there is room for it on its line. */
export function MessageBody({ body, me, writing = false, stamp }: { body: string; me: string; writing?: boolean; stamp?: ReactNode }) {
	const blocks = parseBody(body, writing);
	const last = blocks.length - 1;
	return (
		<div className="cw-text" data-emoji={isEmojiOnly(body) || undefined} data-writing={writing || undefined}>
			{blocks.map((block, i) => {
				switch (block.t) {
					case 'code':
						return <pre key={i}>{block.text}</pre>;
					case 'rule':
						return <hr key={i} />;
					case 'heading':
						return (
							<p key={i} className="cw-heading">
								<Spans spans={block.spans} me={me} />
							</p>
						);
					case 'list':
						return (
							<ul key={i}>
								{block.items.map((item, n) => (
									<li key={n} style={{ marginLeft: `${item.depth * 1.125}rem` }}>
										<span className="cw-mark">{item.mark}</span>
										<span>
											<Spans spans={item.spans} me={me} />
										</span>
									</li>
								))}
							</ul>
						);
					case 'quote':
						return (
							<blockquote key={i}>
								<Lines lines={block.lines} me={me} />
							</blockquote>
						);
					case 'text':
						return (
							<div key={i}>
								<Lines lines={block.lines} me={me} />
								{i === last && stamp}
							</div>
						);
				}
			})}
			{stamp && blocks[last]?.t !== 'text' && <div className="flow-root">{stamp}</div>}
		</div>
	);
}
