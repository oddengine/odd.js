(function (JambuKit) {
    var utils = JambuKit.utils,
        events = JambuKit.events,
        EventDispatcher = events.EventDispatcher,
        components = JambuKit.IM.UI.components,

        CLASS_MESSAGES = 'im-conversation-messages';

    function Messages(name, value, logger) {
        EventDispatcher.call(this, 'Messages', { logger: logger });

        var _this = this,
            _items,
            _data,
            _container,
            _observer,
            _elements = new WeakMap();

        function _init() {
            _items = [];
            _data = [];
            _container = utils.createElement('div', CLASS_MESSAGES + (name ? ' ' + name : ''));
            // One observer per bounded list, not a layout loop or observer per message.
            if (typeof ResizeObserver !== 'undefined') {
                _observer = new ResizeObserver(function (entries) {
                    entries.forEach(function (entry) { var item = _elements.get(entry.target); if (item) { item.resize(); } });
                });
            }
            if (value && utils.typeOf(value) !== 'string') {
                _this.update(value);
            }
        }

        _this.append = function (value) {
            if (_items.length >= 200) {
                var first = _items.shift();
                if (_observer) { _observer.unobserve(first.element()); }
                first.element().remove();
                first.destroy();
                _data.shift();
            }
            var item = new components.Message(String(_items.length), value, logger);
            _items.push(item);
            _data.push(value);
            _container.appendChild(item.element());
            _elements.set(item.element(), item);
            if (_observer) { _observer.observe(item.element()); }
            else { item.resize(); }
            if (_container.scrollHeight - _container.scrollTop - _container.clientHeight < 160) {
                _container.scrollTop = _container.scrollHeight;
            }
            return item;
        };

        _this.update = function (value, index) {
            if (index !== undefined) {
                var item = _items[index];
                if (item) {
                    _data[index] = value;
                    item.update(value);
                }
                return _data;
            }

            if (_observer) { _observer.disconnect(); }
            for (var i = 0; i < _items.length; i++) {
                _items[i].destroy();
            }
            _items = [];
            _data = [];
            utils.emptyElement(_container);
            value = (value || []).slice(-200);
            for (var j = 0; j < value.length; j++) {
                _this.append(value[j]);
            }
            return _data;
        };

        _this.receipt = function (id, summary) {
            var index = _data.findIndex(function (row) { return row.id === id; });
            if (index >= 0) { _items[index].receipt(summary); }
        };

        _this.data = function () {
            return _data;
        };

        _this.visible = function () {
            if (document.visibilityState !== 'visible') { return []; }
            var bounds = _container.getBoundingClientRect(), top = Math.max(0, bounds.top),
                bottom = Math.min(window.innerHeight, bounds.bottom), left = Math.max(0, bounds.left), right = Math.min(window.innerWidth, bounds.right);
            if (top >= bottom || left >= right) { return []; }
            return _items.filter(function (item) {
                var box = item.element().getBoundingClientRect();
                return box.top < bottom && box.bottom > top && box.left < right && box.right > left;
            }).map(function (item) { return item.data(); });
        };

        _this.element = function () {
            return _container;
        };

        _this.resize = function () {
            _items.forEach(function (item) { item.resize(); });
        };

        _this.destroy = function () {
            if (_observer) { _observer.disconnect(); }
            _items.forEach(function (item) { item.destroy(); });
            _items = [];
            _data = [];
            _container.innerHTML = '';
        };

        _init();
    }

    Messages.prototype = Object.create(EventDispatcher.prototype);
    Messages.prototype.constructor = Messages;
    Messages.prototype.kind = 'Messages';

    components.Messages = Messages;
})(JambuKit);

