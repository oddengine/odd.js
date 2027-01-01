(function (JambuKit) {
    var utils = JambuKit.utils,
        OS = JambuKit.OS,
        Browser = JambuKit.Browser,
        WriterState = utils.StreamWriter.WriterState,
        css = utils.css,
        events = JambuKit.events,
        EventDispatcher = events.EventDispatcher,
        Event = events.Event,
        IOEvent = events.IOEvent,
        MediaEvent = events.MediaEvent,
        NetStatusEvent = events.NetStatusEvent,
        SaverEvent = events.SaverEvent,
        UIEvent = events.UIEvent,
        MouseEvent = events.MouseEvent,
        TimerEvent = events.TimerEvent,
        Player = JambuKit.Player,

        CLASS_WRAPPER = 'pe-wrapper',
        CLASS_CONTENT = 'pe-content',

        _id = 0,
        _instances = {},
        _default = {
            presentation: 'full', // full, mini, popup
            skin: 'classic',
            plugins: [],
            tools: {
                capture: 'Capture', record: 'Record locally', stopRecord: 'Finish recording',
                cancelRecord: 'Cancel recording', dismiss: 'Dismiss tool status', saveCapture: 'Save capture',
                captureReady: 'Capture created. Choose Save capture to download it.', noFrame: 'Wait for a video frame before capturing.',
                captureUnsupported: 'Capture is not supported in this browser.', recordingUnsupported: 'Local recording is not supported by this playback module.',
                recordingUnavailable: 'Local recording requires a secure context, Service Worker and transferable streams.',
                noSource: 'Start a supported stream before recording.', preparing: 'Preparing local recording…',
                waiting: 'Waiting for the first recording frame…', recording: 'Recording locally. Finish to close the download.',
                closing: 'Finishing recording… Playback can continue.', cancelling: 'Cancelling recording setup…',
                completed: 'Recording ended. Check your browser downloads.', aborted: 'Recording cancelled.',
                failed: 'The tool could not finish. Check the browser and retry.',
                captureSecurityError: 'Capture is blocked by the media source’s cross-origin policy.',
                recordSecurityError: 'Recording is blocked by browser or worker scope policy. Check the secure origin and worker configuration.',
                TimeoutError: 'Recording output took too long. Check your browser downloads and retry.',
                QuotaExceededError: 'Recording output is too slow. Free local resources and retry.',
                VersionError: 'The recording worker changed. Reload this page before retrying.',
                NotSupportedError: 'The browser does not support this operation.',
                InvalidStateError: 'The source is not ready or another recording is still finishing.',
                DataError: 'The browser could not process this capture or recording.',
            },
        };

    function UI(id, logger) {
        var _this = this,
            _id = id,
            _logger = logger instanceof utils.Logger ? logger : new utils.Logger(id, logger),
            _container,
            _wrapper,
            _settings,
            _content,
            _api,
            _program,
            _playlistItems = new WeakMap(),
            _updatingDefinition = false,
            _timer,
            _closed = false,
            _moduleKind = '',
            _toolStatus, _captureStatus, _captureSave, _recordStatus, _recordCancel, _toolDismiss,
            _toolWriter, _recordTask, _recordState = '', _lastTool = 'capture';

        EventDispatcher.call(this, 'UI', { id: id, logger: _logger }, Event, IOEvent, NetStatusEvent, UIEvent);

        function _init() {
            _this.logger = _logger;
            _this.plugins = {};

            _timer = new utils.Timer(3000, 1, _logger);
            _timer.addEventListener(TimerEvent.TIMER, _onTimer);
        }

        _this.id = function () {
            return _id;
        };

        _this.setup = async function (container, config) {
            _container = container;
            _parseConfig(config || {});
            _program = _this.config.playlist[0];

            _wrapper = utils.createElement('div', CLASS_WRAPPER + ' pe-media-window pe-ui-' + _this.config.skin);
            _wrapper.setAttribute('kind', 'player');
            _container.appendChild(_wrapper);

            _content = utils.createElement('div', CLASS_CONTENT);
            _wrapper.appendChild(_content);

            _api = Player.get(_id, _logger);
            _api.addEventListener(Event.BIND, _onBind);
            _api.addEventListener(Event.READY, _onReady);
            _api.addEventListener(Event.PLAY, _onStateChange);
            _api.addEventListener(Event.WAITING, _onStateChange);
            _api.addEventListener(IOEvent.LOADSTART, _this.forward);
            _api.addEventListener(IOEvent.OPEN, _this.forward);
            _api.addEventListener(IOEvent.PROGRESS, _this.forward);
            _api.addEventListener(IOEvent.SUSPEND, _this.forward);
            _api.addEventListener(IOEvent.STALLED, _this.forward);
            _api.addEventListener(IOEvent.ABORT, _this.forward);
            _api.addEventListener(IOEvent.TIMEOUT, _this.forward);
            _api.addEventListener(Event.DURATIONCHANGE, _onDurationChange);
            _api.addEventListener(Event.LOADEDMETADATA, _this.forward);
            _api.addEventListener(Event.LOADEDDATA, _this.forward);
            _api.addEventListener(Event.CANPLAY, _this.forward);
            _api.addEventListener(Event.PLAYING, _onStateChange);
            _api.addEventListener(Event.CANPLAYTHROUGH, _this.forward);
            _api.addEventListener(Event.PAUSE, _onStateChange);
            _api.addEventListener(Event.SEEKING, _onStateChange);
            _api.addEventListener(Event.SEEKED, _this.forward);
            _api.addEventListener(Event.SWITCHING, _onSwitching);
            _api.addEventListener(Event.SWITCHED, _this.forward);
            _api.addEventListener(Event.RATECHANGE, _this.forward);
            _api.addEventListener(Event.TIMEUPDATE, _onTimeUpdate);
            _api.addEventListener(Event.VOLUMECHANGE, _onVolumeChange);
            _api.addEventListener(IOEvent.LOAD, _this.forward);
            _api.addEventListener(IOEvent.LOADEND, _this.forward);
            _api.addEventListener(MediaEvent.INFOCHANGE, _onInfoChange);
            _api.addEventListener(MediaEvent.STATSCHANGE, _onStatsChange);
            _api.addEventListener(MediaEvent.SEI, _this.forward);
            _api.addEventListener(MediaEvent.SCREENSHOT, _onScreenshot);
            _api.addEventListener(SaverEvent.WRITERSTART, _onWriterStart);
            _api.addEventListener(SaverEvent.WRITEREND, _onWriterEnd);
            _api.addEventListener(Event.ENDED, _onStateChange);
            _api.addEventListener(Event.ERROR, _onError);
            await _api.setup(_content, _this.config);
            if (_closed) {
                return;
            }

            _buildPlugins();
            _setupPlugins();
            _buildToolStatus();
            _updateTools();
            _updateDefinition();
            _this.resize();
            return Promise.resolve();
        };

        function _parseConfig(config) {
            if (utils.typeOf(config.plugins) !== 'array') {
                config.plugins = [];
            }

            var plugins = [];
            for (var i = 0; i < _default.plugins.length; i++) {
                var plugin = _default.plugins[i];
                var def = plugin.prototype.CONF;
                var cfg = (function (kind) {
                    for (var j = 0; j < config.plugins.length; j++) {
                        var item = config.plugins[j];
                        if (item.kind === kind) {
                            return item;
                        }
                    }
                    return null;
                })(plugin.prototype.kind);
                var options = utils.extendz({}, def);
                if (plugin.prototype.kind === 'Chat' && config.rtc) {
                    options.rtc = utils.extendz({}, config.rtc);
                    ['profile', 'camera', 'microphone'].forEach(function (name) {
                        if (config.rtc[name] !== undefined) { options[name] = config.rtc[name]; }
                    });
                }
                plugins.push(utils.extendz(options, cfg));
            }

            _this.config = utils.extendz({ id: _id }, Player.prototype.CONF, _default, config);
            _this.config.plugins = plugins;
            for (var i = 0; i < plugins.length; i++) {
                var options = plugins[i];
                if (options.kind !== 'Playlist') { continue; }
                var supplied = config.plugins.filter(function (item) { return item.kind === 'Playlist'; })[0];
                var programs = _this.config.playlist;
                if (supplied && utils.typeOf(supplied.items) === 'array') {
                    options.items = supplied.items.map(function (item, index) {
                        var program = utils.extendz({}, programs[index], item);
                        program.disabled = program.disabled === true || utils.typeOf(program.sources) !== 'array' || !program.sources.some(function (source) { return source && source.url; });
                        if (!item || !Object.prototype.hasOwnProperty.call(item, 'sources')) {
                            if (utils.typeOf(programs[index]) === 'object') { _playlistItems.set(programs[index], program); }
                            if (config.playlist && utils.typeOf(config.playlist[index]) === 'object') { _playlistItems.set(config.playlist[index], program); }
                        }
                        return program;
                    });
                } else {
                    options.items = programs.slice();
                    options.items.forEach(function (program, index) {
                        if (program && config.playlist && utils.typeOf(config.playlist[index]) === 'object') { _playlistItems.set(config.playlist[index], program); }
                        if (program && (utils.typeOf(program.sources) !== 'array' || !program.sources.some(function (source) { return source && source.url; }))) { program.disabled = true; }
                    });
                    if (!supplied && !programs.length) { options.visibility = false; }
                }
            }
        }

        function _buildPlugins() {
            utils.forEach(_this.config.plugins, function (i, config) {
                if (utils.typeOf(UI[config.kind]) !== 'function') {
                    _logger.error('Unrecognized plugin: index=' + i + ', kind=' + config.kind + '.');
                    return;
                }
                if (config.visibility === false) {
                    _logger.log('Component ' + config.kind + ' is disabled.');
                    return;
                }

                try {
                    var plugin = new UI[config.kind](config, _logger);
                    if (utils.typeOf(plugin.addGlobalListener) === 'function') {
                        plugin.addGlobalListener(_onPluginEvent);
                    }
                    _wrapper.appendChild(plugin.element());
                    _this.plugins[config.kind] = plugin;
                } catch (err) {
                    _logger.error('Failed to initialize plugin: index=' + i + ', kind=' + config.kind + '. Error=' + err.message);
                }
            });
        }

        function _setupPlugins() {
            _wrapper.setAttribute('presentation', _this.config.presentation);
            _wrapper.setAttribute('mode', _program && _program.vod ? 'vod' : 'live');
            _wrapper.setAttribute('state', '');

            var controlbar = _this.plugins['Controlbar'];
            if (controlbar) {
                _wrapper.setAttribute('controls', controlbar.config.autohide ? 'motion' : 'always');
                if (typeof controlbar.bind === 'function') { controlbar.bind(_wrapper, _onMouseMove); }
                if (controlbar.config.autohide) {
                    _wrapper.addEventListener('pointermove', _onMouseMove);
                }
                controlbar.state('muted', _this.config.muted ? 'on' : 'off');
            } else {
                _wrapper.setAttribute('controls', 'never');
            }

            var chat = _this.plugins['Chat'];
            if (chat) {
                _wrapper.setAttribute('chat', chat.config.enable ? 'on' : 'off');
                if (controlbar) {
                    controlbar.state('calling', chat.config.enable ? 'on' : 'off');
                }
            }

            var comments = _this.plugins['Comments'];
            if (comments) {
                _wrapper.setAttribute('comments', comments.config.enable ? 'on' : 'off');
                if (controlbar) {
                    controlbar.state('comments', comments.config.enable ? 'on' : 'off');
                }
            }

            _wrapper.setAttribute('muted', _this.config.muted);
            _wrapper.setAttribute('layout', _this.config.layout || 'right');
            if (controlbar) { controlbar.state('layout', _wrapper.getAttribute('layout')); }
            _wrapper.setAttribute('theater', false);
            _wrapper.setAttribute('fullscreen', false);

            var contextmenu = _this.plugins['ContextMenu'];
            if (contextmenu && typeof contextmenu.bind === 'function') {
                contextmenu.bind(_wrapper);
                var dashboard = _this.plugins['Dashboard'], playlist = _this.plugins['Playlist'];
                if (dashboard && dashboard.components.stats && !contextmenu.config.items.some(function (item) { return item.name === 'stats'; })) {
                    contextmenu.append({ name: 'stats', text: dashboard.config.labels.stats, handler: function () { _showPanel('stats'); } });
                }
                if (playlist && !contextmenu.config.items.some(function (item) { return item.name === 'playlist'; })) {
                    contextmenu.append({ name: 'playlist', text: playlist.config.title, handler: function () { playlist.show(); } });
                }
            }

            if (_this.config.autoplay) { _updatePlaylist(); }

            document.addEventListener('fullscreenchange', _onFullscreenChange);
            document.addEventListener('webkitfullscreenchange', _onFullscreenChange);
            document.addEventListener('mozfullscreenchange', _onFullscreenChange);
            document.addEventListener('MSFullscreenChange', _onFullscreenChange);
        }

        function _onBind(e) {
            _this.play = function (program) {
                if (Number.isInteger(program) && program >= 0 && program < _this.config.playlist.length) {
                    _program = _this.config.playlist[program];
                }
                if (program && utils.typeOf(program.sources) === 'array' && program.sources.length) {
                    _program = program;
                }
                _api.play(program);
                _updatePlaylist();
                _updateDefinition();
            };
            _this.pause = _api.pause;
            _this.select = function (program) {
                _program = Number.isInteger(program) ? _this.config.playlist[program] : program;
                _api.select(program);
                _updatePlaylist();
                _updateDefinition();
            };
            _this.reload = _api.reload;
            _this.seek = _api.seek;
            _this.stop = _api.stop;
            _this.capture = _api.capture;
            _this.record = _record;
            _this.muted = _api.muted;
            _this.volume = _api.volume;
            _this.definition = _api.definition;
            _this.getProperty = _api.getProperty;
            _this.duration = _api.duration;
            _this.state = _api.state;
            _this.forward(e);
        }

        function _updatePlaylist() {
            var playlist = _this.plugins['Playlist'];
            if (!playlist) { return; }
            var item = _program && _playlistItems.get(_program) || _program;
            var index = utils.indexOf(playlist.config.items, item);
            playlist.select(index < 0 ? NaN : index, true);
        }

        function _updateDefinition() {
            var controlbar = _this.plugins['Controlbar'];
            var definition = controlbar ? controlbar.components['definition'] : null;
            if (!definition) {
                return;
            }

            _updatingDefinition = true;
            definition.clear();
            if (_program && utils.typeOf(_program.sources) === 'array') {
                for (var i = 0; i < _program.sources.length; i++) {
                    var source = _program.sources[i];
                    definition.append(source && source.label || String(i + 1), i);
                }
                definition.value(_api.definition());
            }
            _updatingDefinition = false;
        }

        _this.chat = function (enable) {
            _chatState(enable);

            var chat = _this.plugins['Chat'];
            if (chat) {
                if (enable) {
                    chat.publish().catch(function (err) {
                        _chatState(false);
                        _this.dispatchEvent(Event.CHANGE, { name: 'chat', value: false });
                        _this.dispatchEvent(Event.ERROR, { name: err.name, message: err.message });
                    });
                } else {
                    chat.stop();
                }
            }
            _this.dispatchEvent(Event.CHANGE, { name: 'chat', value: !!enable });
        };

        function _chatState(enable) {
            _wrapper.setAttribute('chat', enable ? 'on' : 'off');
            var controlbar = _this.plugins['Controlbar'];
            if (controlbar) {
                controlbar.state('calling', enable ? 'on' : 'off');
            }
        }

        _this.comments = function (enable) {
            _wrapper.setAttribute('comments', enable ? 'on' : 'off');

            var controlbar = _this.plugins['Controlbar'];
            if (controlbar) {
                controlbar.state('comments', enable ? 'on' : 'off');
            }
            var comments = _this.plugins['Comments'];
            if (comments) {
                return comments.enable(enable);
            }
            return false;
        };

        _this.comment = function (text, data) {
            var comments = _this.plugins['Comments'];
            if (comments) {
                comments.append(text, data);
                _this.dispatchEvent(UIEvent.SHOOTING, { text: text, data: data });
            }
        };

        _this.ad = function (element) {
            var ad = _this.plugins['AD'];
            if (ad) {
                ad.display(element);
            }
        };

        _this.layout = function (state) {
            if (state !== undefined) {
                if (['right', 'top', 'bottom', 'left', 'grid'].indexOf(state) < 0) { throw { name: 'DataError', message: 'Unknown media layout.' }; }
                _wrapper.setAttribute('layout', state);

                var controlbar = _this.plugins['Controlbar'];
                if (controlbar) {
                    controlbar.state('layout', state);
                }
                _this.resize();
                _this.dispatchEvent(Event.CHANGE, { name: 'layout', value: state });
            }
            return _wrapper.getAttribute('layout');
        };

        _this.theater = function (status) {
            if (status !== undefined) {
                var fullscreenElement = document.fullscreenElement
                    || document.webkitFullscreenElement
                    || document.mozFullScreenElement
                    || document.msFullscreenElement;
                if (fullscreenElement) {
                    _this.fullscreen(false);
                }

                _wrapper.setAttribute('theater', !!status);

                var controlbar = _this.plugins['Controlbar'];
                if (controlbar) {
                    controlbar.state('theater', status ? 'on' : 'off');
                }
                _this.resize();
                _this.dispatchEvent(UIEvent.THEATER, { status: status });
            }
            return _wrapper.getAttribute('theater') === 'true';
        };

        _this.fullscreen = function (status) {
            if (status !== undefined) {
                var video = _api.capabilities().nativeFullscreen;
                if (!!status) {
                    var requestFullscreen = _wrapper.requestFullscreen
                        || _wrapper.webkitRequestFullScreen
                        || _wrapper.mozRequestFullScreen
                        || _wrapper.msRequestFullscreen; // IE 11, Edge
                    if (OS.isMobile && video && video.webkitEnterFullscreen) {
                        video.setAttribute('x5-video-orientation', 'landscape');
                        video.webkitEnterFullscreen();
                    } else if (requestFullscreen) {
                        var promise = requestFullscreen.call(_wrapper);
                        if (promise) {
                            promise['catch'](function (err) {
                                _logger.debug(err.name + ': ' + err.message);
                                _wrapper.setAttribute('fullscreen', false);
                            });
                        }
                    } else {
                        // IE 9/10
                        _this.theater(status);
                        return;
                    }
                } else {
                    var exitFullscreen = document.exitFullscreen
                        || document.webkitCancelFullScreen
                        || document.mozCancelFullScreen
                        || document.msExitFullscreen;
                    if (exitFullscreen) {
                        if (video) {
                            video.setAttribute('x5-video-orientation', 'portraint');
                        }
                        var promise = exitFullscreen.call(document);
                        if (promise) {
                            promise['catch'](function (err) {
                                _logger.debug(err.name + ': ' + err.message);
                            });
                        }
                    } else {
                        _this.theater(status);
                        return;
                    }
                }

                var controlbar = _this.plugins['Controlbar'];
                if (controlbar) {
                    controlbar.state('fullscreen', status ? 'on' : 'off');
                    css.style(controlbar.element(), {
                        'visibility': 'visible',
                    });

                    if (!!status) {
                        if (!controlbar.config.autohide) {
                            _wrapper.setAttribute('controls', 'motion');
                            _wrapper.addEventListener('pointermove', _onMouseMove);
                        }
                    } else {
                        if (!controlbar.config.autohide) {
                            _wrapper.setAttribute('controls', 'always');
                            if (typeof controlbar.visible === 'function') { controlbar.visible(true); }
                            _wrapper.removeEventListener('pointermove', _onMouseMove);
                            _timer.stop();
                        }
                    }
                }

                _wrapper.setAttribute('fullscreen', !!status);
                _this.resize();
                _this.dispatchEvent(UIEvent.FULLSCREEN, { status: status });
            }
            return _wrapper.getAttribute('fullscreen') === 'true';
        };

        function _onFullscreenChange(e) {
            var fullscreenElement = document.fullscreenElement
                || document.webkitFullscreenElement
                || document.mozFullScreenElement
                || document.msFullscreenElement;
            // Deal with ESC key pressed.
            if (!fullscreenElement) {
                _this.fullscreen(false);
            }
        }

        function _onPluginEvent(e) {
            switch (e.type) {
                case Event.CHANGE:
                    _onChange(e);
                    break;
                case MouseEvent.CLICK:
                    _onClick(e);
                    break;
                case MouseEvent.DOUBLECLICK:
                    _onDoubleClick(e);
                    break;
                default:
                    _this.forward(e);
                    break;
            }
        }

        function _onChange(e) {
            if (e.srcElement === _this.plugins['Chat'] && e.data.name === 'chat' && e.data.value === false) {
                _chatState(false);
                _this.forward(e);
                return;
            }
            var h = {
                'profile': function () { _configureChat({ profile: e.data.value }); },
                'camera': function () { _configureChat({ camera: e.data.value }); },
                'microphone': function () { _configureChat({ microphone: e.data.value }); },
                'timebar': function () {
                    var duration = _api.duration();
                    if (duration) {
                        _api.seek(duration * e.data.value / 100);
                    }
                },
                'volume': function () {
                    _api.volume(e.data.value / 100);
                },
                'definition': function () {
                    if (!_updatingDefinition) {
                        _api.definition(parseInt(e.data.value, 10));
                    }
                },
                'playlist': function () {
                    var playlist = _this.plugins['Playlist'];
                    var program = playlist && playlist.config.items[e.data.value];
                    if (program && !program.disabled && utils.typeOf(program.sources) === 'array' && program.sources.length) {
                        _this.play(program);
                    }
                },
            }[e.data.name];
            if (h) {
                h();
            } else {
                _this.forward(e);
            }
        }

        function _configureChat(config) {
            var settings = _this.settings();
            settings.save(config, { expectedVersion: settings.read().version, scope: 'next-session' }).catch(function (err) {
                _this.dispatchEvent(Event.ERROR, { name: err.name, message: err.message });
            });
        }

        function _onClick(e) {
            var h = {
                'play': function () { _this.play(); },
                'playing': function () { e.data.state === 'on' ? _this.play() : _this.pause(); },
                'reload': _this.reload,
                'stop': _this.stop,
                'capture': function () {
                    _lastTool = 'capture';
                    var reason = _captureReason();
                    if (reason) { _showToolError({ operation: 'capture', message: reason, localized: true }); return; }
                    _this.capture();
                },
                'download': function () {
                    _lastTool = 'download';
                    if (_recordTask) { return; }
                    if (_toolWriter && _toolWriter.readyState !== WriterState.END) {
                        _toolWriter.close();
                        return;
                    }
                    var reason = _recordReason();
                    if (reason) { _showToolError({ operation: 'record', message: reason, localized: true }); return; }
                    _record('fragmented.mp4').catch(function () { /* The operation reports its own failure. */ });
                },
                'calling': function () { _this.chat(e.data.state === 'on'); },
                'muted': function () { _this.muted(e.data.state === 'on'); },
                'comments': function () { _this.comments(e.data.state !== 'off'); },
                'layout': function () { _this.layout(e.data.state); },
                'info': function () { _showPanel(e.data.name); },
                'stats': function () { _showPanel(e.data.name); },
                'settings': function () { _showPanel(e.data.name); },
                'theater': function () { _this.theater(e.data.state !== 'off'); },
                'fullscreen': function () { _this.fullscreen(e.data.state !== 'off'); },
            }[e.data.name];
            if (h) {
                h();
            } else {
                _this.forward(e);
            }
        }

        function _onDoubleClick(e) {
            var h = {
                'theater': function () { _this.theater(_wrapper.getAttribute('theater') !== 'true'); },
                'fullscreen': function () { _this.fullscreen(_wrapper.getAttribute('fullscreen') !== 'true'); },
            }[e.data.name];
            if (h) {
                h();
            } else {
                _this.forward(e);
            }
        }

        function _onMouseMove(e) {
            if (e && e.pointerType === 'touch') { return; }
            var controlbar = _this.plugins['Controlbar'];
            if (controlbar) {
                if (typeof controlbar.visible === 'function') { controlbar.visible(true); }
                else { css.style(controlbar.element(), { visibility: 'visible' }); }
            }
            _timer.stop();
            if (_wrapper.getAttribute('controls') === 'motion') { _timer.start(); }
        }

        function _onTimer() {
            var controlbar = _this.plugins['Controlbar'];
            if (!controlbar || _wrapper.getAttribute('controls') !== 'motion') { return; }
            if (typeof controlbar.active === 'function' && controlbar.active() ||
                _toolStatus && !_toolStatus.hidden && _toolStatus.contains(document.activeElement)) { _onMouseMove(); return; }
            if (typeof controlbar.visible === 'function') { controlbar.visible(false); }
            else { css.style(controlbar.element(), { visibility: 'hidden' }); }
        }

        function _onReady(e) {
            _moduleKind = e.data.kind || '';
            _onStateChange(e);
        }

        function _onDurationChange(e) {
            _wrapper.setAttribute('mode', _program && _program.vod ? 'vod' : 'live');
            _this.forward(e);
        }

        function _onSwitching(e) {
            var controlbar = _this.plugins['Controlbar'];
            if (controlbar) {
                var definition = controlbar.components['definition'];
                if (definition) {
                    definition.value(e.data.index);
                }
            }
            _onStateChange(e);
        }

        function _onTimeUpdate(e) {
            _updateTools();
            var controlbar = _this.plugins['Controlbar'];
            if (controlbar) {
                var timebar = controlbar.components['timebar'];
                if (timebar) {
                    timebar.duration = e.data.duration;
                    timebar.progress(isNaN(e.data.duration) ? 0 : e.data.buffered / e.data.duration * 100);
                    timebar.position(isNaN(e.data.duration) ? 0 : e.data.time / e.data.duration * 100);
                }
                var time = controlbar.components['time'];
                if (time) {
                    var t = utils.formatTime(e.data.time);
                    var d = utils.formatTime(e.data.duration);
                    time.set(t + '/' + d);
                }
            }

            var dashboard = _this.plugins['Dashboard'];
            if (dashboard) {
                dashboard.update('stats', {
                    TimeStart: utils.formatTime(e.data.start),
                    TimeEnd: utils.formatTime(e.data.buffered),
                    Time: utils.formatTime(e.data.time),
                    BufferLength: (e.data.buffered - e.data.time).toLocaleString() + ' sec.',
                });
            }

            _this.forward(e);
        }

        function _onVolumeChange(e) {
            var n = e.data.volume * 100 | 0;
            _wrapper.setAttribute('muted', e.data.muted || !n);

            var controlbar = _this.plugins['Controlbar'];
            if (controlbar) {
                controlbar.state('muted', e.data.muted || !n ? 'on' : 'off');

                var volumebar = controlbar.components['volume'];
                if (volumebar) {
                    volumebar.position(n);
                    volumebar.thumb(n);
                }
            }

            _this.forward(e);
        }

        function _onInfoChange(e) {
            var dashboard = _this.plugins['Dashboard'];
            if (dashboard) {
                dashboard.update('info', e.data.info);
            }

            _this.forward(e);
        }

        function _onStatsChange(e) {
            var dashboard = _this.plugins['Dashboard'];
            if (dashboard) {
                var data = utils.extendz({}, e.data.stats);
                utils.forEach(data, function (key, value) {
                    switch (key) {
                        case 'BytesReceived':
                        case 'BytesReceivedPerSecond':
                            data[key] = utils.formatBytes(value);
                            break;
                        case 'AudioPacketsReceivedPerSecond':
                        case 'VideoPacketsReceivedPerSecond':
                        case 'DroppedVideoFrames':
                        case 'TotalVideoFrames':
                            data[key] = value.toLocaleString();
                            break;
                        case 'FirstAudioFrameReceivedIn':
                        case 'FirstVideoFrameReceivedIn':
                            data[key] = value.toLocaleString() + ' ms.';
                            break;
                    }
                });
                dashboard.update('stats', data);
            }
        }

        function _buildToolStatus() {
            var controlbar = _this.plugins['Controlbar'];
            if (!controlbar || (!controlbar.components.capture && !controlbar.components.download)) { return; }
            _toolStatus = utils.createElement('section', 'pe-tool-status');
            _toolStatus.hidden = true;
            _toolStatus.tabIndex = -1;
            _captureStatus = utils.createElement('p');
            _captureStatus.setAttribute('role', 'status');
            _toolStatus.appendChild(_captureStatus);
            _captureSave = utils.createElement('a');
            _captureSave.textContent = _this.config.tools.saveCapture;
            _captureSave.download = 'capture.png';
            _captureSave.hidden = true;
            _toolStatus.appendChild(_captureSave);
            _recordStatus = utils.createElement('p');
            _recordStatus.setAttribute('role', 'status');
            _toolStatus.appendChild(_recordStatus);
            _recordCancel = utils.createElement('button');
            _recordCancel.type = 'button';
            _recordCancel.textContent = _this.config.tools.cancelRecord;
            _recordCancel.hidden = true;
            _recordCancel.onclick = function () {
                if (_recordTask) {
                    _recordTask.cancelled = true;
                    _recordState = 'cancelling';
                    if (document.activeElement === _recordCancel) { _toolDismiss.focus(); }
                    _setRecordStatus();
                } else if (_toolWriter) { _toolWriter.abort(); }
            };
            _toolStatus.appendChild(_recordCancel);
            _toolDismiss = utils.createElement('button');
            _toolDismiss.type = 'button';
            _toolDismiss.textContent = _this.config.tools.dismiss;
            _toolDismiss.onclick = function () {
                _toolStatus.hidden = true;
                _returnToolFocus();
            };
            _toolStatus.appendChild(_toolDismiss);
            _wrapper.appendChild(_toolStatus);
        }

        function _returnToolFocus() {
            var controlbar = _this.plugins['Controlbar'];
            if (controlbar && typeof controlbar.focus === 'function') { controlbar.focus(_lastTool); }
        }

        function _presentToolStatus() {
            var controlbar = _this.plugins['Controlbar'];
            _toolStatus.hidden = false;
            if (controlbar && typeof controlbar.presentResult === 'function') { controlbar.presentResult(_toolStatus); }
        }

        function _toolErrorMessage(error, operation) {
            var key = error.name === 'SecurityError' ? operation + 'SecurityError' : error.name;
            return _this.config.tools[key] || _this.config.tools.failed;
        }

        function _captureReason() {
            var frame = _api && _api.frame();
            if (OS.isIOS && !Browser.isSafari) { return _this.config.tools.captureUnsupported; }
            if (!frame) { return _this.config.tools.noFrame; }
            return '';
        }

        function _recordReason() {
            if (!utils.StreamSaver.describe().supported) { return _this.config.tools.recordingUnavailable; }
            if (_moduleKind && _moduleKind !== 'FLV' && _moduleKind !== 'FMP4') { return _this.config.tools.recordingUnsupported; }
            var state = _api && _api.state();
            if (!_moduleKind || !state || [Event.ERROR, Event.ENDED, Event.READY].indexOf(state) !== -1) { return _this.config.tools.noSource; }
            return '';
        }

        function _updateTools() {
            if (_closed) { return; }
            var controlbar = _this.plugins['Controlbar'];
            if (!controlbar) { return; }
            function update(name, label, reason) {
                var button = controlbar.components[name];
                if (!button) { return; }
                var element = button.element(), text = reason ? label + ': ' + reason : label;
                if (element.getAttribute('aria-label') !== text) { element.setAttribute('aria-label', text); }
                var disabled = String(!!reason);
                if (element.getAttribute('aria-disabled') !== disabled) { element.setAttribute('aria-disabled', disabled); }
                var tip = button.tooltip && button.tooltip();
                if (tip && tip.textContent !== text) { tip.textContent = text; }
            }
            update('capture', _this.config.tools.capture, _captureReason());
            var active = _toolWriter && _toolWriter.readyState !== WriterState.END,
                busy = _recordTask || active && _toolWriter.readyState === WriterState.CLOSING;
            update('download', active ? _this.config.tools.stopRecord : _this.config.tools.record,
                busy ? _this.config.tools[_recordState] : active ? '' : _recordReason());
        }

        function _onScreenshot(e) {
            if (_captureSave && !_closed) {
                _lastTool = 'capture';
                _captureSave.href = e.data.image;
                _captureSave.download = /^data:image\/jpeg/.test(e.data.image) ? 'capture.jpg' : /^data:image\/webp/.test(e.data.image) ? 'capture.webp' : 'capture.png';
                _captureSave.hidden = false;
                _captureStatus.textContent = _this.config.tools.captureReady;
                _presentToolStatus();
            }
            _this.forward(e);
        }

        function _showToolError(error) {
            if (!_toolStatus || _closed) { return; }
            var message = error.localized ? error.message : _toolErrorMessage(error, error.operation);
            if (error.operation === 'capture') {
                _captureStatus.textContent = message;
                _captureSave.hidden = true;
                _captureSave.removeAttribute('href');
            } else {
                _recordState = 'failed';
                _recordStatus.textContent = message;
            }
            _presentToolStatus();
            _updateTools();
        }

        function _setRecordStatus(error) {
            if (!_toolStatus || _closed) { return; }
            var focus = document.activeElement === _recordCancel;
            _recordStatus.textContent = error ? _toolErrorMessage(error, 'record') : _this.config.tools[_recordState];
            _recordCancel.hidden = !_recordTask && (!_toolWriter || _toolWriter.readyState === WriterState.END);
            _recordCancel.disabled = _recordState === 'cancelling';
            _presentToolStatus();
            _wrapper.setAttribute('recording', _recordState);
            _updateTools();
            if (focus && _recordCancel.hidden) { _returnToolFocus(); }
        }

        function _record(filename) {
            if (_closed || _recordTask || _toolWriter && _toolWriter.readyState !== WriterState.END) {
                return Promise.reject({ name: 'InvalidStateError', message: 'Recording is already active or closing.' });
            }
            var task = { cancelled: false };
            _recordTask = task;
            _recordState = 'preparing';
            _setRecordStatus();
            return Promise.resolve().then(function () {
                if (_closed || task.cancelled) { throw { name: 'AbortError', message: 'Recording was cancelled.' }; }
                return _api.record(filename);
            }).then(function (writer) {
                if (_closed || task.cancelled || _recordTask !== task) {
                    writer.abort();
                    throw { name: 'AbortError', message: 'Recording was cancelled.' };
                }
                _recordTask = null;
                _toolWriter = writer;
                writer.addEventListener(SaverEvent.WRITERSTART, _onToolWriter);
                writer.addEventListener(SaverEvent.WRITEREND, _onToolWriter);
                writer.addEventListener(Event.CHANGE, _onToolWriter);
                _recordState = writer.readyState === WriterState.INIT ? 'waiting' : writer.readyState === WriterState.START ? 'recording' : writer.readyState;
                if (writer.readyState === WriterState.END) { _onToolWriter({ srcElement: writer }); }
                else { _setRecordStatus(); }
                return writer;
            }).catch(function (err) {
                if (_recordTask === task) {
                    _recordTask = null;
                    if (!_closed) {
                        _recordState = task.cancelled || err.name === 'AbortError' ? 'aborted' : 'failed';
                        _setRecordStatus(_recordState === 'failed' ? err : null);
                        if (_recordState === 'failed') {
                            _this.dispatchEvent(Event.ERROR, { name: err.name || 'OperationError', message: err.message || String(err), operation: 'record', recoverable: true });
                        }
                    }
                }
                throw err;
            });
        }

        function _onToolWriter(e) {
            var writer = e.srcElement;
            if (_closed || writer !== _toolWriter) { return; }
            switch (writer.readyState) {
                case WriterState.START: _recordState = 'recording'; break;
                case WriterState.CLOSING: _recordState = 'closing'; break;
                case WriterState.END:
                    _recordState = writer.result.outcome;
                    _detachToolWriter();
                    break;
            }
            _setRecordStatus(writer.result && writer.result.error);
        }

        function _detachToolWriter() {
            if (!_toolWriter) { return; }
            _toolWriter.removeEventListener(SaverEvent.WRITERSTART, _onToolWriter);
            _toolWriter.removeEventListener(SaverEvent.WRITEREND, _onToolWriter);
            _toolWriter.removeEventListener(Event.CHANGE, _onToolWriter);
            _toolWriter = null;
        }

        function _onWriterStart(e) {
            _this.forward(e);
        }

        function _onWriterEnd(e) {
            _this.forward(e);
        }

        function _showPanel(name) {
            var dashboard = _this.plugins['Dashboard'];
            if (dashboard) {
                if (name === 'settings') {
                    dashboard.update('settings', _this.settings().read().effective);
                }
                dashboard.show(name);
            }
        }

        function _onError(e) {
            if (e.data.recoverable === true && (e.data.operation === 'capture' || e.data.operation === 'record')) {
                _showToolError(e.data);
                _this.forward(e);
                return;
            }

            e.type = Event.ERROR;
            _onStateChange(e);
            _this.stop();
        }

        function _onStateChange(e) {
            _wrapper.setAttribute('state', e.type);
            _updateTools();

            var controlbar = _this.plugins['Controlbar'];
            if (controlbar) {
                switch (e.type) {
                    case Event.PLAYING:
                        controlbar.state('playing', 'on');
                        break;
                    case Event.PAUSE:
                    case Event.ENDED:
                    case Event.ERROR:
                        controlbar.state('playing', 'off');
                        break;
                }
            }

            var display = _this.plugins['Display'];
            if (display) {
                display.state(e.type);
                if (e.type === Event.ERROR) {
                    display.explain(e.data);
                }
            }

            _this.resize();
            _this.forward(e);
        }

        _this.presentation = function (container, presentation) {
            if (container && presentation) {
                if (!_wrapper) {
                    throw { name: 'InvalidStateError', message: 'UI must be setup before presentation.' };
                }
                _container = container;

                _wrapper.setAttribute('presentation', presentation);
                _container.appendChild(_wrapper);

                _this.config.presentation = presentation;
                _this.resize();
            }
            return _wrapper.getAttribute('presentation');
        };

        _this.settings = function () {
            if (!_this.config) { throw { name: 'InvalidStateError', message: '请先初始化模块。' }; }
            if (!_settings) {
                var chat = _this.plugins['Chat'];
                _settings = new utils.Settings({ module: 'player', defaults: chat ? utils.extendz({}, chat.rtc.config, chat.config) : _this.config.rtc,
                    applyDefaults: function (values) {
                        _this.config.rtc = utils.extendz({}, _this.config.rtc || {}, values);
                        if (chat) { chat.configureDefaults(values); }
                    } });
            }
            return _settings;
        };

        _this.skin = function (value) {
            if (value && typeof value === 'object') { return utils.Skin.apply(_wrapper, value); }
            if (value !== undefined) {
                if (!/^[a-zA-Z0-9_-]+$/.test(value)) { throw { name: 'DataError', message: '无效皮肤名称。' }; }
                _wrapper.classList.remove('pe-ui-' + _this.config.skin);
                _this.config.skin = value;
                _wrapper.classList.add('pe-ui-' + value);
            }
            return _this.config.skin;
        };

        _this.element = function () {
            return _container;
        };

        _this.resize = function () {
            var width = _content.clientWidth;
            var height = _content.clientHeight;

            utils.forEach(_this.plugins, function (kind, plugin) {
                plugin.resize(width, height);
            });

            _this.dispatchEvent(UIEvent.RESIZE, { width: width, height: height });
        };

        _this.destroy = function (reason) {
            if (_settings) { _settings.destroy(); }
            if (_closed) {
                return;
            }
            _closed = true;
            _playlistItems = new WeakMap();
            if (_recordTask) { _recordTask.cancelled = true; }
            if (_toolWriter) { _toolWriter.close(); _detachToolWriter(); }
            if (_recordCancel) { _recordCancel.onclick = null; }
            if (_toolDismiss) { _toolDismiss.onclick = null; }
            if (_captureSave) { _captureSave.removeAttribute('href'); }

            _timer.stop();
            _timer.removeEventListener(TimerEvent.TIMER, _onTimer);

            if (_wrapper) {
                _wrapper.removeEventListener('pointermove', _onMouseMove);
            }

            document.removeEventListener('fullscreenchange', _onFullscreenChange);
            document.removeEventListener('webkitfullscreenchange', _onFullscreenChange);
            document.removeEventListener('mozfullscreenchange', _onFullscreenChange);
            document.removeEventListener('MSFullscreenChange', _onFullscreenChange);

            utils.forEach(_this.plugins, function (_, plugin) {
                plugin.removeGlobalListener(_onPluginEvent);
                plugin.destroy();
            });
            _this.plugins = {};

            if (_api) {
                _api.destroy(reason);
                _api.removeEventListener(Event.BIND, _onBind);
                _api.removeEventListener(Event.READY, _onReady);
                _api.removeEventListener(Event.PLAY, _onStateChange);
                _api.removeEventListener(Event.WAITING, _onStateChange);
                _api.removeEventListener(IOEvent.LOADSTART, _this.forward);
                _api.removeEventListener(IOEvent.OPEN, _this.forward);
                _api.removeEventListener(IOEvent.PROGRESS, _this.forward);
                _api.removeEventListener(IOEvent.SUSPEND, _this.forward);
                _api.removeEventListener(IOEvent.STALLED, _this.forward);
                _api.removeEventListener(IOEvent.ABORT, _this.forward);
                _api.removeEventListener(IOEvent.TIMEOUT, _this.forward);
                _api.removeEventListener(Event.DURATIONCHANGE, _onDurationChange);
                _api.removeEventListener(Event.LOADEDMETADATA, _this.forward);
                _api.removeEventListener(Event.LOADEDDATA, _this.forward);
                _api.removeEventListener(Event.CANPLAY, _this.forward);
                _api.removeEventListener(Event.PLAYING, _onStateChange);
                _api.removeEventListener(Event.CANPLAYTHROUGH, _this.forward);
                _api.removeEventListener(Event.PAUSE, _onStateChange);
                _api.removeEventListener(Event.SEEKING, _onStateChange);
                _api.removeEventListener(Event.SEEKED, _this.forward);
                _api.removeEventListener(Event.SWITCHING, _onSwitching);
                _api.removeEventListener(Event.SWITCHED, _this.forward);
                _api.removeEventListener(Event.RATECHANGE, _this.forward);
                _api.removeEventListener(Event.TIMEUPDATE, _onTimeUpdate);
                _api.removeEventListener(Event.VOLUMECHANGE, _onVolumeChange);
                _api.removeEventListener(IOEvent.LOAD, _this.forward);
                _api.removeEventListener(MediaEvent.INFOCHANGE, _onInfoChange);
                _api.removeEventListener(MediaEvent.STATSCHANGE, _onStatsChange);
                _api.removeEventListener(MediaEvent.SCREENSHOT, _onScreenshot);
                _api.removeEventListener(SaverEvent.WRITERSTART, _onWriterStart);
                _api.removeEventListener(SaverEvent.WRITEREND, _onWriterEnd);
                _api.removeEventListener(Event.ENDED, _onStateChange);
                _api.removeEventListener(Event.ERROR, _onError);
                _api = undefined;
            }

            if (_wrapper && _wrapper.parentNode) {
                _wrapper.parentNode.removeChild(_wrapper);
            }
            delete _instances[_id];
        };

        _init();
    }

    UI.prototype = Object.create(EventDispatcher.prototype);
    UI.prototype.constructor = UI;
    UI.prototype.CONF = _default;

    UI.register = function (plugin, index) {
        try {
            _default.plugins.splice(index || _default.plugins.length, 0, plugin);
            UI[plugin.prototype.kind] = plugin;
        } catch (err) {
            console.error('Failed to register plugin ' + plugin.prototype.kind + ', error=' + err.message);
        }
    };

    UI.get = function (id, logger) {
        if (id == null) {
            id = 0;
        }

        var ui = _instances[id];
        if (ui === undefined) {
            ui = new UI(id, logger);
            _instances[id] = ui;
        }

        return ui;
    };

    UI.create = function (logger) {
        return UI.get(_id++, logger);
    };

    JambuKit.player.ui = UI.get;
    JambuKit.player.ui.create = UI.create;
    Player.UI = UI;
})(JambuKit);

