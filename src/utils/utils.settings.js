(function (JambuKit) {
    var utils = JambuKit.utils,
        Event = JambuKit.events.Event,
        EventDispatcher = JambuKit.events.EventDispatcher;

    // Defaults belong to this module. Storage and low-frequency invalidation
    // are injected; saving never reconfigures an active media connection.
    function Settings(config) {
        config = config || {};
        EventDispatcher.call(this, 'Settings', {}, [Event.CHANGE]);
        var _this = this, defaults = {
            profile: config.module === 'rtc' ? '720P_2' : '180P_1',
            camera: '', microphone: '', layout: 'right',
        };
        var encodings = JambuKit.RTC && JambuKit.RTC.Encodings;
        if (config.module === 'rtc') { defaults.joinAudio = false; defaults.joinVideo = false; }
        if (JambuKit.RTC && JambuKit.RTC.Beauty) { defaults.beauty = { enabled: false, whitening: 0.2, smoothing: 0.3 }; }
        if (encodings) {
            defaults.video = { svc: false, encodings: [] };
            var rtcDefaults = config.module === 'rtc' && JambuKit.RTC.UI ? JambuKit.RTC.UI.prototype.CONF : JambuKit.RTC.prototype.CONF;
            defaults.codecpreferences = rtcDefaults.codecpreferences.slice(0);
        }
        Object.keys(defaults).forEach(function (name) {
            if (config.defaults && config.defaults[name] !== undefined) {
                defaults[name] = name === 'video' ? utils.extendz({}, defaults.video, config.defaults.video) : config.defaults[name];
            }
        });
        defaults = utils.extendz({}, defaults);
        var values = utils.extendz({}, defaults), version = 0,
            generation = 0, preview = null, closed = false, saving = false,
            loading = null, refresh = false, unsubscribe, storageError = null,
            previewOutput = null, beauty = null, beautyGeneration = 0;

        _this.describe = function () {
            var profiles = JambuKit.RTC && JambuKit.RTC.Constraints || {};
            return { module: config.module || 'im', profiles: Object.keys(profiles),
                layouts: ['right', 'top', 'bottom', 'left', 'grid'],
                preview: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
                devices: !!(navigator.mediaDevices && navigator.mediaDevices.enumerateDevices),
                autoJoin: config.module === 'rtc',
                beauty: !!(JambuKit.RTC && JambuKit.RTC.Beauty),
                encodings: encodings ? encodings.describe() : null,
                persistence: config.storage ? 'host' : 'instance', scope: 'next-session' };
        };
        _this.read = function () {
            return { effective: utils.extendz({}, values), defaults: utils.extendz({}, defaults),
                version: version, capabilities: _this.describe(),
                storageError: storageError ? { name: storageError.name, message: storageError.message } : null };
        };
        _this.validate = function (draft) {
            var errors = {}, result = utils.extendz({}, values), description = _this.describe();
            if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
                return { value: result, errors: { form: 'Invalid settings format.' } };
            }
            Object.keys(draft).forEach(function (name) {
                if (Object.keys(defaults).indexOf(name) < 0) { errors[name] = 'Unsupported setting.'; return; }
                var value = draft[name];
                if (name === 'profile' && description.profiles.indexOf(value) < 0 ||
                    name === 'layout' && description.layouts.indexOf(value) < 0 ||
                    (name === 'joinAudio' || name === 'joinVideo') && typeof value !== 'boolean' ||
                    (name === 'camera' || name === 'microphone') && !(typeof value === 'boolean' ||
                        typeof value === 'string' && value.length <= 256)) {
                    errors[name] = 'The setting value is unavailable.'; return;
                }
                result[name] = description.autoJoin && (name === 'camera' || name === 'microphone') && value === false ? '' : utils.extendz({}, { value: value }).value;
            });
            if (encodings) {
                try { encodings.validate(result.video, result.codecpreferences); }
                catch (error) { errors.video = error.message; }
            }
            if (description.beauty) {
                try { JambuKit.RTC.Beauty.parameters(result.beauty); }
                catch (error) { errors.beauty = error.message; }
            }
            return { value: result, errors: errors };
        };
        function _changed(reason) {
            if (!closed) { _this.dispatchEvent(Event.CHANGE, { name: 'settings', reason: reason, value: _this.read() }); }
        }
        function _storageFailed(error) {
            storageError = { name: error.name || 'UnknownError', message: error.message || 'Local settings are unavailable.' };
            if (!closed) { _this.dispatchEvent(Event.CHANGE, { name: 'settings-error', error: storageError }); }
        }
        function _refresh() {
            if (!refresh || closed || saving || loading) { return; }
            refresh = false;
            _this.load().catch(function () { /* load reports its error to the owning view. */ });
        }
        function _onStored(next) {
            if (closed || !Number.isSafeInteger(next) || next <= version || saving && next === version + 1) { return; }
            refresh = true;
            _refresh();
        }

        _this.save = async function (draft, options) {
            if (closed || saving || loading) { throw { name: 'InvalidStateError', message: 'Settings are closed or busy.' }; }
            if (!options || options.scope !== 'next-session' || options.expectedVersion !== version) {
                throw { name: 'ConflictError', message: 'Settings changed. Read the current version before saving.' };
            }
            var checked = _this.validate(draft);
            if (Object.keys(checked.errors).length) { throw { name: 'DataError', message: 'Check the settings values.', fields: checked.errors }; }
            if (!Number.isSafeInteger(version + 1)) { throw { name: 'DataError', message: 'Settings version limit reached.' }; }
            saving = true;
            try {
                if (config.storage) {
                    await config.storage.save(config.key, { value: checked.value, version: version + 1 }, { expectedVersion: version });
                }
                if (closed) { throw { name: 'AbortError', message: 'Settings were closed.' }; }
                values = checked.value;
                version++;
                storageError = null;
                if (config.applyDefaults) { config.applyDefaults(utils.extendz({}, values)); }
                _this.cancel();
                _changed('saved');
                return { version: version, applied: [], deferred: Object.keys(values),
                    warnings: config.storage ? [] : ['Preferences are stored in this instance only.'] };
            } catch (error) {
                if (error.name === 'ConflictError') { refresh = true; }
                if (config.storage) { _storageFailed(error); }
                throw error;
            } finally { saving = false; _refresh(); }
        };
        _this.load = function () {
            if (closed || saving) { return Promise.reject({ name: 'InvalidStateError', message: 'Settings are closed or being saved.' }); }
            if (!config.storage) { return Promise.resolve(_this.read()); }
            if (loading) { return loading; }
            var previous = version;
            loading = Promise.resolve().then(async function () {
                // The public load promise is the freshness barrier. Invalidation
                // received during a read must finish inside this same promise.
                for (var attempt = 0; attempt < 8; attempt++) {
                    refresh = false;
                    var saved = await config.storage.load(config.key);
                    if (closed || version !== previous) { throw { name: 'AbortError', message: 'Settings changed.' }; }
                    var checked = _this.validate(Object.assign({}, defaults, saved ? saved.value : {}));
                    if (saved && (!Number.isSafeInteger(saved.version) || saved.version < 0) || Object.keys(checked.errors).length) {
                        throw { name: 'DataError', message: 'Stored settings are invalid.' };
                    }
                    values = checked.value;
                    version = saved ? saved.version : 0;
                    previous = version;
                    storageError = null;
                    if (config.applyDefaults) { config.applyDefaults(utils.extendz({}, values)); }
                    _changed('loaded');
                    if (!refresh) { return _this.read(); }
                }
                throw { name: 'ConflictError', message: 'Defaults keep changing. Retry after the other window finishes saving.' };
            }).catch(function (error) {
                refresh = false;
                _storageFailed(error);
                throw error;
            }).finally(function () { loading = null; });
            return loading;
        };

        _this.devices = async function () {
            if (closed) { throw { name: 'InvalidStateError', message: 'Settings are closed.' }; }
            if (!_this.describe().devices) { throw { name: 'NotSupportedError', message: 'Device enumeration is unavailable.' }; }
            var devices = await navigator.mediaDevices.enumerateDevices();
            if (closed) { throw { name: 'AbortError', message: 'Settings were closed.' }; }
            var seen = {}, result = [];
            devices.forEach(function (device) {
                if (result.length >= 128 || ['videoinput', 'audioinput'].indexOf(device.kind) < 0 || !device.deviceId) { return; }
                var key = device.kind + ':' + device.deviceId;
                if (seen[key]) { return; }
                seen[key] = true;
                result.push({ kind: device.kind, deviceId: device.deviceId, label: device.label || '' });
            });
            return result;
        };
        _this.preview = async function (draft) {
            if (closed) { throw { name: 'InvalidStateError', message: 'Settings are closed.' }; }
            _this.cancel();
            var checked = _this.validate(draft), current = generation;
            if (Object.keys(checked.errors).length || !_this.describe().preview) {
                throw { name: 'NotSupportedError', message: 'Device preview is unavailable. Check browser permissions.' };
            }
            var value = checked.value, profile = JambuKit.RTC.Constraints[value.profile];
            var video = value.camera === false ? false : utils.extendz({}, profile.video || {});
            var audio = value.microphone === false ? false : utils.extendz({}, profile.audio || {});
            if (!video && !audio) { throw { name: 'NotSupportedError', message: 'Select a camera or microphone to preview.' }; }
            if (video && typeof value.camera === 'string' && value.camera) { video.deviceId = { exact: value.camera }; }
            if (audio && typeof value.microphone === 'string' && value.microphone) { audio.deviceId = { exact: value.microphone }; }
            var stream = await navigator.mediaDevices.getUserMedia({ video: video, audio: audio });
            function stop() { if (preview === stream) { _this.cancel(); } else { stream.getTracks().forEach(function (track) { track.stop(); }); } }
            if (closed || current !== generation) { stop(); throw { name: 'AbortError', message: 'Preview was cancelled.' }; }
            preview = stream;
            previewOutput = new MediaStream(stream.getTracks());
            try { await _this.previewBeauty(value.beauty); }
            catch (error) { stop(); throw error; }
            if (closed || current !== generation) { stop(); throw { name: 'AbortError', message: 'Preview was cancelled.' }; }
            return { stream: previewOutput, stop: stop };
        };
        _this.previewBeauty = async function (value) {
            if (!preview || !previewOutput || !defaults.beauty) { return; }
            var current = ++beautyGeneration, source = preview, output = previewOutput, camera = source.getVideoTracks()[0];
            var parameters = JambuKit.RTC.Beauty.parameters(value);
            if (!camera) { return; }
            if (value.enabled) {
                beauty ||= new JambuKit.RTC.Beauty(new utils.Logger('SettingsPreview', { level: 'warn' }));
                await beauty.enable(source, parameters);
                if (closed || current !== beautyGeneration || source !== preview) { return; }
                output.getVideoTracks().forEach(function (track) { output.removeTrack(track); });
                output.addTrack(beauty.output());
            } else {
                output.getVideoTracks().forEach(function (track) { output.removeTrack(track); });
                output.addTrack(camera);
                if (beauty) { beauty.disable(); }
            }
        };
        _this.cancel = function () {
            generation++; beautyGeneration++;
            if (beauty) { beauty.disable(); beauty = null; }
            if (preview) { preview.getTracks().forEach(function (track) { track.stop(); }); preview = null; }
            previewOutput = null;
        };
        _this.destroy = function () {
            if (closed) { return; }
            closed = true;
            if (unsubscribe) { unsubscribe(); }
            _this.cancel();
            _this.removeEventListener(Event.CHANGE);
        };
        if (config.storage && typeof config.storage.subscribe === 'function') {
            unsubscribe = config.storage.subscribe(config.key, _onStored);
        }
    }
    Settings.prototype = Object.create(EventDispatcher.prototype);
    Settings.prototype.constructor = Settings;
    utils.Settings = Settings;
})(JambuKit);
