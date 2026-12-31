// Audio-only WHIP/WHEP for the dedicated support room. The host passes
// finite stream grants and a cancellation signal, never an account session.
export async function audioLeg(grant, track, signal, onFailure) {
    signal.throwIfAborted();
    const endpoint = new URL(grant.url);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash ||
        !grant.token || !Number.isSafeInteger(grant.connectBefore) || grant.connectBefore * 1000 <= Date.now() ||
        (track && (track.kind !== 'audio' || track.readyState !== 'live'))) {
        throw new Error('Invalid audio leg.');
    }
    const pc = new RTCPeerConnection();
    const headers = { Authorization:'Bearer ' + grant.token };
    const budget = Math.min(10000, grant.connectBefore * 1000 - Date.now());
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, budget))]);
    let resource, closed = false;
    function close() {
        if (!closed) {
            closed = true;
            signal.removeEventListener('abort', close);
            pc.onconnectionstatechange = null;
            pc.close();
        }
        if (resource) {
            const location = resource;
            resource = null;
            fetch(location, { method:'DELETE', headers, signal:AbortSignal.timeout(3000),
                credentials:'omit', redirect:'error', cache:'no-store' }).catch(() => {});
        }
    }
    signal.addEventListener('abort', close, { once:true });
    pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
            close(); onFailure();
        }
    };
    try {
        // WHIP requires a named stream. Associate only the approved track.
        const transceiver = track
            ? pc.addTransceiver(track, { direction:'sendonly', streams:[new MediaStream([track])] })
            : pc.addTransceiver('audio', { direction:'recvonly' });
        await pc.setLocalDescription(await pc.createOffer());
        deadline.throwIfAborted();
        if (pc.iceGatheringState !== 'complete') {
            await new Promise((resolve, reject) => {
                pc.onicegatheringstatechange = () => {
                    if (pc.iceGatheringState === 'complete') resolve();
                };
                deadline.addEventListener('abort', () => reject(deadline.reason), { once:true });
            });
        }
        const response = await fetch(endpoint, { method:'POST', headers:{ ...headers, 'Content-Type':'application/sdp' },
            body:pc.localDescription.sdp, signal:deadline, credentials:'omit', redirect:'error', cache:'no-store' });
        const path = response.headers.get('Location');
        if (!response.ok || !path) throw new Error('Audio session rejected.');
        const target = new URL(path, endpoint);
        if (target.origin !== endpoint.origin || target.username || target.password || target.hash ||
            target.search || !target.pathname.startsWith(endpoint.pathname + '/') ||
            !/^[0-9a-f-]{36}$/.test(target.pathname.slice(endpoint.pathname.length + 1))) throw new Error('Invalid media location.');
        resource = target.href;
        const tag = response.headers.get('ETag');
        if (tag) headers['If-Match'] = tag;
        if ((response.headers.get('Content-Type') || '').split(';')[0].trim() !== 'application/sdp' ||
            Number(response.headers.get('Content-Length')) > 1048576) throw new Error('Invalid media response.');
        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8', { fatal:true });
        let answer = '', size = 0;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.length;
            if (size > 1048576) {
                await reader.cancel();
                throw new Error('Audio answer too large.');
            }
            answer += decoder.decode(value, { stream:true });
        }
        answer += decoder.decode();
        if (!answer || answer.length > 1048576) throw new Error('Invalid audio answer.');
        deadline.throwIfAborted();
        await pc.setRemoteDescription({ type:'answer', sdp:answer });
        deadline.throwIfAborted();
        const audio = track || transceiver.receiver.track;
        if (audio.kind !== 'audio' || pc.getTransceivers().length !== 1 ||
            transceiver.currentDirection !== (track ? 'sendonly' : 'recvonly')) throw new Error('Unexpected tracks.');
        audio.addEventListener('ended', () => { if (!closed) onFailure(); }, { once:true });
        return { track:audio, close };
    } catch (error) {
        close();
        throw error;
    }
}
