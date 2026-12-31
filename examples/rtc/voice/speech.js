// Local speech segmentation for a short support-room example.
// Start on a voiced frame. Submit after 300 ms of quiet or five seconds.
class Speech extends AudioWorkletProcessor {
    constructor() {
        super();
        this.samples = new Float32Array(sampleRate * 5);
        this.length = 0;
        this.quiet = 0;
        this.epoch = 0;
        this.port.onmessage = ({ data }) => {
            this.samples.fill(0);
            this.length = this.quiet = 0;
            if (data === 'stop') this.stopped = true;
            else this.epoch = data;
        };
    }

    process(inputs) {
        if (this.stopped) return false;
        const frame = inputs[0][0];
        if (!frame) return true;
        let energy = 0;
        for (const value of frame) energy += value * value;
        const voiced = energy > 0.0004 * frame.length;
        if (!this.length) {
            if (!voiced) return true;
            this.port.postMessage({ epoch:this.epoch, data:'start' });
        }
        this.quiet = voiced ? 0 : this.quiet + frame.length;
        const count = Math.min(frame.length, this.samples.length - this.length);
        this.samples.set(frame.subarray(0, count), this.length);
        this.length += count;
        if (this.quiet >= sampleRate * 0.3 || this.length === this.samples.length) {
            const chunk = this.samples.slice(0, this.length);
            this.port.postMessage({ epoch:this.epoch, data:chunk }, [chunk.buffer]);
            this.samples.fill(0, 0, this.length);
            this.length = 0;
            this.quiet = 0;
        }
        return true;
    }
}

registerProcessor('odd-speech', Speech);
