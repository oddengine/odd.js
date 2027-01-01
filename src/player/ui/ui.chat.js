(function (JambuKit) {
    var utils = JambuKit.utils,
        Kernel = JambuKit.Kernel,
        css = utils.css,
        events = JambuKit.events,
        EventDispatcher = events.EventDispatcher,
        Event = events.Event,
        NetStatusEvent = events.NetStatusEvent,
        MouseEvent = events.MouseEvent,
        Level = events.Level,
        Code = events.Code,
        RTC = JambuKit.RTC,
        Constraints = RTC.Constraints,
        Player = JambuKit.Player,
        UI = Player.UI,

        CLASS_CHAT = 'pe-chat',
        CLASS_PLAYLIST = 'pe-playlist',

        _default = {
            kind: 'Chat',
            client: null,
            profile: '180P_1',
            camera: true,
            microphone: true,
            rtc: {},
            service: {},
            visibility: true,
        };

    function Chat(config, logger) {
        EventDispatcher.call(this, 'Chat', { logger: logger }, Event, NetStatusEvent, [MouseEvent.CLICK]);

        var _this = this,
            _logger = logger,
            _container,
            _content,
            _playlist;

        function _init() {
            _this.config = config;
            _this.constraints = _getConstraints(_this.config);
            _this.components = {};

            _this.rtc = JambuKit.rtc.create(_logger);
            _this.rtc.addEventListener(NetStatusEvent.NETSTATUS, _onStatus);
            _this.rtc.addEventListener(Event.CLOSE, _onClose);
            _this.rtc.setup(_this.config.rtc);

            _container = utils.createElement('div', CLASS_CHAT);
            _content = utils.createElement('div');
            _playlist = utils.createElement('div', CLASS_PLAYLIST);
            _content.appendChild(_playlist);
            _container.appendChild(_content);

            _bind();
        }

        function _bind() {
            _this.stop = _this.rtc.stop;
        }

        function _getConstraints(config) {
            var constraints = utils.extendz({}, Constraints[config.profile]);
            if (config.camera === false) {
                constraints.video = false;
            } else if (typeof config.camera === 'string' && config.camera) {
                constraints.video.deviceId = { exact: config.camera };
            }
            if (config.microphone === false) {
                constraints.audio = false;
            } else if (typeof config.microphone === 'string' && config.microphone) {
                constraints.audio.deviceId = { exact: config.microphone };
            }
            return constraints;
        }

        _this.configureDefaults = function (config) {
            Object.keys(config || {}).forEach(function (name) {
                _this.config[name] = utils.extendz({}, { value: config[name] }).value;
            });
            _this.constraints = _getConstraints(_this.config);
            ['profile', 'video', 'codecpreferences'].forEach(function (name) {
                if (config && config[name] !== undefined) {
                    _this.rtc.config[name] = utils.extendz({}, { value: config[name] }).value;
                }
            });
            return _this.config;
        };

        _this.configure = async function (config) {
            var publishing = '';
            for (var id in _this.rtc.publishing) {
                publishing = id;
                break;
            }
            if (publishing) {
                _this.rtc.stop(publishing);
            }
            _this.configureDefaults(config);
            if (publishing) {
                await _this.publish();
            }
            return _this.config;
        };

        _this.applyConstraints = function (constraints) {
            _this.constraints = utils.extendz(_this.constraints, constraints);
            return Promise.all(Object.keys(_this.rtc.publishing).map(function (id) {
                return _this.rtc.publishing[id].applyConstraints(_this.constraints);
            }));
        };

        _this.publish = async function () {
            for (var id in _this.rtc.publishing) {
                _logger.error(`Already published: user=${_userId()}`);
                return Promise.reject('published');
            }
            return _this.rtc.publish(_this.constraints).then(function (ns) {
                ns.addEventListener(Event.RELEASE, function (e) {
                    var video = e.srcElement.element();
                    video.removeEventListener('click', _onClick);
                    _detachVideo(video);
                    _this.dispatchEvent(Event.CHANGE, { name: 'chat', value: false });
                });

                var video = ns.element();
                video.addEventListener('click', _onClick);
                video.muted = true;
                video.play().catch(function (err) {
                    _logger.warn(`${err}`);
                });
                _playlist.appendChild(video);
                _updateLayout();

                if (_this.constraints.video && !Kernel.isAppleWebKit) {
                    ns.beauty(true, {
                        brightness: 0.5,
                        smoothness: 1.0,
                    });
                }
            }).catch(function (err) {
                _logger.warn(`${err}`);
                throw err;
            });
        };

        _this.play = async function (name) {
            if (name === '') {
                _logger.warn('Stream id is empty.');
                return Promise.resolve();
            }
            return _this.rtc.play(name).then(function (ns) {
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
                _logger.warn(`${err}`);
                throw err;
            });
        };

        function _onStatus(e) {
            var level = e.data.level;
            var code = e.data.code;
            var description = e.data.description;
            var info = e.data.info;
            var method = { status: 'log', warning: 'warn', error: 'error' }[level];
            _logger[method](`RTC.onStatus: user=${_userId()}, level=${level}, code=${code}, description=${description}, info=`, info);

            _this.forward(e);
        }

        function _onClose(e) {
            _logger.log(`RTC.onClose: user=${_userId()}, reason=${e.data.reason}`);
            _this.forward(e);
        }

        function _userId() {
            var client = _this.config.client;
            if (client && client.userId) {
                return client.userId();
            }
            return '';
        }

        function _attachVideo(ns, stream) {
            var video = ns.element();
            video.addEventListener('click', _onClick);
            video.srcObject = stream;

            video.play().catch(function (err) {
                switch (err.name) {
                    case 'AbortError':
                        _logger.debug(err.name + ': ' + err.message);
                        break;
                    case 'NotAllowedError':
                        if (video.muted == false) {
                            video.muted = true;
                            video.play().catch(function (err) {
                                _logger.warn(`${err}`);
                            });
                            break;
                        }
                    default:
                        _logger.error('Unexpected error occured, ' + err.name + ': ' + err.message);
                        _this.dispatchEvent(Event.ERROR, { name: err.name, message: err.message });
                        break;
                }
            });
            video.controls = false;

            if (video.parentNode !== _playlist) {
                _playlist.appendChild(video);
                _updateLayout();
            }
        }

        function _detachVideo(video) {
            if (video) {
                video.removeEventListener('click', _onClick);
                if (video.parentNode) {
                    video.parentNode.removeChild(video);
                }
                _updateLayout();
            }
        }

        function _onClick(e) {
            // _this.dispatchEvent(MouseEvent.CLICK, { name: '' });
            // e.preventDefault();
        }

        _this.element = function () {
            return _container;
        };

        function _updateLayout() {
            var wrapper = _container.parentNode;
            if (!wrapper) { return; }
            wrapper.setAttribute('chat-videos', String(_playlist.children.length > 0));
            wrapper.style.setProperty('--pe-chat-rows', String(Math.ceil((_playlist.children.length + 1) / 2)));
        }

        _this.resize = function () { _updateLayout(); };

        _this.destroy = function () {
            _this.rtc.removeEventListener(NetStatusEvent.NETSTATUS, _onStatus);
            _this.rtc.removeEventListener(Event.CLOSE, _onClose);
            _this.rtc.destroy('closing');

            utils.forEach(_this.components, function (_, component) {
                component.removeGlobalListener(_this.forward);
                component.destroy();
            });
            _this.components = {};
        };

        _init();
    }

    Chat.prototype = Object.create(EventDispatcher.prototype);
    Chat.prototype.constructor = Chat;
    Chat.prototype.kind = 'Chat';
    Chat.prototype.CONF = _default;

    UI.register(Chat);
})(JambuKit);

