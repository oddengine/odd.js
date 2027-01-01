var utils = JambuKit.utils,
    Kernel = JambuKit.Kernel,
    events = JambuKit.events,
    Event = events.Event,
    IMEvent = events.IMEvent,
    NetStatusEvent = events.NetStatusEvent,
    SaverEvent = events.SaverEvent,
    Level = events.Level,
    Code = events.Code,
    IM = JambuKit.IM,
    RTC = JambuKit.RTC,
    Constraints = RTC.Constraints,

    _api = document.querySelector('meta[name="odd-api"]').content.replace(/\/$/, ''),
    _account = new AccountClient(_api),
    _session,
    _renewal,
    _hasIM = !!(IM && JambuKit.im && IM.Protocol),
    _joinedChannel,
    _channelGeneration = 0,
    _playbackURL,
    _detected = false,
    _preview,
    _writer;

var im;

async function onJoinClick() {
    var channel = _value('in_channel', '').trim().toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(channel)) {
        _status('Enter a channel UUID.');
        return;
    }
    if (_el('in_channel').readOnly) { return; }
    onLeaveClick();
    var generation = _channelGeneration;
    _setValue('in_channel', channel);
    _el('in_channel').readOnly = true;
    _status('Joining...');
    try {
        var session = await _request('/session');
        if (generation !== _channelGeneration) { return; }
        if (!_hasIM || !session.im) { throw new Error('IM is unavailable.'); }
        await _request('/channels/' + encodeURIComponent(channel) + '/members/me', 'PUT');
        if (generation !== _channelGeneration) { return; }
        _session = session;
        var client = im = JambuKit.im.create();
        client.addEventListener(IMEvent.MESSAGE, onMessage);
        client.addEventListener(IMEvent.NOTIFY, onNotify);
        client.addEventListener(Event.CLOSE, onClose);
        await client.setup({
            url: session.im.url,
            credentials: function (context) {
                return _request('/session/im-ticket', 'POST', {
                    audience: session.im.audience,
                    connectionId: context.connectionId,
                    generation: context.generation,
                    channelId: channel,
                });
            },
        });
        if (client !== im) { return; }
        // Room chat is a live broadcast. Each viewer still selects a stream ID
        // explicitly for WHEP and obtains separate playback credentials.
        await client.subscribe({ type: 'room', id: channel }, {
            actions: IM.Protocol.Action.MESSAGE_SUBSCRIBE | IM.Protocol.Action.MESSAGE_PUBLISH,
        });
        if (client !== im) { return; }
        _joinedChannel = channel;
        _setValue('in_nick', client.userId());
        _el('send').disabled = false;
        _scheduleRenewal();
        _status('Joined. Share your published stream ID with the other participant.');
    } catch (err) {
        if (generation !== _channelGeneration) { return; }
        onLeaveClick();
        _status('Could not join. Check sign-in and room permissions, then retry.');
        _imError(err);
    }
}

function onLeaveClick() {
    _channelGeneration++;
    var client = im;
    im = _session = _joinedChannel = undefined;
    clearTimeout(_renewal);
    _el('in_channel').readOnly = false;
    _el('send').disabled = true;
    _el('messages').textContent = '';
    _setValue('in_nick', '');
    _setValue('in_message', '');
    _setValue('in_data', '');
    if (client) { client.destroy(); }
    onStopRecordClick();
    _writer = undefined;
    onStopPreviewClick();
    rtc.stop();
    _setValue('in_file', '');
    onPlaybackChange();
    _status('Disconnected. Join to connect again.');
}

// Explicit AV1/SVC opt-in; browser support is checked by the SDK.
var _rtcOptions = new URLSearchParams(location.search);
var _simulcast = _rtcOptions.get('simulcast') === '1';
var _svc = _rtcOptions.get('svc') === '1';
var _av1 = _svc || _rtcOptions.get('av1') === '1';

var rtc = JambuKit.rtc.create();
rtc.addEventListener(NetStatusEvent.NETSTATUS, onStatus);
rtc.addEventListener(Event.CLOSE, onClose);
rtc.setup({
    credentials: _credentials,
    profile: sl_profiles.value || '180P_1',
    whip: location.protocol + '//' + location.host + '/whip/live',
    whep: location.protocol + '//' + location.host + '/whep/live',
    // ?av1=1 requests a full AV1 stream. ?svc=1 selects AV1 L3T3_KEY.
    // ?simulcast=1 gives each encoding its own RID and bitrate, with or without SVC.
    // Changing the codec or number of layers requires a new publication.
    video: {
        simulcast: _simulcast,
        svc: _svc,
        encodings: (_simulcast ? [
            {
                rid: 'high',
                scaleResolutionDownBy: 1,
                maxBitrate: 1200000,
                maxFramerate: 30,
            },
            {
                rid: 'medium',
                scaleResolutionDownBy: 2,
                maxBitrate: 400000,
                maxFramerate: 30,
            },
            {
                rid: 'low',
                scaleResolutionDownBy: 4,
                maxBitrate: 150000,
                maxFramerate: 15,
            },
        ] : _svc ? [{ maxBitrate: 1200000 }] : []).map(function (encoding) {
            if (_svc) {
                encoding.scalabilityMode = 'L3T3_KEY';
            }
            return encoding;
        }),
    },
    codecpreferences: _av1 ? ['audio/opus', 'video/AV1'] : [
        'audio/opus',
        'video/H264',
        'video/H265',
        'video/rtx',
    ],
});

(async function () {
    window.addEventListener('beforeunload', onLeaveClick);
    getProfiles();
    await getDevices();
})();

function getProfiles() {
    var labels = ['1080P_1', '720P_1', '540P_1', '360P_1', '180P_1'];
    for (var i = 0; i < labels.length; i++) {
        var label = labels[i];
        var option = utils.createElement('option');
        option.selected = i === 4 ? 'selected' : undefined;
        option.value = label;
        option.innerHTML = label;
        sl_profiles.appendChild(option);
    }
}

async function getDevices() {
    if (_detected === false) {
        try {
            var cameras = await RTC.getCameras(rtc.logger);
            for (var i = 0; i < cameras.length; i++) {
                var device = cameras[i];
                var option = utils.createElement('option');
                option.value = device.deviceId;
                option.innerHTML = device.label;
                sl_cameras.appendChild(option);
            }
            var microphones = await RTC.getMicrophones(rtc.logger);
            for (var i = 0; i < microphones.length; i++) {
                var device = microphones[i];
                var option = utils.createElement('option');
                option.value = device.deviceId;
                option.innerHTML = device.label;
                sl_microphones.appendChild(option);
            }
            _detected = true;
        } catch (err) {
            console.warn(`Failed to get devices: ${err}`);
        }
    }
}

function onPreviewClick(e) {
    if (_preview) {
        console.warn(`Already previewing.`);
        return;
    }

    var constraints = utils.extendz({}, Constraints[sl_profiles.value || '180P_1'], {
        video: { deviceId: sl_cameras.value },
        audio: { deviceId: sl_microphones.value },
    });
    if (ch_enablevideo.checked === false) {
        utils.extendz(constraints, { video: false });
    }
    if (ch_enableaudio.checked === false) {
        utils.extendz(constraints, { audio: false });
    }
    var screensharing = sl_mode.value > 0;
    var withcamera = sl_mode.value == 2;

    rtc.preview(constraints, screensharing, withcamera).then(function (ns) {
        ns.addEventListener(Event.RELEASE, function (e) {
            var video = e.srcElement.element();
            try {
                view.removeChild(video);
            } catch (err) {
                console.warn(`${err}`);
            }
            if (_preview === ns) { _preview = undefined; }
        });
        _preview = ns;

        var video = ns.element();
        video.setAttribute('controls', '');
        video.classList[_checked('ch_enablemirror', false) ? 'add' : 'remove']('mirror');
        video.muted = true;
        video.srcObject = ns.stream();
        video.play().catch(function (err) {
            console.warn(`${err}`);
        });
        view.appendChild(video);

        if (_checked('ch_enablevideo', true) && !Kernel.isAppleWebKit) {
            ns.beauty(true, {
                brightness: _value('rg_brightness', 0.5),
                smoothness: _value('rg_smoothness', 1.0),
            });
        }
    }).catch(function (err) {
        console.warn(`${err}`);
    });
}

function onStopPreviewClick(e) {
    if (_preview) {
        _preview.close('stop previewing');
        _preview = undefined;
    }
}

function onPublishClick(e) {
    if (!_joinedChannel) { _status('Join a room before publishing.'); return; }
    var constraints = utils.extendz({}, Constraints[sl_profiles.value || '180P_1'], {
        video: { deviceId: sl_cameras.value },
        audio: { deviceId: sl_microphones.value },
    });
    if (ch_enablevideo.checked === false) {
        utils.extendz(constraints, { video: false });
    }
    if (ch_enableaudio.checked === false) {
        utils.extendz(constraints, { audio: false });
    }
    var screensharing = sl_mode.value > 0;
    var withcamera = sl_mode.value == 2;

    if (_preview) {
        var preview = _preview;
        return preview.publish().then(function () {
            if (_preview === preview) { _preview = undefined; }
        }).catch(function (err) {
            console.warn(`${err}`);
        });
    }

    rtc.publish(constraints, screensharing, withcamera).then(function (ns) {
        ns.addEventListener(Event.RELEASE, function (e) {
            var video = e.srcElement.element();
            try {
                view.removeChild(video);
            } catch (err) {
                console.warn(`${err}`);
            }
        });

        var video = ns.element();
        video.setAttribute('controls', '');
        video.classList[_checked('ch_enablemirror', false) ? 'add' : 'remove']('mirror');
        video.muted = true;
        video.srcObject = ns.stream();
        video.play().catch(function (err) {
            console.warn(`${err}`);
        });
        view.appendChild(video);

        // if (ch_enablevideo.checked && !Kernel.isAppleWebKit) {
        //     ns.beauty(true, {
        //         brightness: rg_brightness.value,
        //         smoothness: rg_smoothness.value,
        //     });
        // }
    }).catch(function (err) {
        console.warn(`${err}`);
    });
}

function onAudioEnableChange(e) {
    utils.forEach(rtc.publishing, function (_, ns) {
        ns.getSenders().forEach((sender) => {
            var track = sender.track;
            if (track && track.kind === 'audio') {
                track.enabled = ch_enableaudio.checked;
            }
        });
    });
}

function onVideoEnableChange(e) {
    utils.forEach(rtc.publishing, function (_, ns) {
        ns.getSenders().forEach((sender) => {
            var track = sender.track;
            if (track && track.kind === 'video') {
                track.enabled = ch_enablevideo.checked;
            }
        });
    });
}

function onMirrorEnableChange(e) {
    utils.forEach(rtc.publishing, function (_, ns) {
        var video = ns.element();
        video.classList[_checked('ch_enablemirror', false) ? 'add' : 'remove']('mirror');
    });
}

function onChangeProfileClick(e) {
    utils.forEach(rtc.publishing, function (_, ns) {
        ns.setProfile(sl_profiles.value);
    });
}

function onChangeCameraClick(e) {
    utils.forEach(rtc.publishing, function (_, ns) {
        ns.setCamera(sl_cameras.value);
    });
}

function onChangeMicrophoneClick(e) {
    utils.forEach(rtc.publishing, function (_, ns) {
        ns.setMicrophone(sl_microphones.value);
    });
}

function onUnpublishClick(e) {
    utils.forEach(rtc.publishing, function (name) {
        rtc.stop(name);
    });
}

function onPlayClick(e) {
    if (!_joinedChannel) { _status('Join a room before playing.'); return; }
    play(in_data.value.trim());
}

function play(name) {
    if (name === '') {
        rtc.logger.warn('Stream id is empty.');
        return;
    }
    rtc.play(name).then(function (ns) {
        ns.addEventListener(NetStatusEvent.NETSTATUS, function (e) {
            switch (e.data.code) {
                case Code.NETSTREAM_PLAY_START:
                    _attachVideo(e.srcElement, e.data.info.streams[0]);
                    break;
            }
        });
        ns.addEventListener(Event.RELEASE, function (e) {
            _detachVideo(e.srcElement.element());
        });
        if (ns.stream()) {
            _attachVideo(ns, ns.stream());
        }
    }).catch(function (err) {
        console.warn(`${err}`);
    });
}

function onStopClick(e) {
    var name = in_data.value.trim();
    if (name && rtc.subscribing[name]) { rtc.stop(name); }
}

function onStatus(e) {
    var level = e.data.level;
    var code = e.data.code;
    var description = e.data.description;
    var info = e.data.info;
    var method = { status: 'log', warning: 'warn', error: 'error' }[level];
    rtc.logger[method](`onStatus: level=${level}, code=${code}, description=${description}, info=`, info);

    if (code === Code.NETSTREAM_PUBLISH_START) {
        _setValue('in_data', info.stream);
    }
}

function _imError(err) {
    rtc.logger.warn(`IM request failed: ${err}`);
}

function _status(text) {
    _el('status').textContent = text;
}

async function onSend(e) {
    e.preventDefault();
    var input = _el('in_message'), text = input.value.trim(), client = im;
    if (!text || !_joinedChannel || _el('send').disabled) { return; }
    _el('send').disabled = true;
    try {
        await client.send({ type: 'room', id: _joinedChannel }, text);
        if (client === im && input.value.trim() === text) { input.value = ''; }
    } catch (err) {
        if (client === im) { _status('Message not sent. Check your room permissions.'); }
    } finally {
        if (client === im) { _el('send').disabled = false; }
    }
}

function onMessage(e) {
    var data = e.data;
    if (e.srcElement !== im || !_joinedChannel || !data.target || data.target.type !== 'room' ||
        data.target.id !== _joinedChannel || !data.sender || typeof data.content !== 'string') { return; }
    var list = _el('messages'), row = document.createElement('li');
    row.textContent = data.sender.id + '  ' + data.content;
    if (list.children.length >= 100) { list.removeChild(list.firstElementChild); }
    list.appendChild(row);
    list.scrollTop = list.scrollHeight;
}

function onNotify(e) {
    if (e.srcElement !== im || !_joinedChannel) { return; }
    var payload = e.data.payload;
    if (e.data.event === IM.Protocol.Event.IM_SUBSCRIBE_STOP && payload && payload.target &&
        payload.target.type === 'room' && payload.target.id === _joinedChannel) {
        onLeaveClick();
        _status('Room subscription ended. Check access before joining again.');
    }
}

function onClose(e) {
    if (im && e.srcElement === im) { onLeaveClick(); }
}

function onPlaybackChange() {
    var video = _el('replay'), file = _el('in_file').files[0];
    if (_playbackURL) {
        video.pause();
        video.removeAttribute('src');
        video.load();
        URL.revokeObjectURL(_playbackURL);
        _playbackURL = undefined;
    }
    video.hidden = !file;
    if (file) {
        if (!/\.(webm|mp4|m4a|ogg|wav)$/i.test(file.name)) {
            video.hidden = true;
            _status('Choose a saved WebM, MP4, M4A, Ogg or WAV file.');
            return;
        }
        _playbackURL = URL.createObjectURL(file);
        video.src = _playbackURL;
    }
}

async function onRecordClick(e) {
    if (_writer && _writer.readyState !== JambuKit.utils.StreamWriter.WriterState.END) { return; }
    try {
        for (var i in rtc.publishing) {
            var ns = rtc.publishing[i];
            // File completion is local; it never gates stream release or hangs up the call.
            var generation = _channelGeneration;
            // Ask for consent before recording. Local replay needs the downloaded
            // file. A managed recording has its own task and asset lifecycle.
            var writer = await ns.record('vod.webm');
            if (generation !== _channelGeneration) { writer.close(); return; }
            _writer = writer;
            _status('Recording this publisher locally. Stop to finish the download.');
            _writer.addEventListener(SaverEvent.WRITEREND, onWriterEnd);
            return;
        }
        _status('Publish before starting a local recording.');
    } catch (err) {
        if (generation === _channelGeneration) { _status('Local recording unavailable. Check browser support and disk space.'); }
    }
}

function onStopRecordClick(e) {
    if (_writer) { _writer.close(); }
}

function onWriterEnd(e) {
    e.srcElement.removeEventListener(SaverEvent.WRITEREND, onWriterEnd);
    if (_writer === e.srcElement && _joinedChannel) { _status('Local recording ended. Result: ' + e.data.outcome); }
    if (_writer === e.srcElement) { _writer = undefined; }
}

function onBrightnessChange(e) {
    utils.forEach(rtc.publishing, function (_, ns) {
        if (ns.constraints.video && ns.beautyEnabled()) {
            ns.beauty(true, {
                brightness: _value('rg_brightness', 0.5),
            });
        }
    });
}

function onSmoothnessChange(e) {
    utils.forEach(rtc.publishing, function (_, ns) {
        if (ns.constraints.video && ns.beautyEnabled()) {
            ns.beauty(true, {
                smoothness: _value('rg_smoothness', 1.0),
            });
        }
    });
}

function _el(id) {
    return document.getElementById(id);
}

function _value(id, value) {
    var element = _el(id);
    return element ? element.value : value;
}

function _checked(id, value) {
    var element = _el(id);
    return element ? element.checked : value;
}

function _setValue(id, value) {
    var element = _el(id);
    if (element) {
        element.value = value;
    }
}

function _attachVideo(ns, stream) {
    var video = ns.element();
    video.setAttribute('controls', '');
    video.srcObject = stream;

    video.play().catch(function (err) {
        switch (err.name) {
            case 'AbortError':
                rtc.logger.debug(err.name + ': ' + err.message);
                break;
            case 'NotAllowedError':
                if (video.muted == false) {
                    video.muted = true;
                    video.play().catch(function (err) {
                        rtc.logger.warn(`${err}`);
                    });
                    break;
                }
            default:
                rtc.logger.error('Unexpected error occured, ' + err.name + ': ' + err.message);
                break;
        }
    });
    video.controls = false;

    if (video.parentNode !== view) {
        view.appendChild(video);
    }
}

function _detachVideo(video) {
    if (video && video.parentNode) {
        video.parentNode.removeChild(video);
    }
}

// In a visible level meter, read ns.measureAudio() at display time. Its state
// distinguishes muted and unavailable from a live value of 0. Stop sampling
// when hidden or detached. ns.volume() returns 0 for all three cases.

async function _request(path, method, body, signal) {
    // The RTC credential callback already has a deadline and a cancellation signal.
    if (signal) { return _account.request(path, method, body, signal); }
    var controller = new AbortController(),
        timer = setTimeout(function () { controller.abort(); }, rtc.config.timeout);
    try {
        return await _account.request(path, method, body, controller.signal);
    } finally {
        clearTimeout(timer);
    }
}

async function _credentials(context) {
    var channel = _joinedChannel, generation = _channelGeneration;
    if (!channel) {
        throw new Error('Sign in and select a channel before publishing or playing.');
    }
    // A room change can race either HTTP response. Bind the grant to the
    // selected room even when the account has access to several rooms.
    function checkRoom() {
        if (generation !== _channelGeneration || channel !== _joinedChannel || (context.signal && context.signal.aborted)) {
            throw new DOMException('Room session ended', 'AbortError');
        }
    }
    checkRoom();
    if (!_session.im.media) {
        throw new Error('Media signing is not enabled in the account authority configuration.');
    }
    var stream = context.streamId;
    if (context.direction === 'publish') {
        var resource = await _request('/channels/' + encodeURIComponent(channel) + '/streams', 'POST', {
            requestId: context.connectionId,
            purpose: context.purpose,
            audio: context.audio,
            video: context.video,
        }, context.signal);
        checkRoom();
        stream = resource.id;
    }
    var result = await _request('/streams/' + encodeURIComponent(stream) + '/credentials', 'POST', {
        channelId: channel,
        protocol: context.protocol,
        direction: context.direction,
        connectionId: context.connectionId,
        generation: context.generation,
    }, context.signal);
    checkRoom();
    return result;
}

function _scheduleRenewal() {
    clearTimeout(_renewal);
    if (!im || !_joinedChannel) {
        return;
    }
    var client = im;
    _renewal = setTimeout(async function () {
        if (im !== client) {
            return;
        }
        try {
            var token = await _request('/session/reauth-token', 'POST', { audience: _session.im.audience });
            if (im !== client) {
                return;
            }
            await client.reauth(token.token);
            if (im === client) { _scheduleRenewal(); }
        } catch (err) {
            if (im !== client) { return; }
            _imError(err);
            client.close();
        }
    }, Math.max(1000, _session.im.leaseMilliseconds - _session.im.renewBeforeMilliseconds));
}
