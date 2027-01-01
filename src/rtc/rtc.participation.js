(function (JambuKit) {
    var RTC = JambuKit.RTC,
        UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
        ZERO = '00000000-0000-0000-0000-000000000000';

    function uuid(value) {
        return typeof value === 'string' && UUID.test(value) && value !== ZERO;
    }

    function random(size) {
        var bytes = new Uint8Array(size);
        window.crypto.getRandomValues(bytes);
        return bytes;
    }

    function requestId() {
        var bytes = random(16), text = '';
        bytes[6] = (bytes[6] & 15) | 64;
        bytes[8] = (bytes[8] & 63) | 128;
        for (var i = 0; i < bytes.length; i++) {
            if (i === 4 || i === 6 || i === 8 || i === 10) {
                text += '-';
            }
            text += ('0' + bytes[i].toString(16)).slice(-2);
        }
        return text;
    }

    function endpoint(value, origin) {
        if (typeof value !== 'string' || !value || value.length > 2048) {
            throw { name: 'DataError', message: 'Invalid RTC participation endpoint.' };
        }
        var url = new URL(value, document.baseURI);
        if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
            (origin && url.origin !== origin)) {
            throw { name: 'SecurityError', message: 'RTC participation requires a fixed HTTPS origin.' };
        }
        return url;
    }

    // One controller per RTC instance. No network work occurs in construction,
    // setup or preview. References represent technical streams, not users.
    function Participation(config, timeout, logger) {
        var _this = this,
            _members = new Set(),
            _current,
            _pending,
            _generation = 0,
            _idle = 0,
            _idleTimer,
            _closed = false,
            _limit = config && config.maxSessions !== undefined ? config.maxSessions : 128;

        if (!config || typeof config.credentials !== 'function' || typeof config.route !== 'function' || !Number.isInteger(_limit) ||
            _limit < 1 || _limit > 1024 || !Number.isFinite(timeout) || timeout <= 0 || timeout > 2147483647) {
            throw { name: 'TypeError', message: 'Invalid RTC participation configuration.' };
        }
        if (config.publishSeats && (typeof config.publishSeats.reserve !== 'function' ||
            typeof config.publishSeats.release !== 'function' ||
            (config.publishSeats.change !== undefined && typeof config.publishSeats.change !== 'function'))) {
            throw { name: 'TypeError', message: 'Invalid publisher seat provider.' };
        }
        if (!window.crypto || !window.crypto.getRandomValues || !window.fetch || !window.AbortController ||
            !window.ReadableStream || !window.TextDecoder || !JambuKit.utils.MediaRequest) {
            throw { name: 'NotSupportedError', message: 'RTC participation requires secure Fetch and cancellation.' };
        }

        async function _request(entry, method, url, body, type, etag, deadline, requests, limit, media) {
            url = endpoint(url, new URL(entry.url).origin);
            if (requests.size >= (method === 'DELETE' ? 33 : 32) ||
                (body !== undefined && (typeof body !== 'string' || body.length > 1048576))) {
                throw { name: 'QuotaExceededError', message: 'RTC request exceeds its limit.' };
            }
            var originalDeadline = deadline;
            deadline = Math.min(deadline, Date.now() + timeout);
            if (method === 'POST') {
                deadline = Math.min(deadline, entry.credentials.connectBefore * 1000);
            }
            var remaining = deadline - Date.now();
            if (remaining <= 0) {
                throw { name: 'TimeoutError', message: 'RTC participation request timed out.',
                    credentialExpired: method === 'POST' && Date.now() < originalDeadline && Date.now() >= entry.credentials.connectBefore * 1000 };
            }
            var controller = new AbortController(), expired = false;
            var timer = setTimeout(function () {
                expired = true;
                controller.abort();
            }, remaining);
            requests.set(controller, method);
            var headers = { 'Odd-RTC-Proof': entry.proof };
            if (entry.participantId) {
                headers['Odd-RTC-Participant'] = entry.participantId;
                headers['Odd-RTC-Boot'] = entry.bootId;
            }
            if (method === 'POST') {
                headers.Authorization = 'Bearer ' + entry.credentials.token;
                if (!media && entry.callBinding) { headers['Odd-Call-Binding'] = entry.callBinding; }
            }
            if (media) {
                headers['Odd-Media-Proof'] = media.proof;
                if (method === 'POST') {
                    headers['Odd-Media-Instance'] = media.instanceId;
                    headers['Odd-Media-Generation'] = String(media.generation);
                    if (media.seatBinding) { headers['Odd-Meeting-Seat'] = media.seatBinding; }
                    if (media.purpose) {
                        headers['Odd-Media-Purpose'] = media.purpose;
                    }
                    if (media.ticket) {
                        headers['Odd-Media-Placement'] = media.ticket;
                    } else if (media.subscriptionTicket) {
                        headers['Odd-Media-Subscription'] = media.subscriptionTicket;
                    }
                }
            }
            if (type) {
                headers['Content-Type'] = type;
            }
            if (etag) {
                headers['If-Match'] = etag;
            }
            try {
                var response = await fetch(url.href, {
                    method: method, headers: headers, body: body, signal: controller.signal,
                    mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'error',
                    keepalive: method === 'DELETE',
                });
                if (response.url !== url.href || response.redirected) {
                    throw { name: 'SecurityError', message: 'RTC participation endpoint changed.' };
                }
                if ((response.status < 200 || response.status > 299) &&
                    !(method === 'DELETE' && (response.status === 404 || response.status === 410))) {
                    throw { name: 'NetworkError', message: 'RTC request failed: status=' + response.status + '.', status: response.status,
                        credentialExpired: method === 'POST' && JambuKit.utils.MediaRequest.expired(response) };
                }
                var length = response.headers.get('Content-Length');
                if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) {
                    throw { name: 'QuotaExceededError', message: 'RTC response exceeds its limit.' };
                }
                var reader = response.body && response.body.getReader(), text = '', size = 0;
                var decoder = new TextDecoder('utf-8', { fatal: true });
                if (reader) {
                    while (true) {
                        var chunk = await reader.read();
                        if (chunk.done) {
                            break;
                        }
                        size += chunk.value.byteLength;
                        if (size > limit) {
                            throw { name: 'QuotaExceededError', message: 'RTC response exceeds its limit.' };
                        }
                        text += decoder.decode(chunk.value, { stream: true });
                    }
                    text += decoder.decode();
                }
                if (expired || Date.now() >= deadline) {
                    throw { name: 'TimeoutError', message: 'RTC participation request timed out.' };
                }
                return { status: response.status, headers: response.headers, body: text };
            } catch (error) {
                controller.abort();
                if (expired) {
                    throw { name: 'TimeoutError', message: 'RTC participation request timed out.' };
                }
                throw error;
            } finally {
                clearTimeout(timer);
                requests.delete(controller);
            }
        }

        function _seatChanged(value) {
            if (config.publishSeats && typeof config.publishSeats.change === 'function') {
                config.publishSeats.change(value ? { seatId: value.seatId, state: value.state } : null);
            }
        }

        function _releaseSeat(entry, expected) {
            var seat = expected || entry && entry.seat;
            if (!seat || !seat.value || !config.publishSeats) { return Promise.resolve(); }
            if (seat.releasing) { return seat.releasing; }
            seat.closing = true;
            _seatChanged({ seatId: seat.value.seatId, state: 'ending' });
            var controller = new AbortController(), timer;
            var expired = new Promise(function (_, reject) {
                timer = setTimeout(function () {
                    reject({ name: 'TimeoutError', code: 'seat_unknown', message: 'Publisher seat release is unconfirmed.' });
                    controller.abort();
                }, Math.min(timeout, 5000));
            });
            var request = Promise.resolve().then(function () {
                return config.publishSeats.release({ seatId: seat.value.seatId, generation: seat.value.generation, signal: controller.signal });
            }).then(function (value) {
                if (!value || value.seatId !== seat.value.seatId || value.generation !== seat.value.generation ||
                    ['ending', 'ended'].indexOf(value.state) === -1) {
                    throw { name: 'DataError', message: 'Invalid publisher seat release result.' };
                }
                seat.value.state = value.state;
                seat.checkAfter = Date.now() + 1000;
                _seatChanged(value);
                if (value.state === 'ended' && entry.seat === seat) { entry.seat = undefined; }
            });
            var pending = Promise.race([request, expired]).catch(function (error) {
                throw { name: error.name || 'NetworkError', code: 'seat_unknown', message: 'Publisher seat release is unconfirmed.' };
            }).finally(function () {
                clearTimeout(timer);
                if (seat.releasing === pending) { seat.releasing = undefined; }
            });
            seat.releasing = pending;
            return seat.releasing;
        }

        async function _seat(entry, deadline, signal) {
            if (!config.publishSeats) { return ''; }
            // A successful DELETE may acknowledge ending before node inventory
            // confirms ended. Poll that same seat; never reserve over uncertainty.
            while (entry.seat && entry.seat.closing) {
                if (signal.aborted || _closed || entry.releasing) {
                    throw { name: 'AbortError', message: 'Publisher seat preparation was cancelled.' };
                }
                if (Date.now() >= deadline) {
                    throw { name: 'TimeoutError', code: 'seat_releasing', message: 'Publisher seat is still releasing.' };
                }
                var delay = Math.min((entry.seat.checkAfter || 0) - Date.now(), deadline - Date.now());
                if (delay > 0) {
                    await new Promise(function (resolve) { setTimeout(resolve, delay); });
                } else {
                    await _releaseSeat(entry);
                }
            }
            if (signal.aborted || _closed || entry.releasing || Date.now() >= deadline) {
                throw { name: 'AbortError', message: 'Publisher seat preparation was cancelled or timed out.' };
            }
            var seat = entry.seat || (entry.seat = { operationId: requestId(), createdAt: String(Date.now()) });
            if (seat.value) {
                if (Number(seat.value.useUntil) <= Date.now()) {
                    seat.closing = true;
                    throw { name: 'InvalidStateError', code: 'seat_expired', message: 'Publisher seat has expired.' };
                }
                return seat.value.seatBinding;
            }
            if (!seat.pending) {
                var controller = new AbortController(), timer;
                var expired = new Promise(function (_, reject) {
                    timer = setTimeout(function () {
                        reject({ name: 'TimeoutError', code: 'seat_unknown', message: 'Publisher seat result is unknown; retry the same operation.' });
                        controller.abort();
                    }, Math.max(1, Math.min(deadline - Date.now(), timeout)));
                });
                var request = Promise.resolve().then(function () {
                    return config.publishSeats.reserve({ operationId: seat.operationId, createdAt: seat.createdAt,
                        participationId: entry.participantId, nodeId: entry.nodeId, bootId: entry.bootId, signal: controller.signal });
                }).then(function (value) {
                    if (!value || !uuid(value.seatId) || !uuid(value.participationId) || value.participationId !== entry.participantId ||
                        value.nodeId !== entry.nodeId || value.bootId !== entry.bootId || value.userId !== entry.userId ||
                        typeof value.generation !== 'string' || !/^[1-9][0-9]*$/.test(value.generation) || !Number.isSafeInteger(Number(value.generation)) ||
                        ['reserved', 'active', 'ending', 'ended'].indexOf(value.state) === -1 ||
                        !Number.isSafeInteger(Number(value.connectBefore)) || !Number.isSafeInteger(Number(value.useUntil))) {
                        throw { name: 'DataError', message: 'Invalid publisher seat reservation.' };
                    }
                    // A callback that ignored cancellation may arrive after a retry.
                    // The same operation never regresses a known terminal state.
                    var order = ['reserved', 'active', 'ending', 'ended'];
                    if (seat.value && order.indexOf(seat.value.state) > order.indexOf(value.state)) { value = seat.value; }
                    seat.value = value;
                    if (value.state === 'ended') {
                        if (entry.seat === seat) { entry.seat = undefined; }
                        _seatChanged(value);
                        throw { name: 'InvalidStateError', code: 'seat_expired', message: 'The previous publisher seat has ended; retry publication.' };
                    }
                    if (entry.seat !== seat || entry.releasing || _closed || !Array.from(_members).some(function (member) { return member.entry === entry && member.publishing; })) {
                        _releaseSeat(entry, seat).catch(function (error) { logger.warn('Publisher seat release remains pending: ' + error.name); });
                        throw { name: 'AbortError', message: 'Publisher seat arrived after cancellation.' };
                    }
                    if (value.state === 'ending') { seat.closing = true; }
                    if (seat.closing || typeof value.seatBinding !== 'string' || !value.seatBinding ||
                        value.seatBinding.length > 8192 || /[^\x21-\x7e]/.test(value.seatBinding)) {
                        seat.closing = true;
                        _seatChanged({ seatId: value.seatId, state: 'ending' });
                        throw { name: 'InvalidStateError', code: 'seat_releasing', message: 'Publisher seat is not ready for publication.' };
                    }
                    _seatChanged(value);
                    return value.seatBinding;
                }).catch(function (error) {
                    var rejected = [400, 401, 403, 404, 409, 429].indexOf(error.status) !== -1;
                    if (rejected && !seat.value && entry.seat === seat) {
                        entry.seat = undefined;
                    }
                    if (!error.code || !error.code.startsWith('seat_')) {
                        error = { name: error.name || 'NetworkError', status: error.status,
                            code: rejected ? (error.status === 401 ? 'seat_login' : error.status === 403 ? 'seat_forbidden' :
                                error.status === 409 ? 'seat_conflict' : error.status === 429 ? 'seat_rate' : 'seat_invalid') : 'seat_unknown',
                            message: rejected ? 'Publisher seat request was rejected.' : 'Publisher seat result could not be confirmed.' };
                    }
                    throw error;
                });
                var pending = Promise.race([request, expired]).finally(function () {
                    clearTimeout(timer);
                    if (seat.pending === pending) { seat.pending = undefined; }
                });
                seat.pending = pending;
            }
            return seat.pending;
        }

        function _cleanup(entry) {
            if (!entry || !entry.participantId || entry.releasing) {
                return;
            }
            entry.releasing = true;
            _releaseSeat(entry).catch(function (error) { logger.warn('Publisher seat release remains pending: ' + error.name); });
            _request(entry, 'DELETE', entry.controlUrl, undefined, '', '',
                Date.now() + Math.min(timeout, 5000), new Map(), 4096).catch(function (error) {
                logger.warn('Failed to release RTC participation: error=' + error.name + '.');
            });
        }

        function _cancelPending() {
            if (!_pending) {
                return;
            }
            var job = _pending;
            _pending = undefined;
            job.cancelled = true;
            job.reject({ name: 'AbortError', message: 'RTC preparation was cancelled.' });
            clearTimeout(job.timer);
            job.requests.forEach(function (_, controller) { controller.abort(); });
        }

        function _release(member) {
            if (!_members.delete(member)) {
                return;
            }
            if (member.publishing && !Array.from(_members).some(function (item) { return item.entry === member.entry && item.publishing; })) {
                _releaseSeat(member.entry).catch(function (error) { logger.warn('Publisher seat release remains pending: ' + error.name); });
            }
            member.resolveReleased();
            clearTimeout(member.timer);
            member.requests.forEach(function (_, controller) { controller.abort(); });
            if (member.waiting) {
                member.reject({ name: 'AbortError', message: 'RTC participation wait was cancelled.' });
            }
            if (!Array.from(_members).some(function (item) { return item.waiting || item.renewing; })) {
                _cancelPending();
            }
            if (!_members.size && _current && !_closed) {
                _idle = performance.now() + 30000;
                clearTimeout(_idleTimer);
                var entry = _current;
                _idleTimer = setTimeout(function () {
                    if (_current === entry && !_members.size) {
                        _current = undefined;
                        _cleanup(entry);
                    }
                }, 30000);
            }
        }

        function _deliver(member) {
            if (!member.waiting || !_members.has(member)) {
                return;
            }
            if (Date.now() >= member.deadline) {
                member.reject({ name: 'TimeoutError', message: 'RTC participation wait timed out.' });
                member.waiting = false;
                _release(member);
                return;
            }
            var entry = _current;
            clearTimeout(member.timer);
            member.waiting = false;
            member.entry = entry;
            member.resolve({
                id: entry.participantId,
                route: async function (direction, stream, instance, deadline, purpose) {
                    if (member.media || member.routing || !_members.has(member) || _closed || entry.releasing ||
                        !uuid(instance) || !uuid(stream) || (direction !== 'publish' && direction !== 'play') ||
                        (direction === 'publish' && ['audio', 'camera', 'screen'].indexOf(purpose) === -1)) {
                        throw { name: 'InvalidStateError', message: 'Invalid RTC media routing operation.' };
                    }
                    member.routing = true;
                    var controller = new AbortController(), timer, expired = false, awaitingSeat = direction === 'publish' && !!config.publishSeats;
                    var until = Math.min(deadline, Date.now() + timeout, entry.credentials.connectBefore * 1000);
                    var request = {
                        direction: direction, protocol: direction === 'publish' ? 'WHIP' : 'WHEP', product: 'rtc',
                        purpose: direction === 'publish' ? purpose : undefined,
                        operationId: requestId(), instanceId: instance, createdAt: String(Date.now()),
                        streamId: stream, appId: entry.appId,
                        channelAppId: entry.channelAppId, userId: entry.userId, participantId: entry.participantId,
                        nodeId: entry.nodeId, bootId: entry.bootId, deadline: until, signal: controller.signal,
                        token: entry.credentials.token, connectBefore: entry.credentials.connectBefore, callBinding: entry.callBinding,
                    };
                    member.requests.set(controller, 'ROUTE');
                    try {
                        // Routing is separate from credentials: only the trusted platform
                        // scheduler reserves capacity. The browser never receives its secret.
                        var cancelled = new Promise(function (_, reject) {
                            controller.signal.addEventListener('abort', function () {
                                reject(expired && awaitingSeat ?
                                    { name: 'TimeoutError', code: 'seat_unknown', message: 'Publisher seat result is unknown; retry publication.' } :
                                    { name: expired ? 'TimeoutError' : 'AbortError', message: 'RTC media routing was cancelled or timed out.' });
                            }, { once: true });
                            timer = setTimeout(function () { expired = true; controller.abort(); }, Math.max(1, until - Date.now()));
                        });
                        if (direction === 'publish') {
                            // close() aborts immediately, but releases its member
                            // only after media DELETE. Do not count a replacement
                            // as a publisher before that old member can drain.
                            var closing = Array.from(_members).filter(function (item) {
                                return item.entry === entry && item.publishing && item.closing;
                            });
                            await Promise.race([Promise.all(closing.map(function (item) { return item.released; })), cancelled]);
                            if (controller.signal.aborted || !_members.has(member) || _closed || entry.releasing) {
                                throw { name: 'AbortError', message: 'Publisher replacement was cancelled.' };
                            }
                            member.publishing = true;
                        }
                        var seatBinding = direction === 'publish' ? await Promise.race([_seat(entry, until, controller.signal), cancelled]) : '';
                        awaitingSeat = false;
                        if (controller.signal.aborted || !_members.has(member) || entry.releasing) {
                            throw { name: 'AbortError', message: 'Publisher seat preparation was cancelled.' };
                        }
                        var value = await Promise.race([Promise.resolve().then(function () {
                            return config.route(request);
                        }), cancelled]);
                        if (!_members.has(member) || _closed || entry.releasing || controller.signal.aborted || Date.now() >= until) {
                            throw { name: 'AbortError', message: 'RTC media routing completed too late.' };
                        }
                        if (!value || value.nodeId !== entry.nodeId || value.bootId !== entry.bootId ||
                            value.appId !== entry.appId || value.channelAppId !== entry.channelAppId || value.product !== 'rtc' ||
                            value.userId !== entry.userId || value.instanceId !== instance || value.streamId !== stream ||
                            typeof value.generation !== 'string' || !Number.isSafeInteger(Number(value.generation)) ||
                            Number(value.generation) < 1 || String(Number(value.generation)) !== value.generation ||
                            (direction === 'play' && (value.ticket !== undefined || typeof value.subscriptionTicket !== 'string' ||
                                !value.subscriptionTicket || value.subscriptionTicket.length > 8192 || /[^\x21-\x7e]/.test(value.subscriptionTicket) ||
                                typeof value.relayInstanceId !== 'string' || (value.relayInstanceId !== '' && !uuid(value.relayInstanceId)))) ||
                            (direction === 'publish' && (value.subscriptionTicket !== undefined || value.relayInstanceId !== undefined)) ||
                            (direction === 'publish' && (typeof value.ticket !== 'string' || !value.ticket ||
                                value.ticket.length > 16384 || /[^\x21-\x7e]/.test(value.ticket)))) {
                            throw { name: 'DataError', message: 'RTC routing changed the assigned participation or resource.' };
                        }
                        // A customer-managed stage obtains its binding from the trusted
                        // allocation response. Managed meeting seats are never replaced.
                        if (value.seatBinding !== undefined) {
                            if (direction !== 'publish' || entry.callBinding || config.publishSeats ||
                                typeof value.seatBinding !== 'string' || !value.seatBinding ||
                                value.seatBinding.length > 8192 || /[^\x21-\x7e]/.test(value.seatBinding)) {
                                throw { name: 'DataError', message: 'Invalid RTC stage binding.' };
                            }
                            seatBinding = value.seatBinding;
                        }
                        var media = {
                            seatBinding: seatBinding, instanceId: instance, generation: value.generation, ticket: value.ticket,
                            subscriptionTicket: value.subscriptionTicket, relayInstanceId: value.relayInstanceId,
                            purpose: direction === 'publish' ? purpose : undefined,
                            proof: btoa(String.fromCharCode.apply(null, random(32)))
                                .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
                            url: (direction === 'publish' ? entry.whipUrl : entry.whepUrl) + '/' + value.streamId,
                        };
                        member.media = media;
                        return { url: media.url, streamId: value.streamId, instanceId: instance, generation: media.generation };
                    } finally {
                        clearTimeout(timer);
                        member.requests.delete(controller);
                        member.routing = false;
                    }
                },
                send: async function (method, url, body, type, etag, deadline, limit) {
                    if (!_members.has(member) || (method !== 'DELETE' && (_closed || entry.releasing))) {
                        return Promise.reject({ name: 'AbortError', message: 'RTC participation is closing.' });
                    }
                    var target = endpoint(url, new URL(entry.url).origin);
                    var media = member.media;
                    if (!media || (method !== 'POST' && method !== 'PATCH' && method !== 'DELETE') ||
                        target.href !== media.url + (method === 'POST' ? '' : '/' + media.instanceId)) {
                        return Promise.reject({ name: 'SecurityError', message: 'RTC media left its owned resource.' });
                    }
                    var credentials = entry.credentials;
                    try {
                        return await _request(entry, method, target.href, body, type, etag, deadline, member.requests, limit, media);
                    } catch (error) {
                        if (error.status === 410) { _invalidate(entry, error); }
                        if (!error.credentialExpired || method !== 'POST' || !_members.has(member) || _closed || _current !== entry) {
                            throw error;
                        }
                    }
                    // Another stream may already have replaced this same JWT.
                    // All new-admission failures otherwise share one preparation.
                    if (entry.credentials === credentials) {
                        member.renewing = (member.renewing || 0) + 1;
                        var controller = new AbortController();
                        member.requests.set(controller, 'RENEW');
                        try {
                            await JambuKit.utils.MediaRequest.credentials(function () { return _prepare(deadline, true); }, {
                                deadline: deadline, signal: controller.signal,
                            });
                        } finally {
                            member.requests.delete(controller);
                            member.renewing--;
                            if (!Array.from(_members).some(function (item) { return item.waiting || item.renewing; })) {
                                _cancelPending();
                            }
                        }
                    }
                    if (!_members.has(member) || _closed || _current !== entry || entry.releasing) {
                        throw { name: 'AbortError', message: 'RTC renewal was cancelled.' };
                    }
                    return _request(entry, method, target.href, body, type, etag, deadline, member.requests, limit, media);

                },
                abort: function () {
                    member.closing = true;
                    member.requests.forEach(function (method, controller) {
                        if (method !== 'DELETE') {
                            controller.abort();
                        }
                    });
                },
                release: function () { _release(member); },
            });
        }

        function _invalidate(entry, error) {
            if (_current !== entry) {
                return;
            }
            _current = undefined;
            // An in-flight refresh must not reinstall this expired participant.
            if (_pending && _pending.previous === entry) {
                _failed(_pending, error);
            }
            _cleanup(entry);
            Array.from(_members).forEach(function (member) {
                if (!member.waiting && member.entry === entry) {
                    member.stop(error);
                }
            });
        }

        function _failed(job, error) {
            if (_pending !== job) {
                return;
            }
            _pending = undefined;
            clearTimeout(job.timer);
            job.cancelled = true;
            job.reject(error);
            job.requests.forEach(function (_, controller) { controller.abort(); });
            Array.from(_members).forEach(function (member) {
                if (member.waiting) {
                    member.waiting = false;
                    member.reject(error);
                    _release(member);
                }
            });
        }

        async function _start(job) {
            try {
                var previous = job.previous;
                var entry = previous || { requestId: requestId(), createdAt: String(Date.now()), proof: btoa(String.fromCharCode.apply(null, random(32)))
                    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') };
                var credentials, target, candidate, result, generation = String(++_generation);
                for (var attempt = 0; attempt < (job.forceRefresh ? 1 : 2); attempt++) {
                    var controller = new AbortController();
                    job.requests.set(controller, 'CREDENTIALS');
                    try {
                        credentials = await JambuKit.utils.MediaRequest.credentials(config.credentials, {
                            reason: attempt || job.forceRefresh ? 'credential_expired' : previous ? 'refresh' : 'join',
                            forceRefresh: attempt > 0 || job.forceRefresh, connectionId: entry.requestId, generation: generation,
                            operationId: entry.requestId, createdAt: entry.createdAt,
                            url: previous ? previous.url : target ? target.href : undefined,
                            deadline: job.deadline, signal: controller.signal,
                        });
                    } finally {
                        job.requests.delete(controller);
                    }
                    if (job.cancelled || _closed || _pending !== job) { return; }
                    if (!credentials || typeof credentials.token !== 'string' || !credentials.token ||
                        credentials.token.length > 8192 || /[^\x21-\x7e]/.test(credentials.token) ||
                        !Number.isSafeInteger(credentials.connectBefore)) {
                        throw { name: 'DataError', message: 'Invalid RTC participant credentials.' };
                    }
                    if (credentials.callBinding !== undefined && (typeof credentials.callBinding !== 'string' || !credentials.callBinding ||
                        credentials.callBinding.length > 8192 || /[^\x21-\x7e]/.test(credentials.callBinding)) ||
                        previous && previous.callBinding !== credentials.callBinding) {
                        throw { name: 'InvalidModificationError', message: 'RTC renewal changed its CALL binding.' };
                    }
                    if (credentials.routeExpiresAt !== undefined && (!Number.isSafeInteger(credentials.routeExpiresAt) ||
                        credentials.routeExpiresAt <= Date.now())) {
                        throw { name: 'TimeoutError', message: 'RTC initial route has expired.' };
                    }
                    var next = endpoint(credentials.url);
                    if ((previous && next.href !== previous.url) || (target && next.href !== target.href)) {
                        throw { name: 'InvalidModificationError', message: 'RTC renewal cannot move its participant.' };
                    }
                    target = next;
                    if (credentials.connectBefore <= Date.now() / 1000) {
                        if (attempt === 0 && !job.forceRefresh) { continue; }
                        throw { name: 'NotAllowedError', message: 'RTC participant credentials have expired.' };
                    }
                    // Replace shared credentials only after admission succeeds.
                    candidate = Object.assign({}, entry, { url: target.href, callBinding: credentials.callBinding, credentials: {
                        token: credentials.token, connectBefore: credentials.connectBefore,
                    } });
                    try {
                        result = await _request(candidate, 'POST', candidate.url, JSON.stringify({ requestId: entry.requestId }),
                            'application/json', '', Math.min(job.deadline, credentials.routeExpiresAt === undefined ? job.deadline : credentials.routeExpiresAt),
                            job.requests, 16384);
                        break;
                    } catch (error) {
                        if (!error.credentialExpired || attempt || job.forceRefresh || job.cancelled || _pending !== job) { throw error; }
                    }
                }
                if ((result.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
                    throw { name: 'DataError', message: 'Invalid RTC participation response type.' };
                }
                var value = JSON.parse(result.body);
                if (value.profile !== 'odd-rtc-participation.v1' || !uuid(value.participantId) ||
                    typeof value.nodeId !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(value.nodeId) ||
                    !uuid(value.bootId) || !uuid(value.appId) || !uuid(value.channelAppId) || value.appId === value.channelAppId ||
                    typeof value.userId !== 'string' || value.userId.length > 128 || /[^A-Za-z0-9_.-]/.test(value.userId) ||
                    value.idleRetentionSeconds !== 30) {
                    throw { name: 'DataError', message: 'Invalid RTC participation response.' };
                }
                ['appId', 'channelAppId', 'userId'].forEach(function (key) {
                    if (credentials[key] !== undefined && credentials[key] !== value[key]) {
                        throw { name: 'InvalidModificationError', message: 'RTC participation changed its credential identity.' };
                    }
                });
                var control = endpoint(value.controlUrl, target.origin), whip = endpoint(value.whipUrl, target.origin),
                    whep = endpoint(value.whepUrl, target.origin);
                if (control.href !== target.href.replace(/\/$/, '') + '/' + value.participantId ||
                    control.href !== value.controlUrl || whip.href !== value.whipUrl || whep.href !== value.whepUrl ||
                    whip.href === whep.href || whip.pathname.endsWith('/') || whep.pathname.endsWith('/')) {
                    throw { name: 'DataError', message: 'Invalid RTC participation routes.' };
                }
                if (previous && ['participantId', 'nodeId', 'bootId', 'appId', 'channelAppId', 'userId',
                    'controlUrl', 'whipUrl', 'whepUrl'].some(function (key) { return previous[key] !== value[key]; })) {
                    throw { name: 'InvalidModificationError', message: 'RTC refresh changed its participation binding.' };
                }
                ['participantId', 'nodeId', 'bootId', 'appId', 'channelAppId', 'userId',
                    'controlUrl', 'whipUrl', 'whepUrl'].forEach(function (key) { candidate[key] = value[key]; });
                if (job.cancelled || _closed || _pending !== job || !_members.size) {
                    if (!previous) {
                        _cleanup(candidate);
                    }
                    return;
                }
                // Keep one object for existing leases while updating the cached JWT.
                if (previous) { delete candidate.seat; }  // Keep seat changes made during credential renewal.
                _current = previous ? Object.assign(previous, candidate) : candidate;
                _pending = undefined;
                clearTimeout(job.timer);
                job.resolve(_current);
                _members.forEach(_deliver);
            } catch (error) {
                if (error.status === 410 && previous) {
                    _invalidate(previous, error);
                }
                _failed(job, error);
            }
        }

        function _prepare(deadline, forceRefresh) {
            if (_pending) { return _pending.promise; }
            var job = { deadline: deadline, previous: _current, requests: new Map(), cancelled: false, forceRefresh: forceRefresh };
            job.promise = new Promise(function (resolve, reject) { job.resolve = resolve; job.reject = reject; });
            // acquire delivers through its individual waiters; media renewal
            // awaits the same Promise. Both paths handle failure explicitly.
            job.promise.catch(function () {});
            _pending = job;
            job.timer = setTimeout(function () {
                _failed(job, { name: 'TimeoutError', message: 'RTC participation preparation timed out.' });
            }, Math.max(1, deadline - Date.now()));
            _start(job);
            return job.promise;
        }

        _this.acquire = function (deadline, stop) {
            var member = { waiting: true, deadline: deadline, stop: stop, requests: new Map() };
            member.released = new Promise(function (resolve) { member.resolveReleased = resolve; });
            var ticket = {
                promise: new Promise(function (resolve, reject) { member.resolve = resolve; member.reject = reject; }),
                cancel: function () { _release(member); },
            };
            if (_closed || !Number.isFinite(deadline) || deadline <= Date.now() || typeof stop !== 'function' || _members.size >= _limit) {
                var name = _closed ? 'AbortError' : (!Number.isFinite(deadline) || typeof stop !== 'function' ? 'TypeError' :
                    (deadline <= Date.now() ? 'TimeoutError' : 'QuotaExceededError'));
                member.reject({ name: name, message: 'RTC participation cannot accept this stream.' });
                return ticket;
            }
            if (_current && !_members.size && _idle && performance.now() >= _idle) {
                _cleanup(_current);
                _current = undefined;
            }
            clearTimeout(_idleTimer);
            _idle = 0;
            _members.add(member);
            member.timer = setTimeout(function () {
                if (member.waiting) {
                    member.waiting = false;
                    member.reject({ name: 'TimeoutError', message: 'RTC participation wait timed out.' });
                    _release(member);
                }
            }, Math.max(1, deadline - Date.now()));
            // A changed room policy can invalidate a still unexpired cached JWT.
            // Renew once on the shared participant, preserving active subscriptions.
            if (_current && _current.credentials.connectBefore > Date.now() / 1000 &&
                (!config.credentialCurrent || config.credentialCurrent(_current.credentials.token))) {
                _deliver(member);
            } else {
                _prepare(deadline, false);
            }
            return ticket;
        };

        _this.close = function () {
            if (_closed) {
                return;
            }
            _closed = true;
            clearTimeout(_idleTimer);
            _cancelPending();
            Array.from(_members).forEach(function (member) {
                if (member.waiting) {
                    _release(member);
                } else {
                    member.stop({ name: 'AbortError', message: 'RTC participation closed.' });
                }
            });
            _cleanup(_current);
            _current = undefined;
        };
    }

    RTC.Participation = Participation;
})(JambuKit);

