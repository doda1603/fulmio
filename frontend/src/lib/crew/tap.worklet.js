// Hands the samples of the microphone on in pieces of 2048. Runs beside the page, so it does not stutter.
registerProcessor(
	'crew-tap',
	class extends AudioWorkletProcessor {
		constructor() {
			super();
			this.piece = new Float32Array(2048);
			this.at = 0;
		}
		process([input]) {
			const samples = input[0];
			if (samples) {
				this.piece.set(samples, this.at);
				this.at += samples.length;
				if (this.at >= this.piece.length) {
					this.port.postMessage(this.piece);
					this.piece = new Float32Array(2048);
					this.at = 0;
				}
			}
			return true;
		}
	}
);
