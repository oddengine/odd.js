(function (utils) {
    function sections(sdp) {
        return sdp.trimEnd().split(/\r?\n(?=m=)/).map(function (section) { return section.split(/\r?\n/); });
    }
    function value(lines, prefix) {
        var line = lines.find(function (item) { return item.startsWith(prefix); });
        return line && line.slice(prefix.length);
    }
    function offerFragment(sdp) {
        var parts = sections(sdp), group = value(parts[0], 'a=group:BUNDLE '),
            mid = group && group.split(' ')[0],
            media = parts.find(function (lines) { return mid && value(lines, 'a=mid:') === mid; });
        if (!media) { throw new Error('Missing ICE bundle transport.'); }
        var attributes = media.concat(parts[0]), user = value(attributes, 'a=ice-ufrag:'), pwd = value(attributes, 'a=ice-pwd:');
        if (!user || !pwd) { throw new Error('Missing ICE offer credentials.'); }
        return ['a=ice-ufrag:' + user, 'a=ice-pwd:' + pwd, media[0], 'a=mid:' + mid].concat(
            media.filter(function (line) { return /^a=(candidate:|end-of-candidates$)/.test(line); })).join('\r\n') + '\r\n';
    }
    function answerSdp(previous, fragment) {
        var parts = sections(previous), lines = fragment.trimEnd().split(/\r?\n/),
            mid = value(lines, 'a=mid:'), user = value(lines, 'a=ice-ufrag:'), pwd = value(lines, 'a=ice-pwd:'),
            group = value(parts[0], 'a=group:BUNDLE '), found = false;
        if (!group || mid !== group.split(' ')[0] || !user || !pwd ||
            !/^[A-Za-z0-9+/]{4,256}$/.test(user) || !/^[A-Za-z0-9+/]{22,256}$/.test(pwd)) {
            throw new Error('Invalid ICE answer credentials.');
        }
        var candidates = lines.filter(function (line) { return /^a=(candidate:|end-of-candidates$)/.test(line); });
        var answer = parts.map(function (part, index) {
            var tagged = index > 0 && value(part, 'a=mid:') === mid;
            var updated = part.filter(function (line) {
                return !/^a=(candidate:|end-of-candidates$|ice-ufrag:|ice-pwd:)/.test(line);
            }).map(function (line) {
                return line.replace(/^(o=\S+ \d+ )(\d+)/, function (_, prefix, version) {
                    return prefix + (BigInt(version) + BigInt(1)).toString();
                });
            });
            if (index === 0) { updated.push('a=ice-ufrag:' + user, 'a=ice-pwd:' + pwd); }
            if (tagged) { found = true; updated = updated.concat(candidates); }
            return updated.join('\r\n');
        });
        if (!found) { throw new Error('Unknown ICE bundle MID.'); }
        return answer.join('\r\n') + '\r\n';
    }

    // One outage owns at most two HTTP exchanges and one pending local offer.
    // The same offer can be replayed when the first PATCH response was lost.
    utils.IceRecovery = function (pc, hooks) {
        var timer, started, attempts = 0, active = false, closed = false, offer, previous;
        function emit(outcome) {
            var metrics = { attempts: attempts, durationMs: Math.round(performance.now() - started) };
            if (outcome !== undefined) { metrics.outcome = outcome; }
            hooks.observe(metrics);
        }
        function finish(success) {
            clearTimeout(timer);
            if (started !== undefined) { emit(success ? 0 : 1); }
            started = undefined; attempts = 0; offer = previous = undefined;
            if (!success && !closed) { hooks.failed(); }
        }
        function healthy() {
            return pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed';
        }
        async function attempt() {
            if (closed || active || started === undefined) { return; }
            if (!offer && healthy()) { finish(true); return; }
            if (performance.now() - started >= 22000 || attempts >= 2) { finish(false); return; }
            if (!hooks.available() || (!offer && pc.signalingState !== 'stable')) {
                timer = setTimeout(attempt, 250); return;
            }
            active = true;
            attempts++;
            emit();
            try {
                if (!offer) {
                    hooks.begin();
                    previous = pc.remoteDescription.sdp;
                    var next = await pc.createOffer({ iceRestart: true });
                    if (closed) { return; }
                    await pc.setLocalDescription(next);
                    if (closed) { return; }
                    offer = offerFragment(pc.localDescription.sdp);
                }
                var result = await hooks.patch(offer);
                if (closed) { return; }
                if (result.status !== 200 || !/^"[^"]+"$/.test(result.etag || '') ||
                    (result.type || '').split(';')[0].trim() !== 'application/trickle-ice-sdpfrag') {
                    throw new Error('ICE restart response is incomplete.');
                }
                await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp(previous, result.body) });
                if (closed) { return; }
                hooks.commit(result.etag);
                offer = previous = undefined;
            } catch (_) {
                // Retry this generation while its local offer remains outstanding.
            } finally {
                active = false;
                if (!closed) {
                    hooks.flush();
                    if (!offer && healthy() && pc.signalingState === 'stable') { finish(true); }
                    else { timer = setTimeout(attempt, offer ? 1000 : 4500); }
                }
            }
        }
        this.busy = function () { return active || !!offer; };
        this.changed = function () {
            if (closed) { return; }
            if (healthy()) {
                if (!active && !offer && started !== undefined) { finish(true); }
            } else if ((pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed') && started === undefined) {
                started = performance.now();
                timer = setTimeout(attempt, pc.iceConnectionState === 'failed' ? 0 : 1800);
            }
        };
        this.close = function () { closed = true; clearTimeout(timer); };
    };
})(JambuKit.utils);
