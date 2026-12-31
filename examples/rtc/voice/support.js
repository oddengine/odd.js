import { supportRoom } from './broker.js';
import { audioLeg } from './audio-leg.js';
import { joinAssistant } from './assistant.js';

// Trusted integration example. Keep both account adapters on the customer
// side. Never bundle them in a visitor page or pass them to the model.
// Use a separate audio-only room and two dedicated identities. Abort on consent
// withdrawal, source change, sign-out or disconnect. For an in-memory echo use
// respond: async (buffer, cancel) => { cancel.throwIfAborted(); return buffer; }
// Replies must be mono at the context rate and at most five seconds long.
// receive(track, signal) plays the remote track and stops playback on abort.
// Resolve admitHuman only when the person has joined. On uncertain cleanup,
// retry error.retryClose() or bridge.close() on the same broker.
export async function connectSupport({ room, caller, assistant, allowedOrigins, context, track,
    consent, signal, respond, notify, receive, admitHuman }) {
    signal.throwIfAborted();
    if (consent !== true || track.kind !== 'audio' || track.readyState !== 'live' || context.state !== 'running' ||
        typeof receive !== 'function' || typeof admitHuman !== 'function' || typeof respond !== 'function') {
        throw new Error('An active, consenting audio call is required.');
    }
    const broker = supportRoom({ room, caller, assistant, allowedOrigins, notify });
    // Only the clone is owned by the assistant path.
    const source = track.clone();
    const stop = () => broker.end('withdrawn').catch(() => {});
    signal.addEventListener('abort', stop, { once:true });
    track.addEventListener('ended', stop, { once:true });
    broker.signal.addEventListener('abort', () => {
        source.stop();
        signal.removeEventListener('abort', stop);
        track.removeEventListener('ended', stop);
    }, { once:true });
    try {
        const { publish } = await broker.begin(consent);
        const failed = () => broker.end('unavailable').catch(() => {});
        await audioLeg(publish, source, broker.signal, failed);
        const grants = await broker.connect();
        const agent = await joinAssistant({ grants, context, consent, signal:broker.signal,
            respond, notify, revoke:broker.end });
        const playback = await audioLeg(await broker.listen(), null, broker.signal, failed);
        broker.signal.throwIfAborted();
        await receive(playback.track, broker.signal);
        broker.signal.throwIfAborted();
        let transfer;
        function handoff() {
            if (!transfer) {
                // Disconnect locally first. An independent human call must
                // still be possible while server cleanup awaits confirmation.
                const ended = broker.end('handoff');
                ended.catch(() => {});
                transfer = Promise.resolve().then(admitHuman).then(() => notify('human-connected'),
                    error => { transfer = null; notify('human-unavailable'); throw error; });
            }
            return transfer;
        }
        return { interrupt:agent.interrupt, close:broker.end, handoff };
    } catch (error) {
        try {
            await broker.end('unavailable');
        } catch (cleanupError) {
            cleanupError.retryClose = broker.end;
            throw cleanupError;
        }
        throw error;
    }
}
