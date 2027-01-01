(function (JambuKit) {
    var utils = JambuKit.utils,
        WriterState = utils.StreamWriter.WriterState,
        StreamSaver = utils.StreamSaver,
        events = JambuKit.events,
        EventDispatcher = events.EventDispatcher,
        Event = events.Event,
        NetStatusEvent = events.NetStatusEvent,
        SaverEvent = events.SaverEvent,
        Level = events.Level,
        Code = events.Code,
        RTC = JambuKit.RTC,
        State = RTC.State,
        Constraints = RTC.Constraints,
        Mixer = RTC.Mixer,
        Beauty = RTC.Beauty,
        AudioMeter = RTC.AudioMeter,

        _default = {
            id: 0,
            profile: '720P_2',
            whip: `${location.protocol}//${location.host}/whip/live`,
            whep: `${location.protocol}//${location.host}/whep/live`,
            trickle: false,
            timeout: 5000,
            credentials: null,
            participation: null,
            configuration: {
                iceServers: [{
                    urls: ["stun:stun.l.google.com:19302"],
                }],
            },
            video: {
                svc: false,
                encodings: [],
            },
            codecpreferences: [
                'audio/opus',
                'video/H264',
                'video/H265',
            ],
            service: {
                script: 'js/sw.js',
                scope: 'js/',
                enable: false,
            },
        };

    var hdReceiveCapability;

    async function setMediaOffer(pc, receiving) {
        var offer = await pc.createOffer();
        offer.sdp = offer.sdp.replace(/a=rtcp-fb:\d+ goog-remb(\n|\r\n)/gi, '');
        // Some encoders signal level 3.2 in the SPS even at 720p30. Only
        // advertise this receive profile when the native WebRTC decoder supports it.
        var baseline = /^a=fmtp:\d+ [^\r\n]*\bprofile-level-id=42e01f\b[^\r\n]*/gim;
        if (receiving && /a=rtpmap:\d+ H264\/90000/i.test(offer.sdp) &&
            offer.sdp.search(baseline) !== -1 && navigator.mediaCapabilities && navigator.mediaCapabilities.decodingInfo) {
            if (!hdReceiveCapability) {
                hdReceiveCapability = navigator.mediaCapabilities.decodingInfo({ type: 'webrtc', video: {
                    contentType: 'video/H264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e020',
                    width: 1280, height: 720, framerate: 60, bitrate: 20000000,
                } }).then(function (info) { return info.supported; }, function () { return false; });
            }
            if (await hdReceiveCapability) {
                var extended = { type: offer.type, sdp: offer.sdp.replace(baseline, function (line) {
                    return /\bpacketization-mode=1(?:;|$)/i.test(line) && /\blevel-asymmetry-allowed=1(?:;|$)/i.test(line)
                        ? line.replace(/profile-level-id=42e01f/i, 'profile-level-id=42e020') : line;
                }) };
                if (extended.sdp !== offer.sdp) {
                    try {
                        await pc.setLocalDescription(extended);
                        return pc.localDescription.sdp;
                    } catch (error) {
                        if (pc.signalingState !== 'stable') { throw error; }
                    }
                }
            }
        }
        await pc.setLocalDescription(offer);
        return offer.sdp;
    }

    function NetStream(config, logger, participation) {
        EventDispatcher.call(this, 'NetStream', { logger: logger }, [Event.ERROR, Event.RELEASE], NetStatusEvent);

        var _this = this,
            _logger = logger,
            _video,
            _pc,
            _name,
            _stream,
            _audioAllowed = true,
            _captures = [],
            _captureFailure,
            _videomixer,
            _screensharing = false,
            _withcamera = false,
            _beauty,
            _subscribing = [],
            _audiometer,
            _recordPending = false,
            _location,
            _token,
            _participant,
            _media,
            _connectionId,
            _credentialReject,
            _generation = 0,
            _etag,
            _requests = [],
            _candidates = [],
            _candidateBytes = 0,
            _candidatePending = false,
            _recovery,
            _negotiated = false,
            _sdpTask,
            _sdpOffer,
            _inputUpdate,
            _saver,
            _writer,
            _stats,
            _cameraTuning,
            _quality = null,
            _properties = {},
            _readyState;

        function _init() {
            _this.config = utils.extendz({}, _default, config);
            _this.constraints = utils.extendz({
                audio: {
                    deviceId: '',
                },
                video: {
                    deviceId: '',
                    facingMode: 'user',
                    cursor: 'always', // always, motion, never
                },
            }, Constraints[_this.config.profile]);

            _video = utils.createElement('video');
            _video.setAttribute('x-webkit-airplay', 'allow');
            _video.setAttribute('autoplay', '');
            _video.setAttribute('playsinline', '');
            _video.setAttribute('webkit-playsinline', 'isiPhoneShowPlaysinline');
            _video.setAttribute('x5-playsinline', '');
            _video.setAttribute('x5-video-player-type', 'h5-page');
            _video.setAttribute('x5-video-player-fullscreen', true);
            _video.setAttribute('t7-video-player-type', 'inline');

            _beauty = new Beauty(_logger);
            _audiometer = new AudioMeter(_logger);
            _stats = new RTC.Stats(_logger);
            _readyState = State.INITIALIZED;

            _saver = new StreamSaver(_this.config.service, _logger);
            _saver.addEventListener(Event.ERROR, _this.forward);
            _saver.addEventListener(Event.CHANGE, _this.forward);
            _saver.addEventListener(SaverEvent.WRITERSTART, _onWriterStart);
            _saver.addEventListener(SaverEvent.WRITEREND, _onWriterEnded);
        }

        _this.name = function () {
            return _name;
        };

        _this.attach = async function () {
            switch (_readyState) {
                case State.CLOSING:
                case State.CLOSED:
                    return Promise.reject({ name: 'AbortError', message: 'RTC stream has been closed.' });
                case State.CONNECTING:
                    return Promise.reject({ name: 'InvalidStateError', message: 'RTC negotiation is already in progress.' });
                case State.CONNECTED:
                case State.PUBLISHING:
                case State.PLAYING:
                    return Promise.resolve();
                default:
                    _pc = new RTCPeerConnection(_this.config.configuration);
                    _pc.addEventListener('negotiationneeded', _onNegotiationNeeded);
                    _pc.addEventListener('track', _onTrack);
                    _pc.addEventListener('connectionstatechange', _onConnectionStateChange);
                    _pc.addEventListener('iceconnectionstatechange', _onIceConnectionStateChange);
                    if (_this.config.trickle) {
                        _pc.addEventListener('icecandidate', _onIceCandidate);
                    }

                    _readyState = State.CONNECTED;
                    return Promise.resolve();
            }
        };

        _this.applyConstraints = async function (constraints) {
            var next = utils.extendz({}, _this.constraints), stream = _stream, generation = _generation;
            ['audio', 'video'].forEach(function (kind) {
                if (constraints[kind] && typeof constraints[kind] === 'object' && typeof next[kind] !== 'object') { next[kind] = {}; }
            });
            next = utils.extendz(next, constraints);
            // Initial constraints must be visible before attach/preview starts.
            if (!stream) { _this.constraints = next; return; }
            await Promise.all(stream.getTracks().map(function (track) {
                var value = next[track.kind];
                // Beauty publishes a canvas track; constrain its camera input.
                var input = track.kind === 'video' && _beauty.input() || track;
                return value && typeof value === 'object' ? input.applyConstraints(value) : Promise.resolve();
            }));
            if (generation !== _generation || stream !== _stream) { throw { name: 'AbortError', message: 'Constraints change was cancelled.' }; }
            if (_readyState === State.PUBLISHING && constraints.video && constraints.video.maxBitrate) {
                await _setMaxBitrate(next.video);
            }
            _this.constraints = next;
        };

        _this.setCamera = async function (deviceId) {
            var generation = _generation;
            if ((_readyState === State.CONNECTED || _readyState === State.PUBLISHING) && _stream && _stream.getVideoTracks().length && (!_screensharing || _withcamera)) {
                var constraints = utils.extendz({}, _this.constraints);
                constraints.audio = false;
                constraints.video = utils.extendz({}, typeof _this.constraints.video === 'object' ? _this.constraints.video : Constraints[_this.config.profile].video,
                    { deviceId: deviceId });
                var source;
                try {
                    source = await _this.getUserMedia(constraints);
                    _logger.log(`Got user media: id=${_this.config.id}, stream=${_name}, stream=${source.id}, constraints=`, constraints);
                } catch (err) {
                    _logger.error(`Failed to get user media: id=${_this.config.id}, stream=${_name}, constraints=`, constraints, `, error=${err}`);
                    return Promise.reject(err);
                }

                var track = source.getVideoTracks()[0];
                if (generation !== _generation || (_readyState !== State.CONNECTED && _readyState !== State.PUBLISHING)) {
                    source.getTracks().forEach(function (item) { _forgetCapture(item); item.stop(); });
                    throw { name: 'AbortError', message: 'Camera change was cancelled.' };
                }
                if (_screensharing) {
                    if (_withcamera) {
                        var found = false;
                        _videomixer.forEach(function (element) {
                            if (element.kind === 'camera') {
                                _forgetCapture(element.track);
                                element.track.stop();
                                element.track = track;
                                element.srcObject = source;
                                element.play();
                                found = true;
                            }
                        });
                        if (found === false) {
                            _forgetCapture(track);
                            track.stop();
                        }
                    }
                } else {
                    var nextBeauty;
                    try {
                        if (_this.config.beauty && _this.config.beauty.enabled) {
                            nextBeauty = new Beauty(_logger);
                            await nextBeauty.enable(source, Beauty.parameters(_this.config.beauty));
                        }
                        if (generation !== _generation || (_readyState !== State.CONNECTED && _readyState !== State.PUBLISHING)) { throw { name: 'AbortError', message: 'Camera change was cancelled.' }; }
                        await _this.replaceTrack(nextBeauty ? nextBeauty.output() : track, true);
                        var previousCamera = _beauty.input();
                        if (previousCamera) { _forgetCapture(previousCamera); previousCamera.stop(); }
                        _beauty.disable();
                        if (nextBeauty) { _beauty = nextBeauty; }
                    } catch (err) {
                        if (nextBeauty) { nextBeauty.disable(); }
                        _forgetCapture(track);
                        track.stop();
                        throw err;
                    }
                }
            }
            await _this.applyConstraints({
                video: {
                    deviceId: deviceId,
                },
            });
        };

        _this.setMicrophone = async function (deviceId) {
            var constraints = utils.extendz({}, typeof _this.constraints.audio === 'object' ? _this.constraints.audio : {}, { deviceId: deviceId });
            if ((_readyState === State.CONNECTED || _readyState === State.PUBLISHING) && !_screensharing && _stream && _stream.getAudioTracks().length) {
                var generation = _generation, source = await _this.getUserMedia({ audio: constraints, video: false });
                var track = source.getAudioTracks()[0];
                try {
                    if (generation !== _generation || (_readyState !== State.CONNECTED && _readyState !== State.PUBLISHING)) { throw { name: 'AbortError', message: 'Microphone change was cancelled.' }; }
                    await _this.replaceTrack(track, true);
                    _audiometer.update(_stream);
                } catch (error) {
                    source.getTracks().forEach(function (item) { _forgetCapture(item); item.stop(); });
                    throw error;
                }
            }
            _this.constraints.audio = constraints;
        };

        _this.setProfile = async function (profile) {
            if (!Constraints[profile]) { throw { name: 'DataError', message: 'Invalid quality preset.' }; }
            await _this.applyConstraints(Constraints[profile]);
            _this.config.profile = profile;
        };

        _this.setResolution = function (width, height) {
            return _this.applyConstraints({
                video: {
                    width: width,
                    height: height,
                },
            });
        };

        _this.setFramerate = function (fps) {
            return _this.applyConstraints({
                video: {
                    frameRate: fps,
                },
            });
        };

        _this.setBitrate = function (bitrate) {
            return _this.applyConstraints({
                video: {
                    maxBitrate: bitrate,
                },
            });
        };

        _this.getUserMedia = async function (constraints) {
            if (_readyState === State.CLOSING || _readyState === State.CLOSED) {
                return Promise.reject(_captureFailure || { name: 'AbortError', message: 'RTC stream has been closed.' });
            }

            var stream;
            try {
                stream = await navigator.mediaDevices.getUserMedia(constraints);
                _logger.log(`Got user media: id=${_this.config.id}, stream=${_name}, stream=${stream.id}, constraints=`, constraints);
            } catch (err) {
                _logger.error(`Failed to get user media: id=${_this.config.id}, stream=${_name}, constraints=`, constraints, `, error=${err}`);
                if (_readyState === State.CLOSING || _readyState === State.CLOSED) {
                    return Promise.reject(_captureFailure || { name: 'AbortError', message: 'RTC capture was cancelled.' });
                }
                if (err.name === 'AbortError') {
                    return Promise.reject({ name: err.name, message: err.message, operation: 'capture' });
                }
                return Promise.reject(err);
            }
            if (_readyState === State.CLOSING || _readyState === State.CLOSED) {
                stream.getTracks().forEach(function (track) {
                    track.stop();
                });
                return Promise.reject(_captureFailure || { name: 'AbortError', message: 'RTC capture was cancelled.' });
            }
            _watchCapture(stream, false);
            return Promise.resolve(stream);
        };

        _this.getDisplayMedia = async function (constraints) {
            if (_readyState === State.CLOSING || _readyState === State.CLOSED) {
                return Promise.reject({ name: 'AbortError', message: 'RTC stream has been closed.' });
            }

            // Display capture selects a surface in the browser. Saved input
            // device constraints apply only to camera/microphone capture.
            constraints = utils.extendz({}, constraints);
            if (constraints.audio && typeof constraints.audio === 'object') {
                delete constraints.audio.deviceId;
            }
            if (constraints.video && typeof constraints.video === 'object') {
                delete constraints.video.deviceId;
            }
            var stream;
            try {
                stream = await navigator.mediaDevices.getDisplayMedia(constraints);
                _logger.log(`Got display media: id=${_this.config.id}, stream=${_name}, stream=${stream.id}, constraints=`, constraints);
            } catch (err) {
                _logger.error(`Failed to get display media: id=${_this.config.id}, stream=${_name}, constraints=`, constraints, `, error=${err}`);
                if (_readyState === State.CLOSING || _readyState === State.CLOSED) {
                    return Promise.reject(_captureFailure || { name: 'AbortError', message: 'RTC capture was cancelled.' });
                }
                if (err.name === 'AbortError') {
                    return Promise.reject({ name: err.name, message: err.message, operation: 'capture' });
                }
                return Promise.reject(err);
            }
            if (_readyState === State.CLOSING || _readyState === State.CLOSED) {
                stream.getTracks().forEach(function (track) {
                    track.stop();
                });
                return Promise.reject(_captureFailure || { name: 'AbortError', message: 'RTC capture was cancelled.' });
            }
            _watchCapture(stream, true);
            return Promise.resolve(stream);
        };

        function _watchCapture(stream, screen) {
            stream.getTracks().forEach(function (track) {
                _captures.push({ track: track, screen: screen });
                track.addEventListener('ended', _onCaptureEnded);
            });
            if (stream.getTracks().some(function (track) { return track.readyState === 'ended'; })) {
                _captureFailure = screen ?
                    { name: 'CaptureEndedError', message: 'Screen sharing has ended. Start sharing again to continue.' } :
                    { name: 'NotReadableError', message: 'The capture device became unavailable.' };
                _this.close(_captureFailure.message);
                throw _captureFailure;
            }
        }

        function _forgetCapture(track) {
            track.removeEventListener('ended', _onCaptureEnded);
            _captures = _captures.filter(function (capture) { return capture.track !== track; });
        }

        function _onCaptureEnded(e) {
            if (_readyState === State.CLOSING || _readyState === State.CLOSED) {
                return;
            }
            var capture = _captures.filter(function (item) { return item.track === e.target; })[0];
            if (!capture) {
                return;
            }
            _captureFailure = capture.screen ?
                { name: 'CaptureEndedError', message: 'Screen sharing has ended. Start sharing again to continue.' } :
                { name: 'NotReadableError', message: 'The input device became unavailable. Check it before publishing again.' };

            if (_readyState === State.PUBLISHING) {
                _this.dispatchEvent(NetStatusEvent.NETSTATUS, {
                    level: Level.ERROR,
                    code: Code.NETSTREAM_FAILED,
                    description: _captureFailure.message,
                    info: { operation: 'capture', kind: e.target.kind, error: _captureFailure },
                });
            }
            _this.close(_captureFailure.message);
        }

        // A product policy gate silences current and future outgoing audio.
        // Releasing the gate never turns a user's microphone back on.
        _this.audioPolicy = function (allowed) {
            if (allowed === undefined) { return _audioAllowed; }
            _audioAllowed = !!allowed;
            if (!_audioAllowed && _stream) {
                _stream.getAudioTracks().forEach(function (track) { track.enabled = false; });
            }
        };

        _this.addTrack = function (track, stream) {
            if (track.kind === 'audio' && !_audioAllowed) { track.enabled = false; }
            var sender;
            var encodings = track.kind === 'video' ? _videoEncodings() : [];
            if (track.kind === 'video' && encodings.length) {
                var transceiver = _pc.addTransceiver(track, {
                    direction: 'sendonly',
                    streams: [stream],
                    sendEncodings: encodings,
                });
                sender = transceiver.sender;
            } else {
                sender = _pc.addTrack(track, stream);
            }
            track.addEventListener('ended', _onEnded);
            track.addEventListener('mute', _onMute);
            track.addEventListener('unmute', _onUnmute);

            _logger.log(`AddTrack: id=${_this.config.id}, stream=${_name}, kind=${track.kind}, id=${track.id}, label=${track.label}`);
            if (sender.track.id !== track.id) {
                _logger.warn(`Track id changed: id=${_this.config.id}, stream=${_name}, ${sender.track.id} != ${track.id}`);
            }
            return sender;
        };

        _this.replaceTrack = async function (track, stopprevious) {
            if (track.kind === 'audio' && !_audioAllowed) { track.enabled = false; }
            var origin;
            if (track.kind === 'audio') {
                origin = _stream.getAudioTracks()[0];
            } else {
                origin = _stream.getVideoTracks()[0];
            }
            if (origin == undefined) {
                return Promise.reject(`${track.kind} track not found`);
            }
            if (track === origin) { return; }
            var stream = _stream, generation = _generation;
            track.enabled = origin.enabled && (track.kind !== 'audio' || _audioAllowed);
            var senders = _pc.getSenders().filter(function (sender) { return sender.track === origin; });
            try { await Promise.all(senders.map(function (sender) { return sender.replaceTrack(track); })); }
            catch (error) {
                await Promise.all(senders.map(function (sender) { return sender.replaceTrack(origin).catch(function () {}); }));
                throw error;
            }
            if (generation !== _generation || stream !== _stream) { throw { name: 'AbortError', message: 'Track replacement was cancelled.' }; }

            origin.removeEventListener('ended', _onEnded);
            origin.removeEventListener('mute', _onMute);
            origin.removeEventListener('unmute', _onUnmute);

            _stream.removeTrack(origin);
            _stream.addTrack(track);
            track.addEventListener('ended', _onEnded);
            track.addEventListener('mute', _onMute);
            track.addEventListener('unmute', _onUnmute);
            if (stopprevious) {
                _forgetCapture(origin);
                origin.stop();
            }
            return Promise.resolve();
        };

        // Capture only missing inputs. The existing microphone, MediaStream,
        // PeerConnection, publication ID and participation lease stay alive.
        _this.updateInputs = function (constraints, muteAudio) {
            if (_inputUpdate) { return _inputUpdate; }
            if ((_readyState !== State.CONNECTED && _readyState !== State.PUBLISHING) || _screensharing || !_stream) {
                return Promise.reject({ name: 'InvalidStateError', message: 'Input publication is not active.' });
            }
            var stream = _stream, added = [], generation = _generation, beautyInput, captured;
            _inputUpdate = Promise.resolve().then(async function () {
                // Recover an uncertain previous response with its exact offer.
                if (_sdpOffer) { await _this.renegotiate(constraints.video); }
                var missing = {
                    audio: constraints.audio && !stream.getAudioTracks().length ? constraints.audio : false,
                    video: constraints.video && !stream.getVideoTracks().length ? constraints.video : false,
                };
                if (!missing.audio && !missing.video) { return _this; }
                captured = await _this.getUserMedia(missing);
                if ((_readyState !== State.CONNECTED && _readyState !== State.PUBLISHING) || generation !== _generation) {
                    captured.getTracks().forEach(function (track) { _forgetCapture(track); track.stop(); });
                    throw { name: 'AbortError', message: 'Input update was cancelled.' };
                }
                if (captured.getVideoTracks().length && _this.config.beauty && _this.config.beauty.enabled) {
                    beautyInput = captured.getVideoTracks()[0];
                    await _prepareBeauty(captured);
                }
                captured.getTracks().forEach(function (track) {
                    if (track.kind === 'audio' && muteAudio && muteAudio()) { track.enabled = false; }
                    stream.addTrack(track);
                    var item = { track: track };
                    added.push(item);
                    if (_readyState === State.PUBLISHING) { item.sender = _this.addTrack(track, stream); }
                });
                if (_readyState === State.PUBLISHING) { await _this.renegotiate(constraints.video); }
                if (generation !== _generation || stream !== _stream) { throw { name: 'AbortError', message: 'Input update was cancelled.' }; }
                ['audio', 'video'].forEach(function (kind) {
                    if (constraints[kind]) { _this.constraints[kind] = utils.extendz({}, { value: constraints[kind] }).value; }
                });
                // Refresh an audio-only element after its first video track arrives.
                _video.srcObject = null;
                _video.srcObject = stream;
                _video.play().catch(function (error) { _logger.warn('Local preview: ' + error.message); });
                _audiometer.update(stream);
                return _this;
            }).catch(async function (error) {
                // An unknown result retains the same pending SDP for retry.
                // Never stop the established audio publication to recover video.
                added.forEach(function (item) {
                    item.track.enabled = false;
                    if (_sdpOffer) { return; }
                    item.track.removeEventListener('ended', _onEnded);
                    item.track.removeEventListener('mute', _onMute);
                    item.track.removeEventListener('unmute', _onUnmute);
                    if (_pc && item.sender) { _pc.removeTrack(item.sender); }
                    stream.removeTrack(item.track);
                    _forgetCapture(item.track);
                    item.track.stop();
                });
                if (beautyInput && !_sdpOffer) {
                    _forgetCapture(beautyInput); beautyInput.stop(); _beauty.disable();
                }
                if (captured && !_sdpOffer) {
                    captured.getTracks().forEach(function (track) { _forgetCapture(track); track.stop(); });
                }
                throw error;
            }).finally(function () { _inputUpdate = undefined; });
            return _inputUpdate;
        };

        _this.renegotiate = function (videoConstraints) {
            if (_recovery && _recovery.busy()) {
                return Promise.reject({ name: 'InvalidStateError', message: 'ICE recovery is in progress.' });
            }
            if (_sdpTask) { return _sdpTask; }
            if ((_readyState !== State.PUBLISHING && _readyState !== State.PLAYING) || (!_participant && !_media) || !_location) {
                return Promise.reject({ name: 'NotSupportedError', message: 'This media endpoint cannot update an existing publication.' });
            }
            var pc = _pc, generation = _generation, deadline = Date.now() + _this.config.timeout;
            _sdpTask = Promise.resolve().then(async function () {
                if (!_sdpOffer) {
                    if (_readyState === State.PLAYING) {
                        ['audio', 'video'].forEach(function (kind) {
                            var active = pc.getTransceivers().some(function (transceiver) {
                                return transceiver.receiver.track.kind === kind && !transceiver.stopped &&
                                    transceiver.direction !== 'stopped' && !(transceiver.mid !== null && transceiver.currentDirection === null);
                            });
                            if (!active) { pc.addTransceiver(kind, { direction: 'recvonly' }); }
                        });
                        await _setCodecPreferences('receiver');
                    } else { await _setCodecPreferences('sender'); }
                    _sdpOffer = await setMediaOffer(pc, _readyState === State.PLAYING);
                }
                var response;
                while (true) {
                    if (generation !== _generation || _pc !== pc || Date.now() >= deadline) {
                        throw { name: 'TimeoutError', code: 'sdp_unknown', message: 'Track update is not yet confirmed; retry on this publication.' };
                    }
                    try {
                        response = _media
                            ? await _requestLive('PATCH', _location, _sdpOffer, 'application/sdp', _etag, deadline, 1048576)
                            : await _participant.send('PATCH', _location, _sdpOffer, 'application/sdp', _etag, deadline, 1048576);
                        break;
                    } catch (error) {
                        if (generation !== _generation || _pc !== pc) { throw error; }
                        if ([400, 401, 403, 404, 405, 410, 415, 422, 501].indexOf(error.status) !== -1) {
                            await pc.setLocalDescription({ type: 'rollback' });
                            _sdpOffer = undefined;
                            throw error;
                        }
                        if (Date.now() + 250 >= deadline) {
                            error.code = 'sdp_unknown';
                            throw error;
                        }
                        await new Promise(function (resolve) { setTimeout(resolve, 250); });
                    }
                }
                if (generation !== _generation || _pc !== pc) { throw { name: 'AbortError', message: 'Track update was cancelled.' }; }
                if (response.status !== 200 || (response.headers.get('Content-Type') || '').split(';')[0].trim() !== 'application/sdp') {
                    throw { name: 'DataError', code: 'sdp_unknown', message: 'Invalid track update answer.' };
                }
                await pc.setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp: response.body }));
                _sdpOffer = undefined;
                _etag = response.headers.get('ETag') || _etag;
                if (_readyState === State.PUBLISHING) {
                    // SDP is committed. A sender tuning failure must not undo
                    // tracks which the server has already accepted.
                    try { await _setMaxBitrate(videoConstraints); await _checkVideoEncodings(); }
                    catch (error) { _logger.warn('Track update sender settings: ' + error.message); }
                }
                return _this;
            }).finally(function () { _sdpTask = undefined; _flushCandidates(); });
            return _sdpTask;
        };

        _this.removeTrack = function (sender) {
            var track = sender.track;
            if (track) {
                track.removeEventListener('ended', _onEnded);
                track.removeEventListener('mute', _onMute);
                track.removeEventListener('unmute', _onUnmute);

                _this.dispatchEvent(NetStatusEvent.NETSTATUS, {
                    level: Level.STATUS,
                    code: Code.NETSTREAM_UNPUBLISH_SUCCESS,
                    description: 'unpublish success',
                    info: {
                        track: track.id,
                    },
                });
            }
            _pc.removeTrack(sender);
        };

        function _onEnded(e) {
            var track = e.target;
            _logger.log(`Track ended: id=${_this.config.id}, stream=${_name}, kind=${track.kind}, id=${track.id}, label=${track.label}`);
        }

        function _onMute(e) {
            var track = e.target;
            _logger.log(`Track muted: id=${_this.config.id}, stream=${_name}, kind=${track.kind}, id=${track.id}, label=${track.label}`);
        }

        function _onUnmute(e) {
            var track = e.target;
            _logger.log(`Track unmuted: id=${_this.config.id}, stream=${_name}, kind=${track.kind}, id=${track.id}, label=${track.label}`);
        }

        _this.createStream = async function (screensharing, withcamera, option) {
            var stream;
            if (screensharing) {
                if (withcamera) {
                    stream = new MediaStream();

                    _videomixer = new Mixer.VideoMixer(_logger);
                    _videomixer.applyConstraints(_this.constraints.video);

                    var source = await _this.getDisplayMedia(_this.constraints);
                    source.getAudioTracks().forEach(function (track) {
                        stream.addTrack(track);
                    });
                    var screen = utils.createElement('video');
                    screen.setAttribute('playsinline', '');
                    screen.setAttribute('autoplay', '');
                    screen.width = _this.constraints.video.width;
                    screen.height = _this.constraints.video.height;
                    screen.muted = true;
                    screen.kind = 'screen';
                    screen.track = source.getVideoTracks()[0];
                    screen.srcObject = source;
                    screen.play();
                    _videomixer.add(screen, { layer: 0 });

                    source = await _this.getUserMedia(_this.constraints);
                    source.getAudioTracks().forEach(function (track) {
                        stream.addTrack(track);
                    });
                    var camera = utils.createElement('video');
                    camera.setAttribute('playsinline', '');
                    camera.setAttribute('autoplay', '');
                    camera.width = option && option.width ? option.width : screen.width / 4;
                    camera.height = option && option.height ? option.height : screen.height / 4;
                    camera.muted = true;
                    camera.kind = 'camera';
                    camera.track = source.getVideoTracks()[0];
                    camera.srcObject = source;
                    camera.play();
                    _videomixer.add(camera, utils.extendz({ layer: 9 }, utils.extendz({ top: 20, right: 20 }, option)));

                    _videomixer.start();
                    source = _videomixer.stream();
                    source.getVideoTracks().forEach(function (track) {
                        stream.addTrack(track);
                    });
                } else {
                    stream = await _this.getDisplayMedia(_this.constraints);
                }
            } else {
                stream = await _this.getUserMedia(_this.constraints);
            }

            if (_readyState === State.CLOSING || _readyState === State.CLOSED) {
                stream.getTracks().forEach(function (track) {
                    track.stop();
                });
                throw _captureFailure || { name: 'AbortError', message: 'RTC capture was cancelled.' };
            }

            _name = participation ? _sessionId() : stream.id;
            _screensharing = screensharing;
            _withcamera = withcamera;
            _stream = stream;
            if (!screensharing) { await _prepareBeauty(stream); }
            _audiometer.update(stream);
            return Promise.resolve(stream);
        };

        async function _prepareBeauty(stream) {
            var input = stream.getVideoTracks()[0], value = _this.config.beauty;
            if (!input || !value || !value.enabled) { return; }
            await _beauty.enable(stream, Beauty.parameters(value));
            if (_readyState === State.CLOSING || _readyState === State.CLOSED) { throw { name: 'AbortError', message: 'Video effects were cancelled.' }; }
            stream.removeTrack(input); stream.addTrack(_beauty.output());
        }

        _this.preview = async function (screensharing, withcamera, option) {
            if (_readyState === State.CLOSING || _readyState === State.CLOSED) {
                return Promise.reject({ name: 'AbortError', message: 'RTC stream has been closed.' });
            }

            if (_stream == null) {
                try {
                    await _this.createStream(screensharing, withcamera, option);
                } catch (err) {
                    _logger.error(`Failed to create stream: id=${_this.config.id}, stream=${_name}`);
                    return Promise.reject(err);
                }
            }
            _video.muted = true;
            _video.srcObject = _stream;
            _video.play().catch(function (err) {
                if (err.name !== 'AbortError') {
                    _logger.warn(`Failed to play preview: id=${_this.config.id}, stream=${_name}, error=${err}`);
                }
            });
            return Promise.resolve();
        };

        _this.publish = async function () {
            if (_readyState !== State.CONNECTED) {
                return Promise.reject(_captureFailure || { name: 'AbortError', message: 'RTC stream has been closed.' });
            }

            _quality = JambuKit.quality ? JambuKit.quality.session('rtc') : null;
            _readyState = State.CONNECTING;

            try {
                var streamId = _this.getProperty('stream');
                if (streamId === undefined || streamId === '') {
                    streamId = _uuid();
                }
                if (typeof streamId !== 'string' ||
                    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(streamId) ||
                    streamId === '00000000-0000-0000-0000-000000000000') {
                    throw { name: 'DataError', message: 'Invalid publication stream ID.' };
                }
                _name = streamId;
                _this.setProperty('stream', streamId);

                // Preview owns capture only. Attach senders with the final
                // encoding preferences when this stream actually publishes.
                _stream.getTracks().forEach(function (track) { _this.addTrack(track, _stream); });
                await _setCodecPreferences('sender');
                var offer = await _pc.createOffer();
                offer.sdp = offer.sdp.replace(/a=rtcp-fb:\d+ goog-remb(\n|\r\n)/gi, '');
                _logger.log(`createOffer success: id=${_this.config.id}, stream=${_name}, sdp=\n${offer.sdp}`);

                await _pc.setLocalDescription(offer);

                var response = await _post(_this.config.whip, offer.sdp, 'publish');
                var answer = new RTCSessionDescription({ type: 'answer', sdp: response });
                await _pc.setRemoteDescription(answer);
                if (_readyState !== State.CONNECTING) {
                    throw { name: 'AbortError', message: 'RTC negotiation was cancelled.' };
                }
                _negotiated = true;
                _flushCandidates();
            } catch (err) {
                if (_quality && err.name !== 'AbortError') { _quality.fail(err); }
                _this.close(err.message);
                _logger.error(`Failed to publish: id=${_this.config.id}, stream=${_name}, error=${err}`);
                return Promise.reject(_captureFailure || err);
            }

            if (_readyState !== State.CONNECTING) {
                return Promise.reject(_captureFailure || { name: 'AbortError', message: 'RTC publishing was cancelled.' });
            }
            try {
                await _setMaxBitrate();
                await _checkVideoEncodings();
            } catch (err) {
                if (_quality && err.name !== 'AbortError') { _quality.fail(err); }
                _this.close();
                return Promise.reject(_captureFailure || err);
            }
            if (_readyState !== State.CONNECTING) {
                return Promise.reject(_captureFailure || { name: 'AbortError', message: 'RTC publishing was cancelled.' });
            }
            _readyState = State.PUBLISHING;
            _this.dispatchEvent(NetStatusEvent.NETSTATUS, {
                level: Level.STATUS,
                code: Code.NETSTREAM_PUBLISH_START,
                description: 'publish start',
                info: {
                    stream: _name,
                    id: _this.getProperty('@id'),
                    location: _location,
                },
            });
            return Promise.resolve();
        };

        function _videoEncodings() {
            return RTC.Encodings.validate(_this.config.video, _this.config.codecpreferences);
        }

        function _videoSection(sdp, mid) {
            var sections = sdp.split(/\r?\nm=/);
            return sections.find(function (section, index) {
                return index > 0 && section.indexOf('video ') === 0 &&
                    section.split(/\r?\n/).indexOf('a=mid:' + mid) !== -1;
            });
        }

        async function _checkVideoEncodings() {
            var expected = _videoEncodings();
            var transceivers = _pc.getTransceivers();
            for (var i = 0; i < transceivers.length; i++) {
                var transceiver = transceivers[i];
                var sender = transceiver.sender;
                if (!sender.track || sender.track.kind !== 'video') {
                    continue;
                }
                var section = _videoSection(_pc.remoteDescription.sdp, transceiver.mid);
                if (!section || (/^video 0(?: |$)/.test(section) &&
                    !/(?:^|\r?\n)a=bundle-only(?:\r?\n|$)/.test(section)) ||
                    !/(?:^|\r?\n)a=(?:recvonly|sendrecv)(?:\r?\n|$)/.test(section)) {
                    throw { name: 'NotSupportedError', message: 'The answer did not accept the video sender.' };
                }
                var parameters = sender.getParameters();
                var encodings = parameters.encodings || [];
                if (encodings.length !== Math.max(1, expected.length)) {
                    throw { name: 'NotSupportedError', message: 'The browser changed the requested video encoding count.' };
                }
                var av1 = /(?:^|\r?\n)a=rtpmap:\d+ AV1\/90000(?:\r?\n|$)/i.test(section);
                if (_this.config.video.svc && (!av1 ||
                    !/(?:^|\r?\n)a=extmap:\d+(?:\/(?:recvonly|sendrecv))? https:\/\/aomediacodec.github.io\/av1-rtp-spec\/#dependency-descriptor-rtp-header-extension(?:[ \t]|\r?\n|$)/.test(section))) {
                    throw { name: 'NotSupportedError', message: 'AV1 SVC requires AV1 and receiving dependency descriptors in the answer.' };
                }
                if (expected.length > 1) {
                    var accepted = /(?:^|\r?\n)a=simulcast:recv ([^\r\n]+)/.exec(section);
                    var rids = accepted ? accepted[1].trim().split(';') : [];
                    if (rids.length !== expected.length || expected.some(function (encoding, index) {
                        return rids[index] !== encoding.rid;
                    })) {
                        throw { name: 'NotSupportedError', message: 'The answer omitted, paused or replaced a simulcast encoding.' };
                    }
                }
                for (var j = 0; j < encodings.length; j++) {
                    if (expected[j] && expected[j].rid && expected[j].rid !== encodings[j].rid) {
                        throw { name: 'NotSupportedError', message: 'Negotiated video RID differs from its configuration.' };
                    }
                    if (_this.config.video.svc) {
                        if (encodings[j].scalabilityMode !== expected[j].scalabilityMode) {
                            throw { name: 'NotSupportedError', message: 'The browser did not retain the requested AV1 scalabilityMode.' };
                        }
                    } else if (av1) {
                        encodings[j].scalabilityMode = 'L1T1';
                    }
                }
                if (av1 && !_this.config.video.svc) {
                    await sender.setParameters(parameters);
                    if (sender.getParameters().encodings.some(function (encoding) {
                        return encoding.scalabilityMode !== 'L1T1';
                    })) {
                        throw { name: 'NotSupportedError', message: 'The browser did not retain non-layered AV1 encoding.' };
                    }
                }
                _logger.log('Video encodings negotiated:', sender.getParameters().encodings);
            }
        }

        async function _setCodecPreferences(type) {
            if (type === 'sender') {
                _videoEncodings();
            }
            var factory = type === 'sender' ? RTCRtpSender : RTCRtpReceiver;
            var preferences = _this.config.codecpreferences.map(function (mimeType) {
                return mimeType.toLowerCase();
            });
            var transceivers = _pc.getTransceivers();
            for (var i = 0; i < transceivers.length; i++) {
                var transceiver = transceivers[i];
                var track = transceiver[type].track;
                if (!track) {
                    continue;
                }

                var capabilities = factory.getCapabilities(track.kind);
                var codecs = [];
                preferences.forEach(function (mimeType) {
                    if (type === 'sender' && track.kind === 'video' && _this.config.video.svc && mimeType !== 'video/av1') {
                        return;
                    }
                    if (mimeType !== 'audio/opus' && mimeType !== 'video/h264' && mimeType !== 'video/h265' && mimeType !== 'video/av1') {
                        return;
                    }
                    if (capabilities && capabilities.codecs) {
                        var available = capabilities.codecs.slice();
                        if (type === 'sender' && mimeType === 'video/h264') {
                            // RFC 7742's common browser profile comes first.
                            // Preserve the caller's codec-family preference and
                            // keep every supported profile as a fallback.
                            var baseline = function (codec) {
                                var match = /(?:^|;)\s*profile-level-id=([0-9a-f]{6})(?:;|$)/i.exec(codec.sdpFmtpLine || '');
                                if (!match) { return 0; }
                                var value = parseInt(match[1], 16), id = value >>> 16, flags = value >>> 8 & 255;
                                return Number((id === 0x42 && (flags & 0x4f) === 0x40) ||
                                    (id === 0x4d && (flags & 0x8f) === 0x80) ||
                                    (id === 0x58 && (flags & 0xcf) === 0xc0));
                            };
                            available.sort(function (a, b) { return baseline(b) - baseline(a); });
                        }
                        available.forEach(function (codec) {
                            if (codec.mimeType.toLowerCase() !== mimeType) {
                                return;
                            }
                            if (mimeType === 'video/av1' &&
                                /(?:^|;)\s*profile=(?!0(?:;|$))/i.test(codec.sdpFmtpLine || '')) {
                                return;
                            }
                            if (mimeType === 'video/h264' &&
                                !/(?:^|;)\s*packetization-mode=1(?:;|$)/i.test(codec.sdpFmtpLine || '')) {
                                return;
                            }
                            codecs.push(codec);
                        });
                    }
                });
                if (codecs.length === 0) {
                    return Promise.reject({ name: 'NotSupportedError', message: 'No compatible ' + track.kind + ' codec.' });
                }
                if (track.kind === 'video') {
                    capabilities.codecs.forEach(function (codec) {
                        if (codec.mimeType.toLowerCase() === 'video/rtx') {
                            codecs.push(codec);
                        }
                    });
                }
                transceiver.setCodecPreferences(codecs);
            }
        }

        async function _setMaxBitrate(video = _this.constraints.video) {
            var senders = _pc ? _pc.getSenders() : [];
            for (var i = 0; i < senders.length; i++) {
                var sender = senders[i];
                if (!sender.track || sender.track.kind !== 'video' ||
                    !video || !video.maxBitrate) {
                    continue;
                }

                var bitrate = video.maxBitrate * 1000;
                var parameters = sender.getParameters();
                var configured = _this.config.video.encodings;
                var maximum = 0;
                configured.forEach(function (encoding) {
                    maximum = Math.max(maximum, encoding.maxBitrate || 0);
                });
                if (!parameters.encodings || parameters.encodings.length === 0) {
                    return Promise.reject({ name: 'InvalidStateError', message: 'Video sender encodings are unavailable.' });
                }
                if (parameters.encodings.length > 1 && maximum === 0) {
                    return Promise.reject({ name: 'TypeError', message: 'Simulcast encodings require explicit bitrate limits.' });
                }
                for (var j = 0; j < parameters.encodings.length; j++) {
                    var encoding = parameters.encodings[j];
                    var option = configured.find(function (item) { return item.rid === encoding.rid; });
                    if (parameters.encodings.length > 1 && !option) {
                        return Promise.reject({ name: 'InvalidModificationError', message: 'Negotiated video RID differs from its configuration.' });
                    }
                    var ratio = option && maximum ? option.maxBitrate / maximum : 1;
                    encoding.maxBitrate = Math.max(1, Math.round(bitrate * ratio));
                }
                await sender.setParameters(parameters);
                if (!_screensharing && parameters.encodings.length === 1) {
                    var hd = video.height >= 720;
                    var tuning = _cameraTuning;
                    if (!tuning || tuning.sender !== sender || tuning.ceiling !== bitrate || tuning.hd !== hd) {
                        tuning = _cameraTuning = { sender: sender, ceiling: bitrate, hd: hd, policy: new RTC.CameraAdaptation() };
                    }
                    if (hd || parameters.degradationPreference === 'maintain-resolution') {
                        await _preferCamera(tuning, hd ? tuning.policy.preference : 'balanced');
                    }
                } else { _cameraTuning = null; }
                _logger.log(`Set max bitrate: id=${_this.config.id}, stream=${_name}, value=${bitrate}`);
            }
        }

        async function _preferCamera(tuning, preference) {
            if (tuning.pending || tuning.unsupported || tuning.applied === preference) { return; }
            tuning.pending = true;
            try {
                var parameters = tuning.sender.getParameters();
                if (parameters.degradationPreference !== preference) {
                    parameters.degradationPreference = preference;
                    await tuning.sender.setParameters(parameters);
                }
                tuning.applied = preference;
            } catch (error) {
                tuning.unsupported = error.name === 'NotSupportedError' || error.name === 'TypeError';
                _logger.warn('Camera degradation preference: ' + error.name);
            } finally { tuning.pending = false; }
        }

        function _setJitterBufferTarget() {
            _pc.getReceivers().forEach(function (receiver) {
                if (receiver.track && receiver.track.kind === 'video') {
                    receiver.jitterBufferTarget = 300;
                }
            });
        }

        function _uuid() {
            if (!window.crypto || !window.crypto.getRandomValues) {
                throw { name: 'NotSupportedError', message: 'RTC identity requires secure randomness.' };
            }
            var bytes = new Uint8Array(16), value = '';
            window.crypto.getRandomValues(bytes);
            bytes[6] = (bytes[6] & 15) | 64;
            bytes[8] = (bytes[8] & 63) | 128;
            for (var i = 0; i < bytes.length; i++) {
                if (i === 4 || i === 6 || i === 8 || i === 10) {
                    value += '-';
                }
                value += ('0' + bytes[i].toString(16)).slice(-2);
            }
            return value;
        }

        function _sessionId() {
            if (!_connectionId) {
                _connectionId = _uuid();
            }
            return _connectionId;
        }

        async function _postParticipant(sdp, direction, generation, deadline) {
            if (!participation || _participant) {
                throw { name: 'InvalidStateError', message: 'RTC participant must belong to the owning RTC instance.' };
            }
            var ticket = participation.acquire(deadline, function (error) { _this.close(error.message); });
            _credentialReject = ticket.cancel;
            var participant;
            try {
                participant = await ticket.promise;
            } finally {
                if (_credentialReject === ticket.cancel) {
                    _credentialReject = undefined;
                }
            }
            if (_readyState !== State.CONNECTING || generation !== _generation || Date.now() >= deadline) {
                ticket.cancel();
                throw { name: 'AbortError', message: 'RTC participation was cancelled.' };
            }
            _participant = participant;
            var purpose = _screensharing ? 'screen' : _stream && _stream.getVideoTracks().length ? 'camera' : 'audio';
            var media = await participant.route(direction, _name, _sessionId(), deadline, purpose);
            if (_readyState !== State.CONNECTING || generation !== _generation || Date.now() >= deadline) {
                throw { name: 'AbortError', message: 'RTC media routing was cancelled.' };
            }
            _name = media.streamId;
            var url = media.url;
            // The independent proof already owns this exact technical ID. A
            // lost POST response can still trigger a bounded best-effort DELETE.
            _location = url + '/' + media.instanceId;
            _etag = '*';
            var result = await participant.send('POST', url, sdp, 'application/sdp', '', deadline, 1048576);
            var location = result.headers.get('Location'), target = new URL(url);
            if (!location || (result.headers.get('Content-Type') || '').split(';')[0].trim() !== 'application/sdp') {
                throw { name: 'DataError', message: 'Invalid product RTC negotiation response.' };
            }
            var resource = new URL(location, target);
            if (resource.origin !== target.origin || resource.username || resource.password || resource.search || resource.hash ||
                resource.href !== target.href + '/' + media.instanceId) {
                throw { name: 'SecurityError', message: 'Product RTC Location left its assigned endpoint.' };
            }
            _location = resource.href;
            _etag = result.headers.get('ETag');
            if (_readyState !== State.CONNECTING || generation !== _generation) {
                await _delete();
                throw { name: 'AbortError', message: 'RTC negotiation was cancelled.' };
            }
            _this.setProperty('@id', resource.pathname.split('/').pop());
            _this.setProperty('stream', _name);
            return result.body;
        }

        async function _post(url, sdp, direction) {
            if (_readyState !== State.CONNECTING) {
                throw { name: 'AbortError', message: 'RTC negotiation was cancelled.' };
            }
            var generation = ++_generation,
                deadline = Date.now() + _this.config.timeout,
                credentials;
            if (!Number.isSafeInteger(_this.config.timeout) || _this.config.timeout <= 0 || _this.config.timeout > 2147483647 ||
                (_this.config.credentials !== null && typeof _this.config.credentials !== 'function')) {
                throw { name: 'TypeError', message: 'Invalid RTC timeout or credentials configuration.' };
            }
            if (_this.config.participation !== null) {
                return _postParticipant(sdp, direction, generation, deadline);
            }
            var endpoint = new URL(url, document.baseURI);
            if (endpoint.username || endpoint.password || endpoint.hash ||
                (endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:') ||
                (location.protocol === 'https:' && endpoint.protocol !== 'https:')) {
                throw { name: 'SecurityError', message: 'Invalid RTC endpoint.' };
            }

            if (_this.config.credentials) {
                _sessionId();
                var controller = window.AbortController ? new AbortController() : null,
                    context = {
                        protocol: direction === 'publish' ? 'WHIP' : 'WHEP',
                        direction: direction,
                        streamId: _name,
                        connectionId: _connectionId,
                        instanceId: _connectionId,
                        operationId: _connectionId,
                        createdAt: String(Date.now()),
                        deadline: deadline,
                        signal: controller ? controller.signal : undefined,
                        generation: String(generation),
                        audio: direction === 'publish' && _stream.getAudioTracks().length > 0,
                        video: direction === 'publish' && _stream.getVideoTracks().length > 0,
                        purpose: _screensharing ? 'screen' : _stream && _stream.getVideoTracks().length ? 'camera' : 'audio',
                        url: endpoint.href,
                    };
                credentials = await new Promise(function (resolve, reject) {
                    var timer = setTimeout(function () {
                        finish({ name: 'TimeoutError', message: 'RTC credentials timed out.' });
                    }, Math.max(1, deadline - Date.now()));
                    function finish(error, value) {
                        if (_credentialReject !== cancel) {
                            return;
                        }
                        clearTimeout(timer);
                        _credentialReject = undefined;
                        if (error) {
                            if (controller) {
                                controller.abort();
                            }
                            reject(error);
                        } else {
                            resolve(value);
                        }
                    }
                    function cancel() {
                        finish({ name: 'AbortError', message: 'RTC credentials were cancelled.' });
                    }
                    _credentialReject = cancel;
                    Promise.resolve().then(function () {
                        if (_credentialReject !== cancel || _readyState !== State.CONNECTING) {
                            throw { name: 'AbortError', message: 'RTC credentials were cancelled.' };
                        }
                        return _this.config.credentials(context);
                    }).then(function (value) {
                        finish(null, value);
                    }, finish);
                });
                if (_readyState !== State.CONNECTING || generation !== _generation) {
                    throw { name: 'AbortError', message: 'RTC credentials were cancelled.' };
                }
                if (credentials && credentials.product === 'live') {
                    if (credentials.streamId !== _name) {
                        throw { name: 'DataError', message: 'Media routing changed the requested stream.' };
                    }
                    if (!utils.MediaRequest || !window.fetch || !window.AbortController ||
                        !window.ReadableStream || !window.TextDecoder) {
                        throw { name: 'NotSupportedError', message: 'Product live media requires streaming Fetch and cancellation.' };
                    }
                    _media = new utils.MediaRequest(credentials, context);
                    _name = _media.streamId;
                    _this.setProperty('stream', _name);
                    // Pre-bind the exact resource before POST. A lost response
                    // still leaves a bounded cleanup using only its own proof.
                    _location = _media.resource;
                    _etag = '*';
                    var currentMedia = _media, live;
                    _credentialReject = function () { if (controller) { controller.abort(); } };
                    try {
                        try {
                            live = await _requestLive('POST', currentMedia.url, sdp, 'application/sdp', '', deadline, 1048576);
                        } catch (error) {
                            if (!error.credentialExpired || _readyState !== State.CONNECTING || generation !== _generation) { throw error; }
                            await currentMedia.renew(_this.config.credentials);
                            if (_readyState !== State.CONNECTING || generation !== _generation) {
                                throw { name: 'AbortError', message: 'Live media renewal was cancelled.' };
                            }
                            live = await _requestLive('POST', currentMedia.url, sdp, 'application/sdp', '', deadline, 1048576);
                        }
                    } finally {
                        _credentialReject = undefined;
                    }
                    if (_readyState !== State.CONNECTING || generation !== _generation) {
                        throw { name: 'AbortError', message: 'Live media negotiation was cancelled.' };
                    }
                    var assigned = live.headers.get('Location');
                    if (!assigned || new URL(assigned, _media.url).href !== _media.resource ||
                        (live.headers.get('Content-Type') || '').split(';')[0].trim() !== 'application/sdp') {
                        throw { name: 'SecurityError', message: 'Live media response changed its assigned resource.' };
                    }
                    _etag = live.headers.get('ETag');
                    _this.setProperty('@id', _media.instanceId);
                    return live.body;
                }
                if (credentials && credentials.product !== undefined) {
                    throw { name: 'NotSupportedError', message: 'RTC product media requires the participation profile.' };
                }
                if (!credentials || typeof credentials.token !== 'string' || !credentials.token || credentials.token.length > 8192 ||
                    /[\s]/.test(credentials.token) || typeof credentials.url !== 'string' || !credentials.url ||
                    typeof credentials.streamId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(credentials.streamId) ||
                    credentials.streamId === '00000000-0000-0000-0000-000000000000' ||
                    !Number.isSafeInteger(credentials.connectBefore) || credentials.connectBefore <= Date.now() / 1000 ||
                    credentials.streamId !== _name) {
                    throw { name: 'DataError', message: 'Invalid RTC credentials.' };
                }
                var target = new URL(credentials.url, document.baseURI);
                if (target.username || target.password || target.hash ||
                    (target.protocol !== 'http:' && target.protocol !== 'https:') ||
                    ((location.protocol === 'https:' || endpoint.protocol === 'https:') && target.protocol !== 'https:')) {
                    throw { name: 'SecurityError', message: 'Invalid RTC credential endpoint.' };
                }
                endpoint = target;
                _name = credentials.streamId;
                _this.setProperty('stream', _name);
                _token = credentials.token;
                deadline = Math.min(deadline, credentials.connectBefore * 1000);
            } else {
                _token = utils.getCookie('token');
                if (!_token) {
                    throw { name: 'NotAllowedError', message: 'The application token cookie is missing.' };
                }
            }
            if (_readyState !== State.CONNECTING || generation !== _generation || Date.now() >= deadline) {
                throw { name: 'TimeoutError', message: 'RTC negotiation timed out.' };
            }
            url = endpoint.href;
            return new Promise(function (resolve, reject) {
                var xhr = new XMLHttpRequest();
                xhr.open('POST', url, true);
                xhr.timeout = Math.max(1, deadline - Date.now());
                xhr.setRequestHeader('Content-Type', 'application/sdp');
                xhr.setRequestHeader('Authorization', 'Bearer ' + _token);
                xhr.onreadystatechange = function () {
                    if (xhr.readyState !== 4 || xhr.status === 0) {
                        return;
                    }
                    if (_readyState !== State.CONNECTING || generation !== _generation) {
                        reject({ name: 'AbortError', message: 'RTC negotiation was cancelled.' });
                        return;
                    }
                    if (xhr.status < 200 || xhr.status > 299) {
                        reject({ name: 'NetworkError', message: xhr.status + ' ' + xhr.statusText });
                        return;
                    }

                    var location = xhr.getResponseHeader('Location');
                    if (!location) {
                        reject({ name: 'DataError', message: 'The RTC response has no Location.' });
                        return;
                    }
                    try {
                        var resource = new URL(location, endpoint);
                        if (resource.origin !== endpoint.origin || resource.username || resource.password || resource.hash ||
                            (xhr.responseURL && new URL(xhr.responseURL).origin !== endpoint.origin)) {
                            throw { name: 'SecurityError', message: 'RTC resource changed its origin.' };
                        }
                        _location = resource.href;
                    } catch (err) {
                        reject({ name: 'DataError', message: 'The RTC response has an invalid Location.' });
                        return;
                    }
                    _etag = xhr.getResponseHeader('ETag');
                    _this.setProperty('@id', new URL(_location).pathname.split('/').pop());
                    resolve(xhr.responseText);
                };
                xhr.onerror = function () {
                    reject({ name: 'NetworkError', message: 'Failed to negotiate the RTC stream.' });
                };
                xhr.ontimeout = function () {
                    reject({ name: 'TimeoutError', message: 'RTC negotiation timed out.' });
                };
                xhr.onabort = function () {
                    reject({ name: 'AbortError', message: 'RTC negotiation was cancelled.' });
                };
                xhr.onloadend = function () {
                    var index = utils.indexOf(_requests, xhr);
                    if (index !== -1) {
                        _requests.splice(index, 1);
                    }
                };
                _requests.push(xhr);
                xhr.send(sdp);
            });
        }

        async function _requestLive(method, url, body, type, etag, deadline, limit) {
            var media = _media;
            var legacyPatch = !media && method === 'PATCH' && _location && url === _location;
            if ((!legacyPatch && (!media || url !== (method === 'POST' ? media.url : media.resource))) ||
                _requests.length >= (method === 'DELETE' ? 33 : 32) ||
                (body !== undefined && (typeof body !== 'string' || body.length > 1048576))) {
                throw { name: 'InvalidAccessError', message: 'Invalid live media request.' };
            }
            deadline = Math.min(deadline, Date.now() + _this.config.timeout);
            if (method === 'POST') {
                deadline = Math.min(deadline, media.connectBefore * 1000);
            }
            if (deadline <= Date.now()) {
                throw { name: 'TimeoutError', message: 'Live media request timed out.' };
            }
            var controller = new AbortController(), headers = legacyPatch ? { Authorization: 'Bearer ' + _token } : media.headers(method), reader,
                timer = setTimeout(function () { controller.abort(); }, Math.max(1, deadline - Date.now()));
            if (type) {
                headers['Content-Type'] = type;
            }
            if (etag) {
                headers['If-Match'] = etag;
            }
            _requests.push(controller);
            try {
                var response = await fetch(url, {
                    method: method, headers: headers, body: body, signal: controller.signal,
                    credentials: 'omit', cache: 'no-store', redirect: 'error', mode: 'cors',
                });
                if (!response.ok || response.url !== url || response.redirected) {
                    throw { name: 'NetworkError', status: response.url === url && !response.redirected ? response.status : 0,
                        message: 'Live media request failed: status=' + response.status + '.',
                        credentialExpired: method === 'POST' && response.url === url && !response.redirected && utils.MediaRequest.expired(response) };
                }
                var decoder = new TextDecoder('utf-8', { fatal: true }), text = '', size = 0;
                if (response.body) {
                    reader = response.body.getReader();
                    while (true) {
                        var part = await reader.read();
                        if (part.done) {
                            break;
                        }
                        size += part.value.byteLength;
                        if (size > limit) {
                            throw { name: 'QuotaExceededError', message: 'Live media response exceeds its byte limit.' };
                        }
                        text += decoder.decode(part.value, { stream: true });
                    }
                }
                if (controller.signal.aborted || Date.now() >= deadline) {
                    throw { name: 'TimeoutError', message: 'Live media request did not finish before its deadline.' };
                }
                return { status: response.status, headers: response.headers, body: text + decoder.decode() };
            } finally {
                clearTimeout(timer);
                controller.abort();
                if (reader) {
                    reader.releaseLock();
                }
                var index = utils.indexOf(_requests, controller);
                if (index !== -1) {
                    _requests.splice(index, 1);
                }
            }
        }

        async function _patch(candidate) {
            if (_this.config.trickle !== true || !_location) {
                return;
            }
            if (_participant) {
                var result = await _participant.send('PATCH', _location,
                    candidate.candidate ? 'a=' + candidate.candidate + '\r\n' : 'a=end-of-candidates\r\n',
                    'application/trickle-ice-sdpfrag', _etag, Date.now() + _this.config.timeout, 4096);
                _etag = result.headers.get('ETag') || _etag;
                return;
            }
            if (_media) {
                var live = await _requestLive('PATCH', _location,
                    candidate.candidate ? 'a=' + candidate.candidate + '\r\n' : 'a=end-of-candidates\r\n',
                    'application/trickle-ice-sdpfrag', _etag, Date.now() + _this.config.timeout, 4096);
                _etag = live.headers.get('ETag') || _etag;
                return;
            }
            return new Promise(function (resolve, reject) {
                var xhr = new XMLHttpRequest();
                xhr.open('PATCH', _location, true);
                xhr.timeout = _this.config.timeout;
                xhr.setRequestHeader('Content-Type', 'application/trickle-ice-sdpfrag');
                xhr.setRequestHeader('Authorization', 'Bearer ' + _token);
                if (_etag) {
                    xhr.setRequestHeader('If-Match', _etag);
                }
                xhr.onreadystatechange = function () {
                    if (xhr.readyState !== 4 || xhr.status === 0) {
                        return;
                    }
                    if (xhr.status < 200 || xhr.status > 299) {
                        reject({ name: 'NetworkError', message: xhr.status + ' ' + xhr.statusText });
                        return;
                    }
                    _etag = xhr.getResponseHeader('ETag') || _etag;
                    resolve();
                };
                xhr.onerror = function () {
                    reject({ name: 'NetworkError', message: 'Failed to update the RTC candidate.' });
                };
                xhr.ontimeout = function () {
                    reject({ name: 'TimeoutError', message: 'RTC candidate update timed out.' });
                };
                xhr.onabort = function () {
                    reject({ name: 'AbortError', message: 'RTC candidate update was cancelled.' });
                };
                xhr.onloadend = function () {
                    var index = utils.indexOf(_requests, xhr);
                    if (index !== -1) {
                        _requests.splice(index, 1);
                    }
                };
                _requests.push(xhr);
                xhr.send(candidate.candidate ? 'a=' + candidate.candidate + '\r\n' : 'a=end-of-candidates\r\n');
            });
        }

        async function _delete() {
            if (!_location) {
                return;
            }
            var location = _location;
            _location = null;
            if (_participant) {
                await _participant.send('DELETE', location, undefined, '', _etag, Date.now() + _this.config.timeout, 4096);
                return;
            }
            if (_media) {
                await _requestLive('DELETE', location, undefined, '', _etag, Date.now() + _this.config.timeout, 4096);
                return;
            }

            return new Promise(function (resolve, reject) {
                var xhr = new XMLHttpRequest();
                xhr.open('DELETE', location, true);
                xhr.timeout = _this.config.timeout;
                xhr.setRequestHeader('Authorization', 'Bearer ' + _token);
                if (_etag) {
                    xhr.setRequestHeader('If-Match', _etag);
                }
                xhr.onreadystatechange = function () {
                    if (xhr.readyState !== 4 || xhr.status === 0) {
                        return;
                    }
                    if (xhr.status < 200 || xhr.status > 299) {
                        reject({ name: 'NetworkError', message: xhr.status + ' ' + xhr.statusText });
                        return;
                    }
                    resolve();
                };
                xhr.onerror = function () {
                    reject({ name: 'NetworkError', message: 'Failed to release the RTC stream.' });
                };
                xhr.ontimeout = function () {
                    reject({ name: 'TimeoutError', message: 'RTC stream release timed out.' });
                };
                xhr.send();
            });
        }

        _this.beauty = async function (enable, constraints) {
            var beauty = _beauty, generation = _generation;
            if (enable) {
                if (beauty.enabled()) { beauty.applyConstraints(constraints); return; }
                try {
                    await beauty.enable(_stream, constraints);
                    if (generation !== _generation || _beauty !== beauty) { throw { name: 'AbortError', message: 'Video effects change was cancelled.' }; }
                    await _this.replaceTrack(beauty.output(), false);
                } catch (error) {
                    beauty.disable();
                    throw error;
                }
            } else if (beauty.input()) {
                await _this.replaceTrack(beauty.input(), true);
                beauty.disable();
            }
        };

        _this.beautyEnabled = function () {
            return _beauty.enabled();
        };

        _this.play = async function (name) {
            if (_readyState !== State.CONNECTED) {
                return Promise.reject({ name: 'AbortError', message: 'RTC stream has been closed.' });
            }

            _quality = JambuKit.quality ? JambuKit.quality.session('rtc') : null;
            _readyState = State.CONNECTING;

            _name = name;

            _pc.addTransceiver('audio', { direction: 'recvonly' });
            _pc.addTransceiver('video', { direction: 'recvonly' });
            try {
                await _setCodecPreferences('receiver');
                var sdp = await setMediaOffer(_pc, true);
                var response = await _post(`${_this.config.whep}/${encodeURIComponent(_name)}`, sdp, 'play');
                var answer = new RTCSessionDescription({ type: 'answer', sdp: response });
                await _pc.setRemoteDescription(answer);
                if (_readyState !== State.CONNECTING) {
                    throw { name: 'AbortError', message: 'RTC negotiation was cancelled.' };
                }
                _negotiated = true;
                _flushCandidates();
            } catch (err) {
                if (_quality && err.name !== 'AbortError') { _quality.fail(err); }
                _this.close(err.message);
                _logger.error(`Failed to play: id=${_this.config.id}, stream=${_name}, error=${err}`);
                return Promise.reject(err);
            }

            if (_readyState !== State.CONNECTING) {
                return Promise.reject({ name: 'AbortError', message: 'RTC playback was cancelled.' });
            }
            _setJitterBufferTarget();
            _readyState = State.PLAYING;
            return Promise.resolve();
        };

        function _onNegotiationNeeded(e) {
            // We don't negotiate at this moment, until user called publish manually.
            _logger.log(`onNegotiationNeeded: id=${_this.config.id}, stream=${_name}`);
        }

        function _onTrack(e) {
            var stream = e.streams[0];
            _logger.log(`onTrack: id=${_this.config.id}, stream=${_name}, kind=${e.track.kind}, track=${e.track.id}, stream=${stream.id}`);

            _subscribing.push(e.track);
            _audiometer.update(stream);
            _stream = stream;
            if (_video.srcObject !== stream) {
                _video.srcObject = stream;
            }
            if (_quality && e.track.kind === 'video') { _quality.video(_video); }
            _video.play().catch(function (err) {
                if (err.name !== 'AbortError') {
                    _logger.warn(`Failed to play stream: id=${_this.config.id}, stream=${_name}, error=${err}`);
                }
            });
            _this.dispatchEvent(NetStatusEvent.NETSTATUS, {
                level: Level.STATUS,
                code: Code.NETSTREAM_PLAY_START,
                description: 'play start',
                info: {
                    track: e.track,
                    streams: e.streams,
                },
            });
        }

        function _onConnectionStateChange(e) {
            var pc = e.target;
            _logger.log(`onConnectionStateChange: id=${_this.config.id}, stream=${_name}, state=${pc.connectionState}`);

            if (pc !== _pc) { return; }
            _onIceConnectionStateChange(e);
            if (_quality) {
                if (pc.connectionState === 'connected') { _quality.ready(); }
                _quality.event('transport.state', 'trace', {
                    state: ['new', 'connecting', 'connected', 'disconnected', 'failed', 'closed'].indexOf(pc.connectionState),
                });
                if (pc.connectionState === 'closed' || (pc.connectionState === 'failed' && !_recovery)) { _quality.fail({}); _quality.close(true); }
            }
            switch (pc.connectionState) {
                case 'failed':
                    if (_recovery && ['failed', 'disconnected', 'checking'].includes(pc.iceConnectionState)) { break; }
                case 'closed':
                    _this.close(pc.connectionState);
                    break;
            }
        }

        function _onIceConnectionStateChange(e) {
            var pc = e.target;
            if (pc !== _pc || !_negotiated || !_location) { return; }
            if (!_recovery) {
                _recovery = new utils.IceRecovery(pc, {
                    available: function () { return !_sdpTask && !_sdpOffer && !_candidatePending; },
                    begin: function () { _candidates = []; _candidateBytes = 0; },
                    patch: async function (body) {
                        var args = ['PATCH', _location, body, 'application/trickle-ice-sdpfrag', '*',
                            Date.now() + _this.config.timeout, 65536];
                        var res = _participant ? await _participant.send(...args) : await _requestLive(...args);
                        return { status: res.status, etag: res.headers.get('ETag'), type: res.headers.get('Content-Type'), body: res.body };
                    },
                    commit: function (etag) { _etag = etag; },
                    flush: _flushCandidates,
                    observe: function (metrics) { if (_quality) { _quality.event('transport.recovery', 'info', metrics); } },
                    failed: function () { if (_quality) { _quality.fail({}); } _this.close('ICE recovery exhausted.'); },
                });
            }
            _recovery.changed();
        }

        function _onIceCandidate(e) {
            if (e.target !== _pc || _this.config.trickle !== true || _readyState === State.CLOSING || _readyState === State.CLOSED) {
                return;
            }
            var candidate = e.candidate;
            if (candidate == null) {
                candidate = {
                    candidate: '',
                    sdpMid: '',
                    sdpMLineIndex: 0,
                };
            }
            _logger.log(`onIceCandidate: id=${_this.config.id}, stream=${_name}, candidate=${candidate.candidate}, mid=${candidate.sdpMid}, mlineindex=${candidate.sdpMLineIndex}`);

            // ICE can arrive while credentials or POST are still pending.
            // Preserve it until the resource exists, with bounded memory.
            if (_candidates.length >= 64 || candidate.candidate.length > 4096 ||
                _candidateBytes + candidate.candidate.length > 65536) {
                _this.close('ICE candidate queue exceeded its limit.');
                return;
            }
            _candidates.push(candidate);
            _candidateBytes += candidate.candidate.length;
            _flushCandidates();
        }

        async function _flushCandidates() {
            if (!_negotiated || !_location || _candidatePending || _sdpTask || (_recovery && _recovery.busy())) {
                return;
            }
            _candidatePending = true;
            try {
                // Serialize PATCH so each request consumes the latest ETag.
                while (_negotiated && _location && !_sdpTask && _candidates.length) {
                    var candidate = _candidates.shift();
                    _candidateBytes -= candidate.candidate.length;
                    await _patch(candidate);
                }
            } catch (err) {
                if (_readyState !== State.CLOSING && _readyState !== State.CLOSED) {
                    _logger.error('Failed to send ICE candidate: ' + err.name + '.');
                    _this.close('ICE candidate update failed.');
                }
            } finally {
                _candidatePending = false;
            }
        }

        _this.record = async function (filename, ondata) {
            if (!_stream || _readyState === State.CLOSING || _readyState === State.CLOSED || _recordPending || _writer) {
                throw { name: 'InvalidStateError', message: 'The stream is unavailable or a recording is already active.' };
            }
            if (typeof MediaRecorder !== 'function') {
                throw { name: 'NotSupportedError', message: 'This browser does not support MediaRecorder.' };
            }
            var stream = _stream, generation = _generation,
                deadline = Date.now() + _saver.config.startTimeout,
                recorder, writer, tailWrite, resolveStop, rejectStop;
            _recordPending = true;
            try {
                if (ondata === undefined) { await _saver.register(); }
                if (generation !== _generation || _stream !== stream || _readyState === State.CLOSING || _readyState === State.CLOSED) {
                    throw { name: 'AbortError', message: 'The stream closed before recording was ready.' };
                }
                if (Date.now() >= deadline) {
                    throw { name: 'TimeoutError', message: 'Recording setup exceeded its deadline.' };
                }
                recorder = new MediaRecorder(stream);
                var source = {
                    close: function (writeFinal) {
                        tailWrite = writeFinal;
                        return new Promise(function (resolve, reject) {
                            resolveStop = resolve;
                            rejectStop = reject;
                            if (recorder.state === 'inactive') { resolve(); } else { recorder.stop(); }
                        });
                    },
                    abort: function () {
                        if (recorder.state !== 'inactive') { recorder.stop(); }
                        if (resolveStop) { resolveStop(); }
                    },
                    release: function () {
                        recorder.removeEventListener('dataavailable', onData);
                        recorder.removeEventListener('stop', onStop);
                        recorder.removeEventListener('error', onError);
                        tailWrite = resolveStop = rejectStop = null;
                    },
                };
                writer = _saver.record(filename, source, ondata, deadline);
                _writer = writer;
                recorder.addEventListener('dataavailable', onData);
                recorder.addEventListener('stop', onStop);
                recorder.addEventListener('error', onError);
                recorder.start(200);
                return writer;
            } catch (err) {
                if (writer) { writer.abort(err); }
                throw { name: err.name || 'OperationError', message: err.message || String(err) };
            } finally {
                _recordPending = false;
            }

            function onData(e) {
                if (!e.data || !e.data.size || writer.readyState === WriterState.END) { return; }
                // Blob bytes are charged before conversion and remain in the ordered writer queue.
                if (!tailWrite) { writer.start(); }
                if (tailWrite) { tailWrite(e.data); } else { writer.write(e.data); }
            }
            function onStop() {
                if (resolveStop) { resolveStop(); } else { writer.close(); }
            }
            function onError(e) {
                var err = e.error || { name: 'OperationError', message: 'The media recorder failed.' };
                if (rejectStop) { rejectStop(err); }
                writer.abort(err);
            }
        };

        function _onWriterStart(e) {
            if (_writer === e.srcElement) { _this.forward(e); }
        }

        function _onWriterEnded(e) {
            if (_writer === e.srcElement) { _writer = null; }
            _this.forward(e);
        }

        _this.getTransceivers = function () {
            return _pc.getTransceivers();
        };

        _this.getSenders = function () {
            return _pc.getSenders();
        };

        _this.getReceivers = function () {
            return _pc.getReceivers();
        };

        _this.volume = function () {
            return _audiometer.volume();
        };

        _this.measureAudio = function () {
            return _audiometer.measure();
        };

        _this.enabled = function (kind, value) {
            if (_stream) {
                _stream.getTracks().forEach(function (track) {
                    if (track.kind === kind) {
                        track.enabled = !!value && (kind !== 'audio' || _audioAllowed);
                    }
                });
            }
            return _stream ? _stream.getTracks().some(function (track) {
                return track.kind === kind && track.enabled;
            }) : false;
        };

        _this.stream = function () {
            return _stream;
        };

        _this.getStats = async function () {
            var quality = _quality;
            return await _pc.getStats().then((report) => {
                if (quality && quality === _quality) { quality.stats(report); }
                report.forEach((item) => {
                    _stats.parse(item);
                    var tuning = _cameraTuning;
                    if (tuning && tuning.hd && !tuning.unsupported && _readyState === State.PUBLISHING &&
                        item.type === 'outbound-rtp' && item.kind === 'video' && tuning.sender.track?.enabled) {
                        var transport = report.get(item.transportId);
                        var pair = transport && report.get(transport.selectedCandidatePairId);
                        _preferCamera(tuning, tuning.policy.observe(item, pair, tuning.ceiling));
                    }
                });
                return Promise.resolve(_stats.report);
            }).catch((err) => {
                _logger.warn(`Failed to getStats: id=${_this.config.id}, stream=${_name}, error=${err}`);
            });
        };

        _this.setProperty = function (key, value) {
            _properties[key] = value;
        };

        _this.getProperty = function (key) {
            return _properties[key];
        };

        _this.state = function () {
            return _readyState;
        };

        _this.element = function () {
            return _video;
        };

        _this.close = function (reason) {
            switch (_readyState) {
                case State.INITIALIZED:
                case State.CONNECTING:
                case State.CONNECTED:
                case State.PUBLISHING:
                case State.PLAYING:
                    _readyState = State.CLOSING;
                    if (_recovery) { _recovery.close(); _recovery = null; }
                    if (_quality) { _quality.close(false); _quality = null; }
                    if (_writer) { _writer.close(); }
                    _captures.forEach(function (capture) {
                        capture.track.removeEventListener('ended', _onCaptureEnded);
                        capture.track.stop();
                    });
                    _captures = [];
                    _beauty.disable();
                    _generation++;
                    _negotiated = false;
                    _sdpOffer = undefined;
                    _candidates = [];
                    _candidateBytes = 0;
                    if (_credentialReject) {
                        _credentialReject();
                    }

                    var requests = _requests.slice(0);
                    for (var i = 0; i < requests.length; i++) {
                        requests[i].abort();
                    }
                    _requests = [];
                    var participant = _participant;
                    if (participant) {
                        participant.abort();
                    }
                    _delete().catch(function (err) {
                        _logger.warn('Failed to release RTC resource: ' + err.message);
                    }).finally(function () {
                        if (participant) {
                            participant.release();
                        }
                        if (_participant === participant) {
                            _participant = undefined;
                        }
                        _media = undefined;
                    });

                    var senders = _pc ? _pc.getSenders() : [];
                    senders.forEach(function (sender) {
                        var track = sender.track;
                        if (track) {
                            _this.dispatchEvent(NetStatusEvent.NETSTATUS, {
                                level: Level.STATUS,
                                code: Code.NETSTREAM_UNPUBLISH_SUCCESS,
                                description: 'unpublish success',
                                info: {
                                    track: track.id,
                                },
                            });
                        }
                    });
                    var receivers = _pc ? _pc.getReceivers() : [];
                    receivers.forEach(function (receiver) {
                        var track = receiver.track;
                        if (track) {
                            _this.dispatchEvent(NetStatusEvent.NETSTATUS, {
                                level: Level.STATUS,
                                code: Code.NETSTREAM_PLAY_STOP,
                                description: 'play stop',
                                info: {
                                    track: track.id,
                                },
                            });
                        }
                    });
                    if (_videomixer) {
                        _videomixer.forEach(function (element) {
                            if (element.srcObject) {
                                element.srcObject.getTracks().forEach(function (track) {
                                    track.stop();
                                });
                            }
                        });
                        _videomixer.stop();
                        _videomixer = undefined;
                    }
                    if (_writer) {
                        _writer.close();
                        _writer = null;
                    }
                    // File draining is local and bounded; media release never waits for it.
                    _saver.destroy();
                    _saver.removeEventListener(Event.ERROR, _this.forward);
                    _saver.removeEventListener(Event.CHANGE, _this.forward);
                    _saver.removeEventListener(SaverEvent.WRITERSTART, _onWriterStart);
                    _saver.removeEventListener(SaverEvent.WRITEREND, _onWriterEnded);
                    if (_stream) {
                        _stream.getTracks().forEach(function (track) {
                            _logger.log(`Stopping track: id=${_this.config.id}, stream=${_name}, kind=${track.kind}, id=${track.id}, label=${track.label}`);
                            track.stop();
                        });
                    }
                    if (_pc) {
                        _pc.removeEventListener('negotiationneeded', _onNegotiationNeeded);
                        _pc.removeEventListener('track', _onTrack);
                        _pc.removeEventListener('connectionstatechange', _onConnectionStateChange);
                        _pc.removeEventListener('iceconnectionstatechange', _onIceConnectionStateChange);
                        _pc.removeEventListener('icecandidate', _onIceCandidate);
                        _pc.close();
                        _pc = undefined;
                    }
                    _subscribing = [];
                    _audiometer.stop();

                    _this.dispatchEvent(Event.RELEASE, { reason: reason });
                    _readyState = State.CLOSED;
                    _stream = null;
                    _video.srcObject = null;
                    break;
            }
        };

        _init();
    }

    NetStream.prototype = Object.create(EventDispatcher.prototype);
    NetStream.prototype.constructor = NetStream;
    NetStream.prototype.kind = 'signaling';
    NetStream.prototype.CONF = _default;

    RTC.NetStream = NetStream;
})(JambuKit);

