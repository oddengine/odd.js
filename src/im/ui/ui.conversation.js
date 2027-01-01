(function (JambuKit) {
    var utils = JambuKit.utils, events = JambuKit.events, EventDispatcher = events.EventDispatcher,
        Event = events.Event, MouseEvent = events.MouseEvent, IMEvent = events.IMEvent,
        IM = JambuKit.IM, UI = IM.UI, Protocol = IM.Protocol, Action = Protocol.Action,
        State = { INITIALIZED: 'initialized', READY: 'ready', CLOSING: 'closing', CLOSED: 'closed' },
        _default = { kind: 'Conversation', tab: 'messages', layout: '[Messages:messages=][Composer:composer=]',
            active: '', contacts: [], conversations: {}, manageSubscriptions: true,
            composer: { maxlength: 500, placeholder: '输入消息…', tools: ['emoji', 'file', 'video-call', 'voice-call'], miniTools: ['emoji'] },
            visibility: true, readOnly: false };

    function Conversation(im, config, logger) {
        EventDispatcher.call(this, 'Conversation', { logger: logger }, Event, MouseEvent);
        var _this = this, _container = utils.createElement('div', 'im-conversation'),
            _title = utils.createElement('header', 'im-conversation-title'), _notice = utils.createElement('p', 'im-history-notice'),
            _tools = utils.createElement('div', 'im-history-tools'), _channelState = utils.createElement('div', 'im-channel-state'),
            _readyState = State.INITIALIZED, _generation = 0, _channel = null, _selected = null,
            _rows = Object.create(null), _sending = Object.create(null), _gifts = Object.create(null),
            _before = null, _outBefore = null, _loading = null, _opening = Promise.resolve(), _reload = false, _older = false,
            _read = { high: 0, low: 0 }, _history = UI.History, _latestButton, _retryHistory, _reading, _group = false, _localMore = true, _paging = false, _pageError = false,
            _readTimer = null, _marking = false, _scrollTop = 0, _touchY = 0, _pageAt = 0;
        _this.config = config;
        _this.components = {};
        _notice.setAttribute('role', 'status');
        [_title, _notice, _tools, _channelState].forEach(function (element) { _container.appendChild(element); });

        function button(label, action) {
            var element = document.createElement('button');
            element.type = 'button';
            element.title = label; element.setAttribute('aria-label', label);
            element.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="' + (label === '重试' ? 'M20 7v5h-5M4 17v-5h5M6 6a8 8 0 0 1 13 3M18 18a8 8 0 0 1-13-3' : 'M12 4v16m-7-7 7 7 7-7') + '"/></svg>';
            element.onclick = function () {
                element.disabled = true;
                Promise.resolve().then(action).catch(failure).then(function () { element.disabled = false; });
            };
            _tools.appendChild(element);
            return element;
        }
        function current(generation) { return _readyState === State.READY && _generation === generation; }
        function failure(reason) {
            reason = reason || new Error('操作未完成。');
            if (_readyState !== State.READY || reason.name === 'AbortError') { return; }
            _notice.textContent = reason.code === Protocol.Status.FORBIDDEN ? '你暂时没有发送权限。' : '操作未完成，请稍后重试。';
            _this.dispatchEvent(Event.ERROR, { name: reason.name || 'OperationError', message: _notice.textContent });
        }
        function contact(id) {
            return config.contacts.filter(function (value) { return value.id === id; })[0];
        }
        function title(id) {
            var value = contact(id);
            return value ? value.name || id : id;
        }
        function release(channel) {
            if (!channel || config.manageSubscriptions === false) { return; }
            if (channel.subscription) { channel.subscription.release(); }
            if (channel.eventSubscription) { channel.eventSubscription.release(); }
        }
        function clearRows() {
            _rows = Object.create(null);
            _before = _outBefore = null;
            _older = false; _localMore = true; _pageError = false;
            _channelState.textContent = '';
            _gifts = Object.create(null);
            render();
        }
        function merge(row) {
            var before = _rows[row.id];
            if (before && before.packet && !row.packet) {
                row.packet = before.packet;
                row.state = before.state;
                row.gift = before.gift;
            }
            if (before && !row.sequence) { row.sequence = before.sequence; row.messageId = before.messageId; }
            if (_sending[row.id]) { row.state = 'sending'; }
            if (row.state !== 'unknown' && row.state !== 'sending') { delete _gifts[row.id]; }
            if (_gifts[row.id]) { row.state = 'gift-pending'; }
            row.from = title(row.from);
            if (row.incoming && row.sequence && Protocol.compare64(row.sequence, _read) <= 0) { row.state = 'read'; }
            row.receipts = !row.incoming && row.sequence && _reading && _reading.supported() ? function (anchor) { _reading.inspect(row, anchor); } : null;
            row.receiptSummary = _reading ? _reading.summary(row) : null;
            row.retry = row.packet && (row.state === 'unknown' || row.state === 'gift-pending') ? function () { retry(row).catch(failure); } : null;
            row.openAttachment = row.attachment && typeof config.openAttachment === 'function' ? function () {
                return config.openAttachment(row.attachment, { target: _this.target(), incoming: row.incoming });
            } : null;
            row.loadVoice = row.attachment && typeof config.loadVoice === 'function' ? function (signal) {
                return config.loadVoice(row.attachment, signal);
            } : null;
            _rows[row.id] = row;
        }
        function render(older) {
            if (_reading) { _reading.hide(); }
            var rows = Object.keys(_rows).map(function (id) { return _rows[id]; }).sort(_history.compare);
            rows = older ? rows.slice(0, 200) : rows.slice(-200);
            _rows = Object.create(null);
            rows.forEach(function (row) { _rows[row.id] = row; });
            var messages = _this.components.messages;
            if (messages) {
                var element = messages.element(), previous = messages.data(), anchor = null, offset = 0,
                    atBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
                Array.prototype.some.call(element.children, function (node, index) {
                    if (node.getBoundingClientRect().bottom > element.getBoundingClientRect().top && previous[index]) {
                        anchor = previous[index].id; offset = node.getBoundingClientRect().top - element.getBoundingClientRect().top; return true;
                    }
                    return false;
                });
                messages.update(rows.map(function (row) {
                    row.showSender = _group;
                    if (typeof config.formatMessage !== 'function' && typeof config.messageSenderName !== 'function') { return row; }
                    var copy = utils.extendz({}, row);
                    if (typeof config.formatMessage === 'function') {
                        copy.text = String(config.formatMessage(row.text, { target: _this.target(), incoming: row.incoming }));
                    }
                    if (!row.channelEvent && typeof config.messageSenderName === 'function') {
                        copy.from = config.messageSenderName(row.senderId || row.from, !row.incoming);
                    }
                    return copy;
                }));
                var index = rows.findIndex(function (row) { return row.id === anchor; });
                if ((older || !atBottom) && index >= 0 && element.children[index]) {
                    element.scrollTop += element.children[index].getBoundingClientRect().top - element.getBoundingClientRect().top - offset;
                } else if (!older) { element.scrollTop = element.scrollHeight; }
                _scrollTop = element.scrollTop;
                scheduleRead();
            }
            _latestButton.hidden = !_channel || !_older;
            _retryHistory.hidden = !_pageError;
            _tools.hidden = _latestButton.hidden && _retryHistory.hidden;
        }
        _this.refreshMessageNames = function () {
            if (_readyState === State.READY) { render(_older); }
        };
        function load(older) {
            var channel = _channel, generation = _generation;
            if (!channel || !channel.storage) { return Promise.resolve(); }
            if (_loading) { if (!older) { _reload = true; } return _loading; }
            if (older) { _older = true; }
            var store = channel.storage, incoming = channel.broadcast ?
                channel.visit ? store.eventHistory(channel.visit.conversationId, channel.visit.epoch, older ? _before : null, 32) : Promise.resolve([]) :
                store.history(channel.id, older ? _before : null, 32);
            _loading = Promise.all([incoming, store.outgoing(channel.id, older ? _outBefore : null, 32),
                channel.broadcast ? Promise.resolve(null) : store.projection(channel.id),
                channel.broadcast ? Promise.resolve([]) : store.gaps(channel.id)]).then(function (values) {
                if (!current(generation) || _channel !== channel) { return; }
                if (!older) {
                    var retained = Object.create(null);
                    Object.keys(_rows).forEach(function (id) {
                        var row = _rows[id];
                        if (!row.reliable || row.local || _sending[id]) { retained[id] = row; }
                    });
                    _rows = retained;
                    _older = false;
                }
                if (values[2]) { _read = values[2].readSequence; }
                values[0].forEach(function (record) { merge(channel.broadcast ? _history.event(record) : _history.message(record, im.userId())); });
                values[1].forEach(function (record) { merge(_history.outgoing(record, im.userId())); });
                if (values[0].length) { _before = { high: values[0][0].high, low: values[0][0].low }; }
                if (values[1].length) { _outBefore = values[1][0].id; }
                _localMore = values[0].length >= 32 || values[1].length >= 32;
                render(older);
            });
            var pending = _loading;
            function finish() {
                if (_loading !== pending) { return; }
                _loading = null;
                if (_reload) { _reload = false; load(false).catch(failure); }
            }
            pending.then(finish, finish);
            return pending;
        }
        async function open(target, generation) {
            if (!im.connected()) { _notice.textContent = '正在重新连接…'; return; }
            var channelTarget = target.type === 'channel', delivery = channelTarget ? im.messageDelivery() : '',
                store = im.storage(), broadcast = target.type === 'room' || channelTarget && delivery === 'best-effort',
                resolved, readOnly = config.readOnly === true || target.type === 'system';
            if (channelTarget && !delivery) { throw new Error('节点尚未提供频道消息策略，请更新节点后重新连接。'); }
            if (target.type === 'conversation' && store && typeof store.destination === 'function') {
                var saved = await store.destination(target.id);
                if (!current(generation)) { return; }
                _group = !!(saved && saved.target && /^(channel|room|group)$/.test(saved.target.type));
                readOnly = config.readOnly === true || !!(saved && saved.target && saved.target.type === 'system');
            }
            var reads = ['history', 'outgoing', 'outboxEntry', 'projection', 'gaps', 'destination', 'saveRead', 'eventHistory'];
            if (!broadcast && (!store || reads.some(function (name) { return typeof store[name] !== 'function'; }))) {
                throw new Error('可靠会话需要支持历史记录的持久消息存储。');
            }
            if (!broadcast) { resolved = await im.resolve(target); }
            if (!current(generation)) { return; }
            var destination = broadcast ? target : { type: 'conversation', id: resolved.conversationId },
                channel = { id: destination.id, target: destination, broadcast: broadcast, session: store, user: im.userId(), storage: store && reads.every(function (name) { return typeof store[name] === 'function'; }) ? store : null, resolution: resolved, visit: null, events: false, ready: false };
            // Best-effort channel chat has no persisted message history. The
            // host owns channel publication events on its separate subscription.
            if (channelTarget && broadcast) { channel.storage = null; }
            channel.readOnly = readOnly;
            _channel = channel;
            if (_this.components.composer) { _this.components.composer.element().hidden = readOnly; }
            if (!broadcast && target.type !== 'conversation') {
                var value = _selected || contact(config.active) || {};
                await store.destination(channel.id, { target: target, name: String(value.name || target.id).slice(0, 128), avatar: String(value.avatar || '').slice(0, 2048) });
            }
            if (!current(generation)) { release(channel); return; }
            if (config.manageSubscriptions !== false) {
                channel.subscription = UI.Subscriptions.acquire(im, destination, broadcast ? {} : { messaging: true,
                    actions: Action.MESSAGE_SUBSCRIBE | Action.MESSAGE_COMMIT | Action.MESSAGE_READ });
                await channel.subscription.ready;
            } else {
                await im.refresh(destination, broadcast ? Action.MESSAGE_SUBSCRIBE : Action.MESSAGE_READ, !broadcast);
            }
            if (!current(generation)) { release(channel); return; }
            if (broadcast) {
                if (!readOnly) {
                    try { await im.refresh(destination, Action.MESSAGE_PUBLISH, false); }
                    catch (reason) {
                        if (reason.name !== 'NotAllowedError') { throw reason; }
                        readOnly = channel.readOnly = true;
                        if (_this.components.composer) { _this.components.composer.element().hidden = true; }
                    }
                }
                if (channel.storage && config.manageSubscriptions === false && typeof store.eventVisit === 'function') {
                    var visit = await store.eventVisit(target.id);
                    if (visit) { channel.visit = { conversationId: visit.stream, epoch: visit.epoch }; }
                    var state = await im.channelState(target.id);
                    if (current(generation)) { channelState(state); }
                }
                if (channel.storage && config.manageSubscriptions !== false) {
                    try {
                        channel.eventSubscription = UI.Subscriptions.acquire(im, destination, { messaging: true, topic: 'events', resume: true });
                        channel.visit = await channel.eventSubscription.ready;
                        channel.events = true;
                    } catch (reason) {
                        if (current(generation)) { _notice.textContent = '频道可靠状态暂不可用：' + reason.message; }
                    }
                }
            }
            if (!current(generation)) { release(channel); return; }
            channel.ready = true;
            if (!broadcast) { _this.dispatchEvent(Event.CHANGE, { name: 'conversation-resolved', conversationId: channel.id }); }
            if (!broadcast) { _notice.textContent = ''; }
            await load(false);
            if (current(generation)) {
                await _reading.attach(channel);
                if (current(generation)) {
                    Object.keys(_rows).forEach(function (id) { merge(_rows[id]); });
                    render();
                    await pageHistory(false);
                }
            }
        }
        async function send(text, attachment, prepared) {
            var channel = _channel, generation = _generation;
            if (!channel || !channel.ready || !im.connected()) { throw new Error('请先选择已连接的会话。'); }
            if (channel.readOnly) { throw new Error('当前会话仅供接收与查看。'); }
            if (Object.keys(_sending).length >= 8) { throw new Error('请等待正在发送的消息完成。'); }
            var id = channel.broadcast ? null : Protocol.messageId(channel.resolution.partition, channel.resolution.partitions), key = id ? _history.hex(id) : utils.guid(),
                row = { id: key, text: text, from: im.userId(), align: 'right', incoming: false, reliable: !channel.broadcast, ephemeral: channel.broadcast,
                    timestamp: Date.now(), time: new Date().toLocaleTimeString(), state: 'sending', clientMessageId: id, attachment: attachment };
            if (!attachment && _this.components.composer) { _this.components.composer.clear(config.active); }
            _sending[key] = true;
            merge(row);
            render();
            try {
                if (prepared) { prepared({ id: key, reliable: !channel.broadcast }); }
                await im.refresh(channel.target, Action.MESSAGE_PUBLISH, !channel.broadcast);
                if (im.storage() !== channel.session || im.userId() !== channel.user) { throw new Error('保存发送前连接已变化。'); }
                var options = channel.broadcast ? { ext: [{ key: 'clientMessageId', type: Protocol.Type.STRING, value: key }] } :
                    { messaging: true, clientMessageId: id, ext: [] };
                if (attachment) {
                    options.ext.push({ key: 'attachment', type: Protocol.Type.OBJECT, value: [
                        { key: 'version', type: Protocol.Type.UINT32, value: 1 },
                        { key: 'id', type: Protocol.Type.STRING, value: attachment.id },
                        { key: 'name', type: Protocol.Type.STRING, value: attachment.name },
                        { key: 'size', type: Protocol.Type.STRING, value: attachment.size }
                    ] });
                    if (attachment.kind === 'voice') {
                        options.ext[options.ext.length - 1].value.push(
                            { key: 'kind', type: Protocol.Type.STRING, value: 'voice' },
                            { key: 'durationMs', type: Protocol.Type.UINT32, value: attachment.durationMs });
                    }
                }
                await im.send(channel.target, text, options);
                row.state = channel.broadcast ? 'sent' : 'accepted';
            } catch (reason) {
                row.state = channel.broadcast ? 'failed' : 'unknown';
                if (!channel.broadcast) {
                    try {
                        var saved = await channel.storage.outboxEntry(id);
                        if (saved) { row = _history.outgoing(saved, im.userId()); }
                        else { row.state = 'failed'; row.local = true; }
                    } catch (storageError) { row.local = true; }
                }
                if (current(generation)) { failure(reason); }
            } finally {
                delete _sending[key];
                if (current(generation)) {
                    if (channel.broadcast || row.local) { merge(row); render(); }
                    if (!channel.broadcast) { await load(false).catch(failure); }
                }
            }
            return { id: key, state: row.state };
        }
        async function retry(row) {
            var channel = _channel, generation = _generation;
            if (!channel || !channel.ready || !im.connected() || !row.packet || _sending[row.id]) { return; }
            _sending[row.id] = true;
            merge(row);
            render();
            try {
                if (row.gift) { await im.recover(); }
                else {
                    var packet = Protocol.decode(row.packet), target = _history.object(packet.fields[0].value);
                    await im.refresh(target, Action.MESSAGE_PUBLISH, true);
                    if (im.storage() !== channel.session || im.userId() !== channel.user) { throw new Error('重试前连接已变化。'); }
                    await im.request(Protocol.Opcode.PUBLISH, packet.fields, true);
                }
            } catch (reason) { if (current(generation)) { failure(reason); } }
            finally { delete _sending[row.id]; if (current(generation)) { await load(false).catch(failure); } }
        }
        async function markRead() {
            var channel = _channel, generation = _generation;
            if (!channel || !channel.ready || channel.broadcast || !im.connected() || !activeViewport()) { return; }
            var rows = _this.components.messages.visible().filter(function (row) { return row.incoming && row.sequence && row.messageId; }).sort(_history.compare),
                last = rows[rows.length - 1];
            if (!last || Protocol.compare64(last.sequence, _read) <= 0) { return; }
            await im.refresh(channel.target, Action.MESSAGE_READ, true);
            if (!current(generation) || _channel !== channel || !activeViewport()) { return; }
            await im.read(channel.id, last.messageId, last.sequence);
            await channel.storage.saveRead(channel.id, last.sequence);
            if (current(generation)) {
                _read = last.sequence;
                Object.keys(_rows).forEach(function (id) { merge(_rows[id]); });
                _this.dispatchEvent(Event.CHANGE, { name: 'messages-read', conversationId: channel.id });
            }
        }
        function activeViewport() {
            return document.visibilityState === 'visible' && document.hasFocus() && _container.isConnected &&
                _container.getClientRects().length > 0 && (typeof config.isVisible !== 'function' || config.isVisible());
        }
        function scheduleRead() {
            clearTimeout(_readTimer);
            if (!activeViewport()) { return; }
            var generation = _generation;
            _readTimer = setTimeout(async function () {
                if (!current(generation) || !activeViewport() || _marking) { return; }
                _marking = true;
                _reading.refresh();
                try { await markRead(); if (current(generation)) { await _reading.seen(); } }
                catch (reason) { /* Read progress is retried on the next visible interaction. */ }
                finally { _marking = false; }
            }, 500);
        }
        async function pageHistory(older) {
            var channel = _channel, generation = _generation;
            if (!channel || !channel.ready || _paging || !im.connected()) { return; }
            if (older && !_localMore && !_reading.hasMore()) { return; }
            _paging = true; _pageAt = Date.now(); _pageError = false;
            _notice.textContent = '正在加载消息…'; render(_older);
            try {
                if (older) { await load(true); }
                if (!current(generation)) { return; }
                for (var attempt = 0; ; ++attempt) {
                    try { await _reading.history(!older); break; }
                    catch (reason) {
                        // A newly created channel may still be preparing its
                        // delivery window. Retry only this transient status.
                        if (reason.code !== Protocol.Status.NOT_READY || attempt >= 3) { throw reason; }
                        await new Promise(function (resolve) { setTimeout(resolve, 250 * Math.pow(2, attempt)); });
                        if (!current(generation) || _channel !== channel || !im.connected()) { return; }
                    }
                }
                if (current(generation)) { _notice.textContent = !_localMore && !_reading.hasMore() ? '没有更早的消息了' : ''; }
            } catch (reason) {
                if (current(generation)) { _pageError = true; _notice.textContent = '历史消息暂时无法加载'; }
            } finally { if (current(generation)) { _paging = false; render(_older); } }
        }
        function earlier() {
            var element = _this.components.messages.element();
            if (activeViewport() && element.scrollTop < 72 && Date.now() - _pageAt > 600) { pageHistory(true); }
        }
        function onScroll() {
            var top = _this.components.messages.element().scrollTop;
            if (top < _scrollTop) { earlier(); }
            _scrollTop = top; scheduleRead();
        }
        function onWheel(event) { if (event.deltaY < 0) { earlier(); } }
        function onTouchStart(event) { _touchY = event.touches[0].clientY; }
        function onTouchMove(event) { if (event.touches[0].clientY - _touchY > 24) { earlier(); _touchY = event.touches[0].clientY; } }
        function onHistoryKey(event) { if (['Home', 'PageUp', 'ArrowUp'].indexOf(event.key) >= 0) { earlier(); } }
        function channelState(value) {
            _channelState.textContent = '';
            var status = document.createElement('p');
            status.textContent = value.known ? '频道状态已同步' : '频道状态未知，正在等待恢复';
            _channelState.appendChild(status);
            (value.states || []).slice(0, 64).forEach(function (state) {
                if (['room.state', 'stage.policy', 'stage.member'].indexOf(state.kind) < 0) { return; }
                var row = document.createElement('p');
                row.textContent = state.kind === 'room.state' ? '频道：' + state.payload.state : state.kind === 'stage.policy' ?
                    '发言模式：' + state.payload.mode + ' · 席位：' + state.payload.capacity :
                    '发言成员：' + state.entityId + ' · ' + state.payload.state;
                _channelState.appendChild(row);
            });
        }
        function onMessage(event) {
            var value = event.data, channel = _channel;
            if (_readyState !== State.READY || !channel || !value.target) { return; }
            if (value.messaging && value.target.type === 'room') {
                if (!channel.broadcast || channel.id !== value.target.id) { return; }
                if (value.type === 'room.snapshot') { channelState(value.content); return; }
                if (value.event && value.meta) { merge(_history.fact(value.event, value.meta)); render(_older); }
                return;
            }
            if (value.messaging) {
                // Channel publication snapshots share this holder's connection.
                if (!value.meta || value.target.type === 'channel') { return; }
                if (value.meta.conversationId === channel.id) {
                    if (_older) { _latestButton.title = '有新消息，回到最新'; _latestButton.setAttribute('aria-label', _latestButton.title); _latestButton.hidden = _tools.hidden = false; }
                    else { load(false).catch(failure); }
                }
                return;
            }
            if (channel.broadcast && value.target.id === channel.id && value.sender) {
                if (value.sender.id === im.userId() && value.ext && value.ext.clientMessageId && _rows[value.ext.clientMessageId]) { return; }
                merge(_history.received(value, im.userId()));
                render(_older);
            }
        }
        function onNotify(event) {
            if (_readyState !== State.READY || !_channel) { return; }
            var value = event.data.payload || {};
            if (event.data.event === Protocol.Event.IM_SUBSCRIBE_STOP && value.target && value.target.id === _channel.id) {
                _notice.textContent = '聊天暂时不可用，请重新打开。';
                if (_channel.broadcast && event.data.messaging) {
                    _channel.visit = null;
                    _channel.events = false;
                    channelState({ known: false, states: [] });
                } else { _channel.ready = false; _reading.close(); }
                return;
            }
            if (event.data.event !== Protocol.Event.IM_SYNC_REQUIRED) { return; }
            if (value.kind === 'expired' && value.conversationId === _channel.id) { _notice.textContent = '部分消息在取回前已过期。'; }
            if (value.kind === 'gift' && value.outcome && value.outcome.state === 'committed' && value.outcome.deliveryState !== 'accepted') {
                if (Object.keys(_gifts).length < 200) { _gifts[value.id] = true; }
            }
            if ((value.kind === 'outbox' && (!value.conversationId || value.conversationId === _channel.id)) ||
                value.kind === 'results' || value.kind === 'conversations' || value.kind === 'gift') {
                if (!_older) { load(false).catch(failure); }
            }
        }
        function onReady() { _this.active(config.active, _selected); }
        function onClose() {
            ++_generation;
            _channel = null;
            _reading.close();
            _paging = _marking = false; clearTimeout(_readTimer);
            _notice.textContent = '正在重新连接…';
            Object.keys(_rows).forEach(function (id) { if (_rows[id].state === 'sending') { _rows[id].state = 'unknown'; } });
            render();
        }
        function onComponent(event) {
            if (_readyState !== State.READY) { return; }
            if (event.type === MouseEvent.CLICK && event.data.name === 'send') { send(event.data.text).catch(failure); }
            _this.forward(event);
        }
        _this.active = function (id, selected) {
            if (id === undefined || _readyState === State.CLOSED) { return config.active; }
            if (id === config.active && _channel && _channel.ready &&
                (!selected || JSON.stringify(selected.target) === JSON.stringify(_this.target()))) { return id; }
            var previous = _channel, previousId = config.active;
            _channel = null;
            _reading.close(); _paging = _marking = false; clearTimeout(_readTimer);
            config.active = id;
            _container.setAttribute('data-conversation', id);
            _selected = selected || (id === previousId ? _selected : null) || contact(id);
            _group = /^(channel|room|group)$/.test((_this.target() || {}).type);
            var generation = ++_generation;
            release(previous);
            _title.textContent = _selected ? _selected.name || id : id || '';
            _notice.textContent = '';
            _read = { high: 0, low: 0 };
            clearRows();
            if (_this.components.composer) { _this.components.composer.conversation(id); _this.components.composer.state(id ? 'off' : 'empty'); }
            _opening = id ? open(_this.target(), generation) : Promise.resolve();
            _opening.catch(function (reason) {
                if (current(generation)) {
                    failure(reason);
                    load(false).catch(failure);
                }
            });
            return id;
        };
        _this.open = function (id, selected) {
            _this.active(id, selected);
            return _opening;
        };
        _this.ready = function () { return _opening; };
        _this.sendAttachment = function (value, prepared) {
            var file = _history.attachment(value);
            return file ? send(file.kind === 'voice' ? '[语音] ' + Math.ceil(file.durationMs / 1000) + ' 秒' : '[文件] ' + file.name, file, typeof prepared === 'function' ? prepared : null) : Promise.reject(new TypeError('文件消息信息无效。'));
        };
        // Resolve an incoming private conversation only on a host action. Do
        // not guess a peer from its label or derive business identity in the UI.
        _this.destination = async function () {
            var target = _this.target(), channel = _channel, generation = _generation;
            if (!channel || !channel.ready || !target) { return null; }
            if (target.type !== 'conversation') { return target; }
            var saved = await channel.storage.destination(target.id);
            if (saved && saved.target) { return saved.target; }
            var candidate = Object.keys(_rows).map(function (id) { return _rows[id]; }).reverse().filter(function (row) {
                return row.incoming && !row.channelEvent && row.senderId && row.senderId !== im.userId();
            })[0];
            if (!candidate) { return null; }
            var peer = { type: 'user', id: candidate.senderId }, resolved = await im.resolve(peer);
            if (!current(generation) || _channel !== channel || resolved.conversationId !== target.id) { return null; }
            await channel.storage.destination(target.id, { target: peer, name: candidate.from, avatar: '' });
            return peer;
        };
        _this.target = function () {
            if (!config.active) { return null; }
            if (_selected && _selected.target) { return _selected.target; }
            return { type: _selected && _selected.type === 'group' ? 'group' : _selected && _selected.type === 'channel' ? 'room' :
                _selected && _selected.type === 'conversation' || /^c-[0-9a-f]{64}$/.test(config.active) ? 'conversation' : 'user', id: config.active };
        };
        _this.readingPreferences = function (enabled) { return _reading.preferences(enabled); };
        _this.readingSupported = function () { return _reading.supported(); };
        _this.presentation = function (value) { return _this.components.composer && _this.components.composer.presentation(value); };
        _this.state = function () { return _readyState; };
        _this.element = function () { return _container; };
        _this.resize = function (width, height) { Object.keys(_this.components).forEach(function (key) { _this.components[key].resize(width, height); }); };
        _this.destroy = function () {
            var previous = _channel;
            _channel = null;
            release(previous);
            _readyState = State.CLOSING;
            _reading.destroy(); clearTimeout(_readTimer);
            var messages = _this.components.messages && _this.components.messages.element();
            if (messages) {
                messages.removeEventListener('scroll', onScroll); messages.removeEventListener('wheel', onWheel);
                messages.removeEventListener('touchstart', onTouchStart); messages.removeEventListener('touchmove', onTouchMove);
                messages.removeEventListener('keydown', onHistoryKey);
            }
            window.removeEventListener('focus', scheduleRead); document.removeEventListener('visibilitychange', scheduleRead);
            ++_generation;
            im.removeEventListener(IMEvent.MESSAGE, onMessage);
            im.removeEventListener(IMEvent.NOTIFY, onNotify);
            im.removeEventListener(Event.READY, onReady);
            im.removeEventListener(Event.CLOSE, onClose);
            Object.keys(_this.components).forEach(function (key) { _this.components[key].removeGlobalListener(onComponent); _this.components[key].destroy(); });
            _this.components = {};
            _tools.querySelectorAll('button').forEach(function (button) { button.onclick = null; });
            _rows = Object.create(null);
            _readyState = State.CLOSED;
        };

        _latestButton = button('回到最新消息', async function () {
            _older = false; await load(false); await pageHistory(false);
            var element = _this.components.messages.element(); element.scrollTop = element.scrollHeight;
            _latestButton.title = '回到最新消息'; _latestButton.setAttribute('aria-label', _latestButton.title);
        });
        _retryHistory = button('重试', function () { return pageHistory(_older); });
        _reading = new UI.Reading(im, {
            active: activeViewport,
            host: function () { return _container; },
            names: function (ids) { return typeof config.resolveReceiptMembers === 'function' ? config.resolveReceiptMembers(ids) : Promise.resolve([]); },
            counts: function (id, summary) {
                if (_rows[id]) { _rows[id].receiptSummary = summary; }
                if (_this.components.messages) { _this.components.messages.receipt(id, summary); }
            },
            visible: function () { return _this.components.messages ? _this.components.messages.visible() : []; },
            changed: function () { Object.keys(_rows).forEach(function (id) { merge(_rows[id]); }); render(_older); },
            show: function (records) {
                records.forEach(function (record) {
                    if (record.kind === 'message') { merge(_history.message({ packet: record.packet }, im.userId())); }
                });
                render(_older);
            },
        });
        _container.appendChild(_reading.element());
        var expression = /\[([a-z]+)\:([a-z]+)=([^\]]+)?\]/gi, match;
        while ((match = expression.exec(config.layout)) !== null) {
            var component = new UI.components[match[1]](match[2], match[3], logger);
            component.addGlobalListener(onComponent);
            _container.appendChild(component.element());
            _this.components[match[2]] = component;
        }
        if (_this.components.composer) {
            _this.components.composer.update(config.composer);
            _this.components.composer.element().hidden = config.readOnly === true;
        }
        if (_this.components.messages) {
            var messages = _this.components.messages.element();
            messages.tabIndex = 0; messages.setAttribute('aria-label', '聊天消息');
            messages.addEventListener('scroll', onScroll, { passive: true }); messages.addEventListener('wheel', onWheel, { passive: true });
            messages.addEventListener('touchstart', onTouchStart, { passive: true }); messages.addEventListener('touchmove', onTouchMove, { passive: true });
            messages.addEventListener('keydown', onHistoryKey);
        }
        window.addEventListener('focus', scheduleRead); document.addEventListener('visibilitychange', scheduleRead);
        _readyState = State.READY;
        im.addEventListener(IMEvent.MESSAGE, onMessage);
        im.addEventListener(IMEvent.NOTIFY, onNotify);
        im.addEventListener(Event.READY, onReady);
        im.addEventListener(Event.CLOSE, onClose);
        _this.active(config.active || (config.contacts[0] && config.contacts[0].id) || '');
    }
    Conversation.prototype = Object.create(EventDispatcher.prototype);
    Conversation.prototype.constructor = Conversation;
    Conversation.prototype.kind = 'Conversation';
    Conversation.prototype.CONF = _default;
    Conversation.State = State;
    UI.register(Conversation);
})(JambuKit);

