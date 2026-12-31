// Run on the trusted customer side. The two account clients already have
// independent sessions. Never serialize these clients to a media worker.
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);

export function supportRoom({ room, caller, assistant, allowedOrigins, notify }) {
    if (!uuid(room) || !uuid(caller.userId) || !uuid(assistant.userId) || assistant.userId === caller.userId ||
        typeof notify !== 'function' || !Array.isArray(allowedOrigins) || !allowedOrigins.length) {
        throw new TypeError('A dedicated room, two accounts and trusted media origins are required.');
    }
    const origins = new Set(allowedOrigins);
    for (const origin of origins) {
        const url = new URL(origin);
        if (url.protocol !== 'https:' || url.origin !== origin) throw new Error('Expected exact HTTPS media origins.');
    }
    const input = { account: caller, id: crypto.randomUUID() };
    const output = { account: assistant, id: crypto.randomUUID() };
    const controller = new AbortController();
    const { signal } = controller;
    let state = 'idle', timer, pending, cleanup, expiresAt;

    function check() {
        if (signal.aborted || Date.now() >= expiresAt) throw new Error('Assistant consent ended.');
    }
    async function create(stream) {
        check();
        const body = { id:stream.id, requestId:crypto.randomUUID(), purpose:'audio', audio:true, video:false };
        stream.attempted = true;
        const item = await stream.account.request('/channels/' + room + '/streams', 'POST', body, signal);
        check();
        if (item.id !== stream.id || item.channelId !== room || item.ownerId !== stream.account.userId ||
            item.state !== 'enabled' || item.purpose !== 'audio' || !item.audio || item.video) {
            throw new Error('Unexpected audio resource.');
        }
    }
    async function credentials(account, stream, direction) {
        check();
        const body = { channelId:room, protocol:direction === 'play' ? 'WHEP' : 'WHIP', direction,
            connectionId:crypto.randomUUID(), generation:'1' };
        const value = await account.request('/streams/' + stream.id + '/credentials', 'POST', body, signal);
        check();
        const endpoint = new URL(value.url);
        if (!endpoint.pathname.endsWith('/' + stream.id) || value.streamId !== stream.id || !Number.isSafeInteger(value.connectBefore) || value.connectBefore * 1000 <= Date.now() ||
            !value.token || endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash ||
            !origins.has(endpoint.origin)) throw new Error('Invalid audio grant.');
        return { url:endpoint.href, token:value.token, streamId:stream.id, connectBefore:value.connectBefore };
    }
    function end(reason = 'withdrawn') {
        if (!signal.aborted) {
            state = 'closing';
            clearTimeout(timer);
            controller.abort();
        }
        if (cleanup) return cleanup;
        cleanup = (async () => {
            // Await cancellation of any in-flight creation before closing the
            // two fixed IDs. An uncertain close can be retried by ID.
            await Promise.allSettled([pending]);
            const results = await Promise.allSettled([input, output].map(async stream => {
                if (!stream.attempted) return;
                await stream.account.request('/streams/' + stream.id, 'DELETE', undefined, AbortSignal.timeout(5000));
                stream.attempted = false;
            }));
            if (results.some(item => item.status === 'rejected')) {
                cleanup = null;
                notify('revocation-pending');
                throw new Error('Audio revocation is unconfirmed. Retry end().');
            }
            state = 'closed';
            notify(reason);
        })();
        return cleanup;
    }
    function run(task) {
        pending = task();
        return pending.catch(async error => {
            await end('unavailable');
            throw error;
        });
    }
    return {
        // The host establishes consent from the current authenticated call,
        // not a room identifier or a consent flag provided by the worker.
        begin(consent) {
            if (state !== 'idle' || consent !== true) throw new Error('Fresh consent required.');
            state = 'starting';
            expiresAt = Date.now() + 60000;
            timer = setTimeout(() => end('expired').catch(() => {}), 60000);
            return run(async () => {
                await create(input);
                const publish = await credentials(caller, input, 'publish');
                check();
                state = 'waiting-for-source';
                return { publish, expiresAt };
            });
        },
        // Only the approved source can be subscribed. There is no tool to
        // supply a different stream, room, protocol, identity or direction.
        connect() {
            if (state !== 'waiting-for-source') throw new Error('No pending audio source.');
            state = 'connecting';
            return run(async () => {
                const play = await credentials(assistant, input, 'play');
                await create(output);
                const publish = await credentials(assistant, output, 'publish');
                check();
                state = 'active';
                return { play, publish, expiresAt };
            });
        },
        listen() {
            if (state !== 'active') throw new Error('Assistant is not active.');
            state = 'listening';
            return run(() => credentials(caller, output, 'play'));
        },
        end,
        get signal() { return signal; },
    };
}
