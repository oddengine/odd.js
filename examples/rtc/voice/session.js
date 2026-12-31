// One instance owns only the assistant's output. It never owns the human call.
// The caller must check consent and source authorization before providing PCM.
export class VoiceSession {
    #context;
    #adapter;
    #notify;
    #deadline;
    #turn;
    #playing;
    #destination;
    #closed = false;
    #budget;
    #expires;
    #timer;
    #timeout;

    constructor({ context, consent, respond, notify, lifetime = 60000, timeout = 3000, turns = 10 }) {
        if (consent !== true || context.state !== 'running' || typeof respond !== 'function' || typeof notify !== 'function' ||
            !Number.isInteger(turns) || turns < 1 || turns > 100 ||
            !Number.isInteger(lifetime) || lifetime < 1 || lifetime > 300000 ||
            !Number.isInteger(timeout) || timeout < 1 || timeout > 10000) {
            throw new TypeError('Consent, a running audio context and bounded session settings are required.');
        }
        this.#context = context;
        this.#adapter = respond;
        this.#notify = notify;
        this.#budget = turns;
        this.#timeout = timeout;
        this.#expires = performance.now() + lifetime;
        this.#destination = context.createMediaStreamDestination();
        this.#timer = setTimeout(() => this.close('expired'), lifetime);
    }

    get output() { return this.#closed ? null : this.#destination.stream; }

    #usable() {
        if (this.#closed) return false;
        if (performance.now() >= this.#expires || this.#context.state !== 'running') {
            this.close('expired');
            return false;
        }
        return true;
    }

    // AudioBuffer is mono PCM. A reply never reads from another call or URL.
    #valid(buffer) {
        return buffer instanceof AudioBuffer && buffer.numberOfChannels === 1 &&
            buffer.sampleRate === this.#context.sampleRate && buffer.duration > 0 && buffer.duration <= 5;
    }

    async submit(input) {
        if (!this.#usable()) return;
        if (!this.#valid(input)) return this.close('invalid-audio');
        if (!this.#budget) return this.close('budget');
        this.#silence();
        this.#budget--;
        const turn = new AbortController();
        const started = performance.now();
        this.#turn = turn;
        this.#deadline = setTimeout(() => this.close('timeout'), this.#timeout);
        try {
            this.#notify('waiting');
            if (this.#turn !== turn) return;
            const reply = await this.#adapter(input, turn.signal);
            if (this.#turn !== turn || !this.#usable()) return;
            clearTimeout(this.#deadline);
            const elapsed = performance.now() - started;
            if (elapsed >= this.#timeout) return this.close('timeout');
            if (!this.#valid(reply)) return this.close('invalid-audio');
            const source = this.#context.createBufferSource();
            source.buffer = reply;
            source.connect(this.#destination);
            source.onended = () => {
                if (this.#turn !== turn) return;
                this.#silence();
                if (!this.#budget) this.close('budget');
                else this.#notify('ready');
            };
            source.start();
            this.#playing = source;
            this.#notify('playing', Math.round(elapsed));
        } catch {
            if (this.#turn === turn) this.close('unavailable');
        }
    }

    #silence() {
        clearTimeout(this.#deadline);
        const old = this.#turn;
        this.#turn = null;
        if (this.#playing) {
            this.#playing.onended = null;
            this.#playing.disconnect();
            this.#playing.stop();
            this.#playing = null;
        }
        old?.abort();
    }

    interrupt() {
        if (!this.#usable()) return;
        this.#silence();
        if (!this.#budget) this.close('budget');
        else this.#notify('interrupted');
    }

    close(reason = 'withdrawn') {
        if (this.#closed) return;
        this.#closed = true;
        clearTimeout(this.#timer);
        this.#silence();
        for (const track of this.#destination.stream.getTracks()) track.stop();
        this.#destination.disconnect();
        this.#adapter = null;
        this.#notify(reason);
    }
}
