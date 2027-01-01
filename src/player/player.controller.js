(function (JambuKit) {
    var utils = JambuKit.utils,
        events = JambuKit.events,
        EventDispatcher = events.EventDispatcher,
        Event = events.Event,
        IOEvent = events.IOEvent,
        MediaEvent = events.MediaEvent,
        SaverEvent = events.SaverEvent,
        Player = JambuKit.Player,
        _qualityEvents = [Event.LOADEDMETADATA, Event.LOADEDDATA, Event.PLAYING, Event.WAITING,
            Event.PAUSE, Event.SEEKING, Event.SEEKED, Event.TIMEUPDATE, Event.ERROR, Event.ENDED];

    function Controller(model, view, logger) {
        EventDispatcher.call(this, 'Controller', { logger: logger }, Event, IOEvent);

        var _this = this,
            _model = model,
            _view = view,
            _logger = logger,
            _switching,
            _stalled = 0,
            _retries = 0,
            _retrying = false,
            _intent = true,
            _selection = 0,
            _retryTimer,
            _quality = null;

        function _init() {
            _qualityEvents.forEach(function (type) { _view.addEventListener(type, _observeQuality); });
            _view.addEventListener(Event.READY, _onReady);
            _view.addEventListener(Event.PLAY, _onStateChange);
            _view.addEventListener(Event.WAITING, _onStateChange);
            _view.addEventListener(IOEvent.LOADSTART, _onLoadStart);
            _view.addEventListener(IOEvent.OPEN, _this.forward);
            _view.addEventListener(IOEvent.PROGRESS, _this.forward);
            _view.addEventListener(IOEvent.SUSPEND, _this.forward);
            _view.addEventListener(IOEvent.STALLED, _this.forward);
            _view.addEventListener(IOEvent.ABORT, _this.forward);
            _view.addEventListener(IOEvent.TIMEOUT, _this.forward);
            _view.addEventListener(Event.DURATIONCHANGE, _onDurationChange);
            _view.addEventListener(Event.LOADEDMETADATA, _this.forward);
            _view.addEventListener(Event.LOADEDDATA, _this.forward);
            _view.addEventListener(Event.CANPLAY, _onCanPlay);
            _view.addEventListener(Event.PLAYING, _onStateChange);
            _view.addEventListener(Event.CANPLAYTHROUGH, _this.forward);
            _view.addEventListener(Event.PAUSE, _onStateChange);
            _view.addEventListener(Event.SEEKING, _onStateChange);
            _view.addEventListener(Event.SEEKED, _this.forward);
            _view.addEventListener(Event.SWITCHING, _onSwitching);
            _view.addEventListener(Event.SWITCHED, _this.forward);
            _view.addEventListener(Event.RATECHANGE, _onRateChange);
            _view.addEventListener(Event.TIMEUPDATE, _onTimeUpdate);
            _view.addEventListener(Event.VOLUMECHANGE, _this.forward);
            _view.addEventListener(IOEvent.LOAD, _this.forward);
            _view.addEventListener(IOEvent.LOADEND, _this.forward);
            _view.addEventListener(MediaEvent.INFOCHANGE, _onInfoChange);
            _view.addEventListener(MediaEvent.STATSCHANGE, _onStatsChange);
            _view.addEventListener(MediaEvent.SEI, _this.forward);
            _view.addEventListener(MediaEvent.SCREENSHOT, _this.forward);
            _view.addEventListener(SaverEvent.WRITERSTART, _this.forward);
            _view.addEventListener(SaverEvent.WRITEREND, _this.forward);
            _view.addEventListener(Event.ENDED, _onStateChange);
            _view.addEventListener(Event.ERROR, _onError);
        }

        _this.play = function (program) {
            _intent = true;
            if (program === undefined) {
                if (_model.state() === Event.PAUSE && _view.element()) {
                    _view.play();
                    return;
                }
                program = _model.program();
            }
            if (program !== _model.program()) { _endQuality(false); }
            _beginQuality(program);
            if (!program || utils.typeOf(program.sources) !== 'array' || !program.sources.length) {
                if (_quality) { _quality.fail(); _endQuality(true); }
                _this.dispatchEvent(Event.ERROR, { name: 'NotFoundError', message: 'No media source provided.' });
                return;
            }

            clearTimeout(_retryTimer);
            _retryTimer = undefined;
            if (program !== _model.program()) {
                _switching = undefined;
                _retries = 0;
                _retrying = false;
            }
            _model.program(program);
            _view.play(program);
        };

        // A business playback choice replaces the entire source lifecycle.
        // Preserve an explicit pause/stop; the next user play uses this choice.
        _this.select = function (program) {
            if (!program || !Array.isArray(program.sources)) {
                throw { name: 'TypeError', message: 'A playback selection requires a program.' };
            }
            _selection++;
            _retries = 0;
            _switching = undefined;
            var playing = _intent && _model.state() !== Event.PAUSE;
            _this.stop();
            _view.destroy();
            _model.program(program);
            _intent = playing;
            if (playing && program.sources.length) { _this.play(program); }
        };

        _this.pause = function () {
            _intent = false;
            clearTimeout(_retryTimer);
            _retryTimer = undefined;
            _view.pause();
        };

        _this.reload = function () {
            _endQuality(false);
            if (_view) {
                _view.stop();
                _this.play(_model.program());
            }
        };

        _this.stop = function () {
            _endQuality(false);
            _intent = false;
            clearTimeout(_retryTimer);
            _retryTimer = undefined;
            _retrying = false;
            _retries = 0;
            _switching = undefined;

            if (_view) {
                _view.stop();
            }
        };

        _this.destroy = function () {
            _endQuality(false);
            _model.config.retry.count = 0;
            clearTimeout(_retryTimer);
            _retryTimer = undefined;

            if (_view) {
                _view.destroy();
                _qualityEvents.forEach(function (type) { _view.removeEventListener(type, _observeQuality); });
                _view.removeEventListener(Event.READY, _onReady);
                _view.removeEventListener(Event.PLAY, _onStateChange);
                _view.removeEventListener(Event.WAITING, _onStateChange);
                _view.removeEventListener(IOEvent.LOADSTART, _onLoadStart);
                _view.removeEventListener(IOEvent.OPEN, _this.forward);
                _view.removeEventListener(IOEvent.PROGRESS, _this.forward);
                _view.removeEventListener(IOEvent.SUSPEND, _this.forward);
                _view.removeEventListener(IOEvent.STALLED, _this.forward);
                _view.removeEventListener(IOEvent.ABORT, _this.forward);
                _view.removeEventListener(IOEvent.TIMEOUT, _this.forward);
                _view.removeEventListener(Event.DURATIONCHANGE, _onDurationChange);
                _view.removeEventListener(Event.LOADEDMETADATA, _this.forward);
                _view.removeEventListener(Event.LOADEDDATA, _this.forward);
                _view.removeEventListener(Event.CANPLAY, _onCanPlay);
                _view.removeEventListener(Event.PLAYING, _onStateChange);
                _view.removeEventListener(Event.CANPLAYTHROUGH, _this.forward);
                _view.removeEventListener(Event.PAUSE, _onStateChange);
                _view.removeEventListener(Event.SEEKING, _onStateChange);
                _view.removeEventListener(Event.SEEKED, _this.forward);
                _view.removeEventListener(Event.SWITCHING, _onSwitching);
                _view.removeEventListener(Event.SWITCHED, _this.forward);
                _view.removeEventListener(Event.RATECHANGE, _onRateChange);
                _view.removeEventListener(Event.TIMEUPDATE, _onTimeUpdate);
                _view.removeEventListener(Event.VOLUMECHANGE, _this.forward);
                _view.removeEventListener(IOEvent.LOAD, _this.forward);
                _view.removeEventListener(IOEvent.LOADEND, _this.forward);
                _view.removeEventListener(MediaEvent.INFOCHANGE, _onInfoChange);
                _view.removeEventListener(MediaEvent.STATSCHANGE, _onStatsChange);
                _view.removeEventListener(MediaEvent.SEI, _this.forward);
                _view.removeEventListener(MediaEvent.SCREENSHOT, _this.forward);
                _view.removeEventListener(SaverEvent.WRITERSTART, _this.forward);
                _view.removeEventListener(SaverEvent.WRITEREND, _this.forward);
                _view.removeEventListener(Event.ENDED, _onStateChange);
                _view.removeEventListener(Event.ERROR, _onError);
                _view = undefined;
            }
        };

        function _beginQuality(program) {
            if (_quality || !JambuKit.quality || !JambuKit.quality.enabled('error')) { return; }
            _quality = JambuKit.quality.session(program && program.vod ? 'vod' : 'live');
            document.addEventListener('visibilitychange', _onQualityVisibility);
        }

        function _endQuality(unexpected) {
            if (!_quality) { return; }
            _quality.playback('ended', _view && _view.element());
            _quality.close(unexpected);
            _quality = null;
            document.removeEventListener('visibilitychange', _onQualityVisibility);
        }

        function _onQualityVisibility() {
            if (_quality) { _quality.playback('visibilitychange', _view && _view.element()); }
        }

        function _observeQuality(e) {
            if (!_quality) { return; }
            if (e.type === Event.ERROR) {
                // Capture/record/UI errors don't terminate playback. Report
                // media failures even when the controller schedules a retry.
                if (e.data.recoverable === true && ['capture', 'record', 'play', 'seek'].indexOf(e.data.operation) >= 0) { return; }
                _quality.fail(e.data);
                _endQuality(true);
                return;
            }
            if (e.type === Event.ENDED) { _endQuality(false); return; }
            _quality.playback(e.type, _view.element(), e.type === Event.TIMEUPDATE ? e.data : null);
        }

        function _onReady(e) {
            _logger.log(e.data.kind + ' module is ready.');
            _onStateChange(e);
            if (_intent) { _this.play(_model.program()); }
        }

        function _onLoadStart(e) {
            _stalled = 0;
            _this.forward(e);
        }

        function _onDurationChange(e) {
            _model.duration(e.data.duration);
            _this.forward(e);
        }

        function _onSwitching(e) {
            var program = _model.program();
            if (!program) {
                return;
            }

            var position = _view.position();
            _switching = {
                index: e.data.index,
                offset: program.vod && position && isFinite(position.time) ? position.time : 0,
                paused: _model.state() === Event.PAUSE,
            };
            _retries = 0;
            _retrying = false;
            _logger.log('Switching definition: ' + e.data.index);
            _onStateChange(e);
            _this.play(program);
        }

        function _onCanPlay(e) {
            if (_switching) {
                var switching = _switching;
                _switching = undefined;

                if (switching.offset > 0) {
                    _view.seek(switching.offset);
                }
                if (switching.paused) {
                    _view.pause();
                }

                _this.dispatchEvent(Event.SWITCHED, { index: switching.index });
            }
            _this.forward(e);
        }

        function _onRateChange(e) {
            var position = _view.position();
            if (position) {
                _logger.log('Rate change: ' + position.rate);
            }
            _this.forward(e);
        }

        function _onTimeUpdate(e) {
            _model.setProperty('stats', {
                TimeStart: e.data.start,
                TimeEnd: e.data.buffered,
                Time: e.data.time,
                BufferLength: e.data.buffered - e.data.time,
            });
            _this.forward(e);
        }

        function _onInfoChange(e) {
            _model.setProperty('info', e.data.info);
            _this.forward(e);
        }

        function _onStatsChange(e) {
            _model.setProperty('stats', e.data.stats);
            _this.forward(e);
        }

        function _onError(e) {
            _logger.error(e.data.name + ': ' + e.data.message);

            if (e.data.recoverable === true && (['capture', 'record', 'play', 'seek'].indexOf(e.data.operation) !== -1)) {
                _this.forward(e);
                return;
            }

            if (_intent && (_retries++ < _model.config.retry.count || _model.config.retry.count === -1)) {
                _logger.log('Retrying...');
                _retrying = true;
                clearTimeout(_retryTimer);
                var selection = _selection;
                _retryTimer = setTimeout(function () {
                    if (_intent && selection === _selection) { _this.reload(); }
                }, _model.config.retry.delay);
            } else {
                var selection = _selection;
                _view.stop();
                if (selection === _selection) { _onStateChange(e); }
            }
        }

        function _onStateChange(e) {
            var state = _model.state();

            // Don't switch from error state to ended.
            if (state === e.type || e.type === Event.ENDED && (state === Event.ERROR || _retrying)) {
                return;
            }

            _retrying = false;
            _model.state(e.type);

            switch (e.type) {
                case Event.WAITING:
                    _stalled++;
                    _model.setProperty('stats', { StalledTimes: _stalled });
                    _this.dispatchEvent(MediaEvent.STATSCHANGE, { stats: { StalledTimes: _stalled } });
                    break;
                case Event.ENDED:
                    _view.stop();
                    break;
            }
            _this.forward(e);
        }

        _init();
    }

    Controller.prototype = Object.create(EventDispatcher.prototype);
    Controller.prototype.constructor = Controller;

    Player.Controller = Controller;
})(JambuKit);

