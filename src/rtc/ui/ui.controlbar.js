(function (JambuKit) {
    var utils = JambuKit.utils,
        events = JambuKit.events,
        EventDispatcher = events.EventDispatcher,
        MouseEvent = events.MouseEvent,
        RTC = JambuKit.RTC,
        UI = RTC.UI,
        components = UI.components,

        CLASS_CONTROLBAR = 'pe-controlbar',

        _regi = /\[([a-z]+)\:([a-z-]+)=([^\]]*)\]/gi,
        _default = {
            kind: 'Controlbar',
            layout: '[Toggle:microphone=on off=Microphone Off;on=Microphone On]' +
                    '[Toggle:camera=on off=Camera Off;on=Camera On]' +
                    '[Toggle:sharing=off off=Share Screen;on=Stop Sharing]' +
                    '|' +
                    '[Toggle:layout=right right=Right;bottom=Bottom;left=Left;top=Top;hidden=Hidden]' +
                    '[Button:settings=Settings]' +
                    '[Toggle:theater=off off=Enter Theater Mode;on=Exit Theater Mode]' +
                    '[Toggle:fullscreen=off off=Enter Fullscreen;on=Exit Fullscreen]' +
                    '|' +
                    '[Toggle:calling=off off=Call;on=Hang Up]',
            labels: { more: 'More controls', close: 'Close controls', controls: 'Media controls', layout: 'Layout', grid: 'Grid', show: 'Show controls', volume: 'Volume', timebar: 'Playback position' },
            autohide: true,
            visibility: true,
        };

    function Controlbar(config, logger) {
        EventDispatcher.call(this, 'Controlbar', { logger: logger }, MouseEvent);

        var _this = this,
            _logger = logger,
            _container,
            _content,
            _presentation,
            _entries = [];

        function _init() {
            _this.config = utils.extendz({}, _default, config);
            _this.components = {};

            _container = utils.createElement('div', CLASS_CONTROLBAR);

            _content = utils.createElement('div');
            _container.appendChild(_content);

            _buildComponents();
            _presentation = new utils.MediaControls(_container, _content, _entries, { module: 'rtc', labels: _this.config.labels });
        }

        function _buildComponents() {
            var layouts = _this.config.layout.split('|');
            if (layouts.length !== 3) {
                throw { name: 'DataError', message: 'Controlbar should have exactly 3 sections.' };
            }

            var sections = ['left', 'center', 'right'];
            for (var i = 0; i < layouts.length; i++) {
                var section = utils.createElement('div', 'pe-' + sections[i]);
                var arr;
                _regi.lastIndex = 0;
                while ((arr = _regi.exec(layouts[i])) !== null) {
                    _buildComponent(section, arr[1], arr[2], arr[3]);
                }
                _content.appendChild(section);
            }
        }

        function _buildComponent(container, type, name, value) {
            if (typeof components[type] !== 'function' || _this.components[name]) {
                throw { name: 'DataError', message: 'Unknown or duplicate control: ' + name + '.' };
            }
            var component = new components[type](name, value, _logger);
            if (typeof component.label === 'function' && _this.config.labels[name]) { component.label(_this.config.labels[name], _this.config.labels.grid); }
            component.addGlobalListener(_this.forward);
            container.appendChild(component.element());
            _this.components[name] = component;
            if (component.kind === 'Slider' && _this.config.labels[name]) {
                component.element().setAttribute('aria-label', _this.config.labels[name]);
            }
            _entries.push({ name: name, component: component, element: component.element() });
        }

        _this.state = function (name, value) {
            var component = _this.components[name];
            if (component && component.kind === 'Toggle') {
                component.switch(value);
            }
        };

        _this.measure = function (measurement) {
            var microphone = _this.components.microphone;
            if (!microphone) { return; }
            var element = microphone.element();
            element.setAttribute('audio-state', measurement.state);
            element.style.setProperty('--pe-audio-level', (measurement.value || 0) + '%');
        };

        _this.element = function () {
            return _container;
        };

        _this.bind = function (wrapper, activity) { _presentation.bind(wrapper, activity); };
        _this.visible = function (visible) { return _presentation.visible(visible); };
        _this.active = function () { return _presentation.active(); };

        _this.resize = function (width, height) {
            utils.forEach(_this.components, function (_, component) { component.resize(width, height); });
            _presentation.resize();
        };

        _this.destroy = function () {
            if (_presentation) { _presentation.destroy(); }
            utils.forEach(_this.components, function (_, component) {
                component.removeGlobalListener(_this.forward);
                component.destroy();
            });
            _this.components = {};
        };

        try {
            _init();
        } catch (error) {
            _this.destroy();
            throw error;
        }
    }

    Controlbar.prototype = Object.create(EventDispatcher.prototype);
    Controlbar.prototype.constructor = Controlbar;
    Controlbar.prototype.kind = 'Controlbar';
    Controlbar.prototype.CONF = _default;

    UI.register(Controlbar);
})(JambuKit);

