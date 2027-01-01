(function (JambuKit) {
    var utils = JambuKit.utils,
        Logger = utils.Logger,
        events = JambuKit.events,
        EventDispatcher = events.EventDispatcher,
        Event = events.Event,
        NetStatusEvent = events.NetStatusEvent,
        TimerEvent = events.TimerEvent,
        Level = events.Level,
        Code = events.Code,

        State = {
            INITIALIZED: 'initialized',
            CONNECTING: 'connecting',
            CONNECTED: 'connected',
            PUBLISHING: 'publishing',
            PLAYING: 'playing',
            CLOSING: 'closing',
            CLOSED: 'closed',
        },

        _id = 0,
        _instances = {},
        _default = {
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

    function RTC(id, logger) {
        var _audioAllowed = true;
        var _this = this,
            _id = id,
            _logger = logger instanceof utils.Logger ? logger : new utils.Logger(id, logger),
            _stats,
            _participation,
            _pending = [],
            _readyState;

        EventDispatcher.call(this, 'RTC', { id: id, logger: _logger }, [Event.BIND, Event.READY, Event.ERROR, Event.RELEASE, Event.CLOSE], NetStatusEvent);

        function _init() {
            _this.logger = _logger;
            _this.publishing = {};
            _this.subscribing = {};
            _readyState = State.INITIALIZED;
        }

        _this.id = function () {
            return _id;
        };

        _this.setup = async function (config) {
            if (_readyState !== State.INITIALIZED) {
                return Promise.reject({ name: 'InvalidStateError', message: 'RTC cannot be setup in state ' + _readyState + '.' });
            }

            _this.config = utils.extendz({ id: _id }, _default, config);
            if (_this.config.participation !== null) {
                if (_this.config.credentials !== null || !RTC.Participation) {
                    return Promise.reject({ name: 'InvalidStateError', message: 'RTC participation requires its module and a single credential profile.' });
                }
                _participation = new RTC.Participation(_this.config.participation, _this.config.timeout, _logger);
            }
            _readyState = State.CONNECTING;

            _stats = new utils.Timer(1000, 0, _logger);
            _stats.addEventListener(TimerEvent.TIMER, _onStats);

            _bind();
            if (_readyState !== State.CONNECTED) {
                return Promise.reject({ name: 'AbortError', message: 'RTC setup was cancelled.' });
            }
            return Promise.resolve();
        };

        function _bind() {
            _this.dispatchEvent(Event.BIND);
            if (_readyState !== State.CONNECTING) {
                return;
            }
            _readyState = State.CONNECTED;
            _this.dispatchEvent(Event.READY);
        }

        _this.preview = async function (constraints, screensharing, withcamera, option) {
            if (_readyState !== State.CONNECTED) {
                return Promise.reject({ name: 'InvalidStateError', message: 'RTC is not ready: state=' + _readyState + '.' });
            }

            var ns = new RTC.NetStream(_this.config, _logger, _participation);
            ns.addEventListener(NetStatusEvent.NETSTATUS, _onStatus);
            ns.addEventListener(Event.RELEASE, _onRelease);
            ns.audioPolicy(_audioAllowed);
            _pending.push(ns);

            try {
                await ns.applyConstraints(constraints);
                await ns.attach();
                await ns.preview(screensharing, withcamera, option);
                if (_readyState !== State.CONNECTED || ns.state() !== State.CONNECTED) {
                    throw { name: 'AbortError', message: 'RTC preview was cancelled.' };
                }
                _this.publishing[ns.name()] = ns;
                return ns;
            } catch (err) {
                ns.close(err.message);
                _logger.error('Failed to preview: id=' + _id + ', error=' + err.message);
                throw err;
            } finally {
                var index = utils.indexOf(_pending, ns);
                if (index !== -1) {
                    _pending.splice(index, 1);
                }
            }
        };

        _this.audioPolicy = function (allowed) {
            if (allowed === undefined) { return _audioAllowed; }
            _audioAllowed = !!allowed;
            _pending.forEach(function (stream) { stream.audioPolicy(_audioAllowed); });
            Object.keys(_this.publishing).forEach(function (key) { _this.publishing[key].audioPolicy(_audioAllowed); });
        };

        _this.publish = async function (constraints, screensharing, withcamera, option) {
            if (_readyState !== State.CONNECTED) {
                return Promise.reject({ name: 'InvalidStateError', message: 'RTC is not ready: state=' + _readyState + '.' });
            }

            var ns = new RTC.NetStream(_this.config, _logger, _participation);
            ns.addEventListener(NetStatusEvent.NETSTATUS, _onStatus);
            ns.addEventListener(Event.RELEASE, _onRelease);
            ns.audioPolicy(_audioAllowed);
            _pending.push(ns);

            try {
                await ns.applyConstraints(constraints);
                await ns.attach();
                await ns.preview(screensharing, withcamera, option);
                await ns.publish();
                if (_readyState !== State.CONNECTED || ns.state() !== State.PUBLISHING) {
                    throw { name: 'AbortError', message: 'RTC publishing was cancelled.' };
                }
                _this.publishing[ns.name()] = ns;
                _stats.start();
                return ns;
            } catch (err) {
                ns.close(err.message);
                _logger.error('Failed to publish: id=' + _id + ', error=' + err.message);
                throw err;
            } finally {
                var index = utils.indexOf(_pending, ns);
                if (index !== -1) {
                    _pending.splice(index, 1);
                }
            }
        };

        _this.play = async function (name) {
            if (_readyState !== State.CONNECTED) {
                return Promise.reject({ name: 'InvalidStateError', message: 'RTC is not ready: state=' + _readyState + '.' });
            }

            if (_this.subscribing.hasOwnProperty(name)) {
                _logger.error(`Already playing: id=${_id}, stream=${name}`);
                return Promise.reject('playing');
            }

            var ns = new RTC.NetStream(_this.config, _logger, _participation);
            ns.addEventListener(NetStatusEvent.NETSTATUS, _onStatus);
            ns.addEventListener(Event.RELEASE, _onRelease);
            ns.setProperty('stream', name);
            _this.subscribing[name] = ns;

            try {
                await ns.attach();
                await ns.play(name, "all");
                if (_readyState !== State.CONNECTED || ns.state() !== State.PLAYING) {
                    throw { name: 'AbortError', message: 'RTC playback was cancelled.' };
                }
            } catch (err) {
                _logger.error(`Failed to play: id=${_id}, stream=${ns.name()}`);
                delete _this.subscribing[name];
                ns.close(err);
                return Promise.reject(err);
            }
            _stats.start();
            return Promise.resolve(ns);
        };

        _this.stop = function (name) {
            if (name) {
                var ns = _this.publishing[name] || _this.subscribing[name];
                if (ns) {
                    ns.close('stopping');
                }
                return;
            }
            var pending = _pending.slice(0);
            _pending = [];
            for (var i = 0; i < pending.length; i++) {
                pending[i].close('stopping');
            }

            for (var name in _this.publishing) {
                var ns = _this.publishing[name];
                if (ns) {
                    ns.close('stopping');
                }
            }
            for (var name in _this.subscribing) {
                var ns = _this.subscribing[name];
                if (ns) {
                    ns.close('stopping');
                }
            }
        };

        function _onStatus(e) {
            var level = e.data.level;
            var code = e.data.code;
            var description = e.data.description;
            var info = e.data.info;
            var method = { status: 'debug', warning: 'warn', error: 'error' }[level] || 'debug';
            _logger[method](`RTC.onStatus: id=${_id}, level=${level}, code=${code}, description=${description}, info=`, info);

            switch (code) {
                case Code.NETSTREAM_PUBLISH_START:
                    // Publishing replaces a preview's temporary name with
                    // its caller-owned UUID before requesting a route.
                    var publisher = e.srcElement;
                    Object.keys(_this.publishing).forEach(function (name) {
                        if (_this.publishing[name] === publisher && name !== publisher.name()) {
                            delete _this.publishing[name];
                        }
                    });
                    if (_readyState === State.CONNECTED && publisher.state() === State.PUBLISHING) {
                        _this.publishing[publisher.name()] = publisher;
                        _stats.start();
                    }
                    break;
                case Code.NETSTREAM_FAILED:
                    if (info && info.operation === 'capture') {
                        // Preserve the capture cause before RELEASE/unpublish
                        // callbacks remove this stream from its owner's maps.
                        _this.forward(e);
                        e.srcElement.close(description);
                        return;
                    }
                case Code.NETSTREAM_PLAY_FAILED:
                case Code.NETSTREAM_PLAY_RESET:
                    var ns = e.srcElement;
                    ns.close(e.data.description);
                    break;
            }
            _this.forward(e);
        }

        function _onRelease(e) {
            var ns = e.srcElement;
            _logger.log(`RTC.onRelease: id=${_id}, reason=${e.data.reason}`);

            ns.removeEventListener(NetStatusEvent.NETSTATUS, _onStatus);
            ns.removeEventListener(Event.RELEASE, _onRelease);

            [_this.publishing, _this.subscribing].forEach(function (streams) {
                Object.keys(streams).forEach(function (name) {
                    if (streams[name] === ns) {
                        delete streams[name];
                    }
                });
            });
        }

        function _onStats(e) {
            utils.forEach(_this.publishing, function (_, ns) {
                _getStats(ns);
            });
            utils.forEach(_this.subscribing, function (_, ns) {
                _getStats(ns);
            });
            if ((_stats.currentCount() % _logger.config.interval) === 0) {
                _logger.flush();
            }
        }

        function _getStats(ns) {
            var stream = ns.stream();
            if (stream) {
                ns.getStats().then((stats) => {
                    _logger.append(Logger.Level.LOG, [{
                        id: _id,
                        stream: stream.id,
                        stats: stats,
                    }]);
                });
            }
        }

        _this.state = function () {
            return _readyState;
        };

        _this.destroy = function (reason) {
            switch (_readyState) {
                case State.INITIALIZED:
                case State.CONNECTING:
                case State.CONNECTED:
                    _readyState = State.CLOSING;

                    if (_stats) {
                        _stats.stop();
                        _stats.removeEventListener(TimerEvent.TIMER, _onStats);
                    }
                    _this.stop();
                    if (_participation) {
                        _participation.close();
                        _participation = undefined;
                    }
                    delete _instances[_id];

                    _this.dispatchEvent(Event.CLOSE, { reason: reason });
                    _readyState = State.CLOSED;
                    break;
            }
        };

        _init();
    }

    RTC.prototype = Object.create(EventDispatcher.prototype);
    RTC.prototype.constructor = RTC;
    RTC.prototype.CONF = _default;

    RTC.State = State;

    RTC.getDevices = async function (_logger) {
        var devices = [];
        try {
            devices = await navigator.mediaDevices.enumerateDevices();
            devices.forEach(function (device, index) {
                _logger.log(`Got device: kind=${device.kind}, id=${device.deviceId}, label=${device.label}`);
            });
        } catch (err) {
            _logger.error(`Failed to get devices: ${err}`);
        }
        return devices;
    };

    RTC.getCameras = async function (_logger) {
        var cameras = [];
        try {
            var devices = await navigator.mediaDevices.enumerateDevices();
            devices.forEach(function (device, index) {
                if (device.kind === 'videoinput') {
                    _logger.log(`Camera: id=${device.deviceId}, label=${device.label}`);
                    cameras.push(device);
                }
            });
        } catch (err) {
            _logger.error(`Failed to get cameras: ${err}`);
        }
        return cameras;
    };

    RTC.getMicrophones = async function (_logger) {
        var microphones = [];
        try {
            var devices = await navigator.mediaDevices.enumerateDevices();
            devices.forEach(function (device, index) {
                if (device.kind === 'audioinput') {
                    _logger.log(`Microphone: id=${device.deviceId}, label=${device.label}`);
                    microphones.push(device);
                }
            });
        } catch (err) {
            _logger.error(`Failed to get microphones: ${err}`);
        }
        return microphones;
    };

    RTC.getPlaybackDevices = async function (_logger) {
        var playbacks = [];
        try {
            var devices = await navigator.mediaDevices.enumerateDevices();
            devices.forEach(function (device, index) {
                if (device.kind === 'audiooutput') {
                    _logger.log(`Playback device: id=${device.deviceId}, label=${device.label}`);
                    playbacks.push(device);
                }
            });
        } catch (err) {
            _logger.error(`Failed to get playback devices: ${err}`);
        }
        return playbacks;
    };

    RTC.getSupportedCodecs = function (_logger) {
        var codecs = { audio: [], video: [] };
        ['audio', 'video'].forEach(function (kind) {
            var capabilities = RTCRtpSender.getCapabilities(kind);
            if (capabilities && capabilities.codecs) {
                codecs[kind] = capabilities.codecs.slice(0);
            }
        });
        return codecs;
    };

    RTC.get = function (id, logger) {
        if (id == null) {
            id = 0;
        }
        if (utils.typeOf(id) === 'number' && id >= _id) {
            _id = id + 1;
        }

        var rtc = _instances[id];
        if (rtc === undefined) {
            rtc = new RTC(id, logger);
            _instances[id] = rtc;
        }
        return rtc;
    };

    RTC.create = function (logger) {
        return RTC.get(_id++, logger);
    };

    JambuKit.rtc = RTC.get;
    JambuKit.rtc.create = RTC.create;
    JambuKit.RTC = RTC;
})(JambuKit);

