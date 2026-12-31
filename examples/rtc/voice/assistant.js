import { VoiceSession } from './session.js';
import { audioLeg } from './audio-leg.js';

// The host supplies its own approved adapter. This module never connects
// to a model provider or obtains a microphone.
export async function joinAssistant({ grants, context, consent, signal, respond, notify, revoke }) {
    const remaining = grants.expiresAt - Date.now();
    signal.throwIfAborted();
    if (consent !== true || remaining <= 0 || remaining > 60000 || grants.play.streamId === grants.publish.streamId ||
        typeof revoke !== 'function') throw new Error('A fresh, scoped audio grant is required.');
    const controller = new AbortController();
    let session, input, capture, closed = false;
    function close(reason = 'withdrawn') {
        if (closed) return;
        closed = true;
        signal.removeEventListener('abort', cancel);
        controller.abort();
        input?.disconnect();
        if (capture) {
            capture.port.onmessage = null;
            capture.port.postMessage('stop');
            capture.disconnect();
        }
        Promise.resolve().then(() => revoke(reason)).then(
            () => notify('revoked'), () => notify('revocation-pending'));
        session?.close(reason);
    }
    function cancel() { close('withdrawn'); }
    function unavailable() { close('unavailable'); }
    signal.addEventListener('abort', cancel, { once:true });
    try {
        session = new VoiceSession({
            context, consent, respond, lifetime:remaining,
            notify(event, latency) {
                if (!['ready', 'playing', 'waiting', 'interrupted'].includes(event)) close(event);
                notify(event, latency);
            },
        });
        const media = await audioLeg(grants.play, null, controller.signal, unavailable);
        await audioLeg(grants.publish, session.output.getAudioTracks()[0], controller.signal, unavailable);
        await context.audioWorklet.addModule(new URL('./speech.js', import.meta.url));
        controller.signal.throwIfAborted();
        input = context.createMediaStreamSource(new MediaStream([media.track]));
        capture = new AudioWorkletNode(context, 'odd-speech', { numberOfOutputs:0, channelCount:1, channelCountMode:'explicit' });
        capture.onprocessorerror = unavailable;
        let epoch = 0;
        capture.port.onmessage = ({ data:message }) => {
            if (closed || message.epoch !== epoch) return;
            const data = message.data;
            if (data === 'start') {
                session.interrupt();
            } else if (data instanceof Float32Array && data.length > 0 && data.length <= context.sampleRate * 5) {
                const audio = context.createBuffer(1, data.length, context.sampleRate);
                audio.copyToChannel(data, 0);
                data.fill(0);
                session.submit(audio);
            }
        };
        input.connect(capture);
        notify('listening');
        function interrupt() {
            if (closed) return;
            capture.port.postMessage(++epoch);
            session.interrupt();
        }
        return { interrupt, close, handoff:() => close('handoff') };
    } catch (error) {
        unavailable();
        throw error;
    }
}
