import { VoiceSession } from './session.js';

const byId = id => document.getElementById(id);
const consent = byId('consent'), output = byId('output'), status = byId('state');
const messages = {
    ready: 'Ready for a test tone.', waiting: 'Waiting for the local echo…',
    interrupted: 'Interrupted. The previous turn was discarded.',
    withdrawn: 'Consent withdrawn. The assistant track has stopped.',
    handoff: 'Assistant detached. Continue in the human room. No agent has been called.',
    expired: 'Session expired or suspended. Grant fresh consent to start again.',
    budget: 'Turn limit reached. The assistant track has stopped.',
    timeout: 'The adapter timed out. Human communication remains available.',
    unavailable: 'Audio unavailable. Check browser audio permission and try again.',
    'invalid-audio': 'Invalid audio. The session was stopped.'
};
let session, context, generation = 0;

function finish(reason) {
    const active = session;
    session = null;
    generation++;
    active?.close(reason);
    output.pause();
    output.srcObject = null;
    if (context) context.close().catch(() => {});
    context = null;
    byId('controls').disabled = true;
    consent.checked = false;
    consent.disabled = false;
    byId('join').disabled = true;
    status.textContent = messages[reason];
}

function echo(buffer, signal) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(buffer), byId('slow').checked ? 4500 : 600);
        signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new DOMException('Cancelled', 'AbortError'));
        }, { once: true });
    });
}

async function join() {
    if (!consent.checked || context || document.hidden) return;
    const version = ++generation;
    consent.disabled = true;
    byId('join').disabled = true;
    byId('controls').disabled = false;
    try {
        context = new AudioContext();
        await context.resume();
        if (version !== generation) return;
        session = new VoiceSession({
            context, consent: consent.checked, respond: echo,
            notify(event, millis) {
                if (version !== generation) return;
                if (event === 'playing') status.textContent = 'Echo started · local adapter ' + millis + ' ms';
                else if (['ready', 'waiting', 'interrupted'].includes(event)) status.textContent = messages[event];
                else finish(event);
            },
        });
        output.srcObject = session.output;
        await output.play();
        if (version === generation) status.textContent = messages.ready;
    } catch {
        if (version === generation) finish('unavailable');
    }
}

function tone() {
    if (!session) return;
    const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const pcm = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) {
        const seconds = i / context.sampleRate;
        const envelope = Math.min(1, seconds * 30, (2 - seconds) * 30);
        pcm[i] = 0.06 * envelope * Math.sin(2 * Math.PI * 440 * seconds);
    }
    session.submit(buffer);
}

consent.onchange = () => { byId('join').disabled = !consent.checked; };
byId('join').onclick = join;
byId('tone').onclick = tone;
byId('interrupt').onclick = () => session?.interrupt();
byId('withdraw').onclick = () => finish('withdrawn');
byId('handoff').onclick = () => finish('handoff');
document.addEventListener('visibilitychange', () => { if (context && document.hidden) finish('withdrawn'); });
window.addEventListener('pagehide', () => finish('withdrawn'));
