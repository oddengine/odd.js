(function () {
    var Event = JambuKit.events.Event,
        IMEvent = JambuKit.events.IMEvent,
        Protocol = JambuKit.IM.Protocol,
        base = document.querySelector('meta[name="odd-api"]').content.replace(/\/$/, ''),
        account = new AccountClient(base),
        status = document.getElementById('status'),
        ui = null,
        session = null,
        selected = '',
        joining = '',
        generation = 0,
        controller = new AbortController(),
        renewal = null,
        retry = null,
        expiresAt = 0,
        busy = false,
        challenge = null,
        creation = null,
        channelCursor = '',
        memberCursor = '',
        restrictionCursor = '',
        moderation = null;

    document.getElementById('login').addEventListener('submit', function (event) {
        event.preventDefault();
        var form = event.currentTarget;

        run(async function () {
            await request('/session', 'POST', {
                email: form.elements.namedItem('email').value,
                password: form.elements.namedItem('password').value,
            });
            form.elements.namedItem('password').value = '';
            await connect();
        });
    });

    document.getElementById('challenge').addEventListener('submit', function (event) {
        event.preventDefault();
        var form = event.currentTarget;

        run(async function () {
            challenge = null;
            var purpose = form.elements.namedItem('purpose').value,
                result = await request('/identity/challenges', 'POST', { email: form.elements.namedItem('email').value, purpose: purpose });
            challenge = {
                id: result.challengeId,
                purpose: purpose,
                expiresAt: Number(result.expiresAt),
            };
            status.textContent = 'Verification email sent.';
        });
    });

    document.getElementById('verify').addEventListener('submit', function (event) {
        event.preventDefault();
        var form = event.currentTarget;

        run(async function () {
            if (!challenge || challenge.expiresAt <= Date.now()) {
                throw new Error('Request a new verification code first.');
            }
            var current = challenge,
                body = {
                    challengeId: current.id,
                    code: form.elements.namedItem('code').value,
                    password: form.elements.namedItem('password').value,
                };
            challenge = null;
            if (current.purpose === 'register') {
                body.name = form.elements.namedItem('name').value;
            }
            await request(current.purpose === 'register' ? '/users' : '/password/reset', 'POST', body);
            form.reset();
            status.textContent = 'Completed. Sign in with your password.';
        });
    });

    document.getElementById('logout').addEventListener('click', function () {
        run(async function () {
            disconnect();
            await request('/session', 'DELETE');
            signedOut();
        });
    });

    document.getElementById('reconnect').addEventListener('click', function () { run(connect); });
    document.getElementById('channel-create').addEventListener('submit', function (event) {
        event.preventDefault();
        var form = event.currentTarget;

        run(async function () {
            var fingerprint = form.elements.namedItem('name').value + '\n' + form.elements.namedItem('visibility').value + '\n' + form.elements.namedItem('kind').value;
            if (!creation || creation.fingerprint !== fingerprint) {
                creation = { fingerprint: fingerprint, id: crypto.randomUUID() };
            }
            var channel = await request('/channels', 'POST', {
                name: form.elements.namedItem('name').value,
                visibility: form.elements.namedItem('visibility').value,
                kind: form.elements.namedItem('kind').value,
                creationId: creation.id,
            });
            // Keep the key until the form changes: a lost response must not create another channel.
            await enter(channel.id);
            await channels(false);
        });
    });

    document.getElementById('channel-join').addEventListener('submit', function (event) {
        event.preventDefault();
        var id = event.currentTarget.elements.namedItem('channel').value.trim();
        run(function () { return enter(id); });
    });
    document.getElementById('leave').addEventListener('click', function () {
        run(async function () {
            var id = selected;
            if (!id) {
                return;
            }
            await request('/channels/' + encodeURIComponent(id) + '/members/me', 'DELETE');
            selected = '';
            if (ui) {
                try {
                    await ui.unsubscribe({ type: 'room', id: id });
                } catch (err) {
                    disconnect();
                    throw err;
                }
                removeChannel(id);
            }
            document.getElementById('channel-id').value = '';
        });
    });

    document.getElementById('close-channel').addEventListener('click', function () {
        run(async function () {
            if (!selected) {
                return;
            }
            var id = selected;
            await request('/channels/' + encodeURIComponent(id), 'DELETE');
            selected = '';
            if (ui) {
                try {
                    await ui.unsubscribe({ type: 'room', id: id });
                } catch (err) {
                    disconnect();
                    throw err;
                }
                removeChannel(id);
            }
            await channels(false);
        });
    });

    document.getElementById('refresh-channels').addEventListener('click', function () { run(function () { return channels(false); }); });
    document.getElementById('more-channels').addEventListener('click', function () { run(function () { return channels(true); }); });
    document.getElementById('refresh-members').addEventListener('click', function () { run(function () { return members(false); }); });
    document.getElementById('more-members').addEventListener('click', function () { run(function () { return members(true); }); });
    document.getElementById('member').addEventListener('submit', function (event) {
        event.preventDefault();
        var form = event.currentTarget;

        run(async function () {
            if (!selected) {
                throw new Error('Select a channel first.');
            }
            await request('/channels/' + encodeURIComponent(selected) + '/members/' + encodeURIComponent(form.elements.namedItem('userId').value), 'PUT', {
                role: form.elements.namedItem('role').value,
                state: form.elements.namedItem('state').value,
                muted: false,
            });
            await members(false);
        });
    });

    document.getElementById('restriction').addEventListener('submit', function (event) {
        event.preventDefault();
        var form = event.currentTarget;
        run(async function () {
            if (!selected) {
                throw new Error('Select a channel first.');
            }
            var action = form.elements.namedItem('action').value,
                minutes = Number(form.elements.namedItem('minutes').value),
                change = {
                    userId: form.elements.namedItem('userId').value,
                    mode: form.elements.namedItem('mode').value,
                    denyEnter: action === 'ban',
                    denyMask: action === 'mute' ? '4' : '0',
                    ceilingMask: action === 'viewer' ? '36879' : '65535',
                    expectedRevision: '0',
                    reason: form.elements.namedItem('reason').value,
                },
                fingerprint = JSON.stringify([selected, change, minutes]);
            if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 43200) {
                throw new Error('Choose a duration between 1 minute and 30 days.');
            }
            if (!moderation || moderation.fingerprint !== fingerprint) {
                var now = Date.now();
                change.requestedAt = String(now);
                if (change.mode === 'temporary') {
                    change.expiresAt = String(now + minutes * 60000);
                }
                moderation = { fingerprint: fingerprint, id: crypto.randomUUID(), change: change };
            }
            // Retain the ID and exact deadline after a lost reply. A confirmed
            // application starts a new operation on the next explicit submit.
            await request('/channels/' + encodeURIComponent(selected) + '/restrictions/' + moderation.id, 'PUT', moderation.change);
            moderation = null;
            await restrictions(false);
        });
    });
    document.getElementById('refresh-restrictions').addEventListener('click', function () { run(function () { return restrictions(false); }); });
    document.getElementById('more-restrictions').addEventListener('click', function () { run(function () { return restrictions(true); }); });

    document.getElementById('transfer').addEventListener('submit', function (event) {
        event.preventDefault();
        var id = event.currentTarget.elements.namedItem('userId').value;
        run(async function () {
            if (!selected) {
                throw new Error('Select a channel first.');
            }
            await request('/channels/' + encodeURIComponent(selected) + '/owner', 'PUT', { userId: id });
            await members(false);
        });
    });

    async function request(path, method, body) {
        var current = generation,
            operation = new AbortController(),
            parent = controller.signal,
            cancel = function () { operation.abort(); },
            timeout = setTimeout(cancel, 30000);
        parent.addEventListener('abort', cancel, { once: true });
        if (parent.aborted) {
            cancel();
        }
        try {
            var result = await account.request(path, method, body, operation.signal);
            if (current !== generation) {
                throw new DOMException('Cancelled', 'AbortError');
            }
            return result;
        } finally {
            clearTimeout(timeout);
            parent.removeEventListener('abort', cancel);
        }
    }

    async function run(action) {
        if (busy) {
            return;
        }
        busy = true;
        document.querySelectorAll('#account button').forEach(function (button) { button.disabled = true; });
        status.textContent = '';
        try {
            await action();
        } catch (err) {
            if (err.status === 401) {
                signedOut();
            }
            if (err.name !== 'AbortError') {
                status.textContent = err.message;
            }
        } finally {
            busy = false;
            document.querySelectorAll('#account button').forEach(function (button) { button.disabled = false; });
        }
    }

    function disconnect() {
        generation++;
        controller.abort();
        controller = new AbortController();
        clearTimeout(renewal);
        clearTimeout(retry);
        renewal = retry = null;
        expiresAt = 0;
        joining = '';

        var previous = ui;
        ui = null;
        if (previous) {
            previous.destroy();
        }
    }

    function signedOut() {
        disconnect();
        session = null;
        selected = '';
        creation = null;
        document.getElementById('signed-in').hidden = true;
        document.getElementById('signed-out').hidden = false;
        document.getElementById('identity').textContent = '';
    }

    async function connect() {
        disconnect();
        var current = generation;
        session = await request('/session');
        document.getElementById('signed-in').hidden = false;
        document.getElementById('signed-out').hidden = true;
        document.getElementById('identity').textContent = session.user.name + ' · ' + session.user.id;

        var client = JambuKit.im.ui.create({ level: 'warn', mode: 'console' });
        ui = client;
        client.addEventListener(Event.CLOSE, function () {
            if (current !== generation || ui !== client) {
                return;
            }
            clearTimeout(renewal);
            retry = setTimeout(function () {
                if (current !== generation || ui !== client) {
                    return;
                }
                reconnect();
            }, 2000);
        });
        client.addEventListener(IMEvent.NOTIFY, function (event) {
            if (current !== generation || ui !== client) {
                return;
            }
            if (event.data.event === Protocol.Event.IM_SUBSCRIBE_STOP && event.data.payload.target.id === joining) {
                selected = '';
                disconnect();
                status.textContent = 'Channel permission changed during subscription. Reconnect to continue.';
                return;
            }
            if (event.data.event === Protocol.Event.IM_SUBSCRIBE_STOP && event.data.payload.target.id === selected) {
                removeChannel(selected);
                selected = '';
                status.textContent = 'Channel permission expired or was revoked. Enter the channel again to refresh it.';
            }
        });
        expiresAt = session.im.admissionVersion === 2 ? Number(session.session.expiresAt) :
            Math.min(Number(session.session.expiresAt), Date.now() + session.im.leaseMilliseconds);
        try {
            await client.setup(document.getElementById('im'), {
                skin: 'classic',
                url: session.im.url,
                credentials: async function (context) {
                    var intent = {
                        audience: session.im.audience,
                        connectionId: context.connectionId,
                        generation: context.generation,
                    };
                    if (selected) {
                        intent.channelId = selected;
                    }
                    try {
                        return await request('/session/im-ticket', 'POST', intent);
                    } catch (err) {
                        if (!intent.channelId || (err.status !== 403 && err.status !== 404)) {
                            throw err;
                        }
                        // A stale placement hint must not prevent user IM access.
                        delete intent.channelId;
                        return request('/session/im-ticket', 'POST', intent);
                    }
                },
                // Use a stable device ID per writer. A failed IndexedDB transaction
                // must leave the message unacknowledged so it can be recovered.
                storageFactory: function (identity) {
                    return new JambuKit.IM.IndexedDB(identity.appId, identity.userId, identity.deviceId);
                },
                calls: {
                    // The IM connection must also negotiate CALL support. An accepted
                    // invitation alone doesn't tell us whether media has started.
                    // In a host using Core directly, the equivalent user action is
                    // const call = await im.calls().invite({ type: 'user', id: peerId }, { mode: 'audio' });
                    // The caller ends with im.calls().end(call.callId), a callee uses leave().
                    enabled: session.im.calls === true,
                    members: async function (target) {
                        var page = await request('/channels/' + encodeURIComponent(target.id) + '/members?limit=100');
                        return page.items.filter(function (member) { return member.state === 'active'; }).map(function (member) {
                            return { id: member.userId, name: member.name || member.userId };
                        });
                    },
                    rtc: {
                        profile: '360P_2',
                        credentials: function (context) {
                            // CALL already reserved this stream for the selected device.
                            // Reuse its ID for both publishing and playback.
                            return request('/streams/' + encodeURIComponent(context.streamId) + '/credentials', 'POST', {
                                protocol: context.protocol, direction: context.direction,
                                connectionId: context.connectionId, generation: context.generation,
                            });
                        },
                    },
                },
                retry: { count: 0 },
                user: session.user,
                plugins: [
                    { kind: 'Contacts' },
                    { kind: 'Conversations' },
                    { kind: 'Conversation' },
                    { kind: 'Dashboard' },
                ],
            });
            if (current !== generation || ui !== client) {
                return;
            }
            if (selected) {
                try {
                    joining = selected;
                    var channel = await request('/channels/' + encodeURIComponent(joining));
                    if (current !== generation || client !== ui) { return; }
                    if (!channel.member || channel.member.state !== 'active' || channel.state !== 'active') {
                        selected = '';
                    } else {
                        await showChannel(channel);
                    }
                } catch (err) {
                    if (err.status !== 403 && err.status !== 404 && err.code !== Protocol.Status.FORBIDDEN &&
                        err.code !== Protocol.Status.NOT_FOUND && err.code !== Protocol.Status.NOT_READY &&
                        err.code !== Protocol.Status.EXHAUSTED && err.code !== Protocol.Status.UNAVAILABLE) {
                        throw err;
                    }
                    selected = '';
                    status.textContent = 'The previous channel is no longer available.';
                } finally {
                    if (current === generation) {
                        joining = '';
                    }
                }
            }
            await channels(false);
            if (current !== generation || ui !== client) {
                return;
            }
            joining = '';
            scheduleRenewal();
        } catch (err) {
            if (current === generation) {
                disconnect();
            }
            throw err;
        }
    }

    async function enter(id) {
        if (!ui || !ui.connected()) {
            throw new Error('Connect IM first.');
        }
        var current = generation,
            client = ui,
            previous = selected,
            subscribed = false;
        joining = id;

        try {
            var channel = await request('/channels/' + encodeURIComponent(id) + '/members/me', 'PUT', {});
            if (current !== generation || client !== ui) {
                return;
            }
            if (previous && previous !== id) {
                removeChannel(previous);
            }
            selected = id;
            subscribed = true; // The UI now owns the selected subscription attempt.
            await showChannel(channel);
            if (current !== generation || client !== ui) { return; }
            if (channel.permissions.indexOf('room.members.read') !== -1) {
                await members(false);
            } else {
                memberCursor = '';
                document.getElementById('members').textContent = '';
                document.getElementById('more-members').hidden = true;
            }
            restrictionCursor = '';
            document.getElementById('restrictions').textContent = '';
            document.getElementById('more-restrictions').hidden = true;
        } catch (err) {
            if (current === generation && (!client.connected() || subscribed)) {
                disconnect();
            } else if (current === generation) {
                err.message += ' The current connection and other channels remain available.';
            }
            throw err;
        } finally {
            if (current === generation) {
                joining = '';
            }
        }
    }

    function showChannel(channel) {
        document.getElementById('channel-id').value = channel.id;
        var contact = {
            id: channel.id,
            type: 'channel',
            name: channel.name,
        };
        ui.plugins['Contacts'].add(contact.id, contact.type, contact.name);
        ui.plugins['Conversations'].add(contact.id, contact.type, contact.name);
        // Conversation owns the subscription until switching or closing. A second
        // subscription for the same target and topic would share its lifetime.
        var opened = ui.plugins['Conversation'].open(contact.id, contact);
        ui.active('messages');
        return opened;
    }

    function removeChannel(id) {
        if (!ui) {
            return;
        }
        ui.plugins['Contacts'].remove(id);
        ui.plugins['Conversations'].remove(id);
        ui.plugins['Conversation'].active('');
    }

    function scheduleRenewal() {
        clearTimeout(renewal);
        if (!ui || !session) {
            return;
        }
        if (session.im.admissionVersion === 2) {
            renewal = setTimeout(function () {
                if (Date.now() < expiresAt) {
                    scheduleRenewal();
                    return;
                }
                disconnect();
                status.textContent = 'Your account session expired. Sign in again to continue.';
            }, Math.max(1, Math.min(2147483647, expiresAt - Date.now())));
            return;
        }
        renewal = setTimeout(function () {
            if (!ui || !session) {
                return;
            }
            if (busy) {
                if (expiresAt <= Date.now() + 5000) {
                    disconnect();
                    status.textContent = 'IM lease expired. Reconnect to continue.';
                    return;
                }
                renewal = setTimeout(scheduleRenewal, 1000);
                return;
            }
            run(renew);
        }, Math.max(0, expiresAt - Date.now() - session.im.renewBeforeMilliseconds));
    }

    async function renew() {
        var current = generation,
            client = ui;
        if (!client || !client.connected()) {
            return;
        }
        try {
            var token = await request('/session/reauth-token', 'POST', { audience: session.im.audience }),
                result = await client.reauth(token.token);
            if (current !== generation || ui !== client) {
                return;
            }
            expiresAt = result.expiresAt.high * 4294967296 + result.expiresAt.low;
            if (selected) {
                joining = selected;
                var channel = await request('/channels/' + encodeURIComponent(joining));
                if (!channel.member || channel.member.state !== 'active' || channel.state !== 'active') {
                    var id = selected;
                    selected = '';
                    await client.unsubscribe({ type: 'room', id: id });
                    if (current !== generation || client !== ui) {
                        return;
                    }
                    removeChannel(id);
                } else {
                    await client.refresh({ type: 'room', id: channel.id },
                        Protocol.Action.MESSAGE_SUBSCRIBE | Protocol.Action.MESSAGE_PUBLISH, false, true);
                }
            }
            if (current !== generation || ui !== client) {
                return;
            }
            joining = '';
            scheduleRenewal();
        } catch (err) {
            if (current === generation) {
                disconnect();
            }
            throw err;
        }
    }

    async function channels(more) {
        if (!more) {
            channelCursor = '';
            document.getElementById('channels').textContent = '';
        }
        var result = await request('/channels?limit=50&cursor=' + encodeURIComponent(channelCursor));
        result.items.forEach(function (channel) {
            var item = document.createElement('li'),
                button = document.createElement('button');
            button.type = 'button';
            button.textContent = channel.name + ' · ' + channel.visibility;
            button.addEventListener('click', function () { run(function () { return enter(channel.id); }); });
            item.appendChild(button);
            document.getElementById('channels').appendChild(item);
        });
        channelCursor = result.cursor;
        document.getElementById('more-channels').hidden = !channelCursor;
    }

    async function restrictions(more) {
        if (!selected) {
            return;
        }
        if (!more) {
            restrictionCursor = '';
            document.getElementById('restrictions').textContent = '';
        }
        var id = selected,
            result = await request('/channels/' + encodeURIComponent(id) + '/restrictions?limit=50&cursor=' + encodeURIComponent(restrictionCursor));
        if (id !== selected || !ui) {
            return;
        }
        result.items.forEach(function (restriction) {
            var item = document.createElement('li');
            item.textContent = restriction.userId + ' · ' + restriction.state + ' · ' +
                (restriction.expiresAt ? new Date(Number(restriction.expiresAt)).toLocaleString() : 'Permanent');
            if (restriction.state === 'active') {
                var cancel = document.createElement('button');
                cancel.type = 'button';
                cancel.textContent = 'Cancel';
                cancel.addEventListener('click', function () {
                    run(async function () {
                        if (id !== selected) {
                            return;
                        }
                        await request('/channels/' + encodeURIComponent(id) + '/restrictions/' + encodeURIComponent(restriction.id) +
                            '?revision=' + encodeURIComponent(restriction.revision), 'DELETE');
                        await restrictions(false);
                    });
                });
                item.appendChild(cancel);
            }
            document.getElementById('restrictions').appendChild(item);
        });
        restrictionCursor = result.cursor;
        document.getElementById('more-restrictions').hidden = !restrictionCursor;
    }

    async function members(more) {
        if (!selected) {
            return;
        }
        if (!more) {
            memberCursor = '';
            document.getElementById('members').textContent = '';
        }
        var id = selected,
            result = await request('/channels/' + encodeURIComponent(id) + '/members?limit=50&cursor=' + encodeURIComponent(memberCursor));
        if (id !== selected || !ui) {
            return;
        }
        result.items.forEach(function (member) {
            var item = document.createElement('li');
            item.textContent = member.name + ' · ' + member.userId + ' · ' + member.role + ' · ' + member.state + (member.muted ? ' · muted' : '');
            document.getElementById('members').appendChild(item);
            if (member.state === 'active' && member.userId !== session.user.id) {
                ui.plugins['Contacts'].add(member.userId, 'user', member.name);
            }
        });
        memberCursor = result.cursor;
        document.getElementById('more-members').hidden = !memberCursor;
    }

    function reconnect() {
        clearTimeout(retry);
        if (busy) {
            retry = setTimeout(reconnect, 1000);
            return;
        }
        run(connect);
    }

    window.addEventListener('pagehide', disconnect);
    window.addEventListener('pageshow', function (event) {
        if (event.persisted) {
            reconnect();
        }
    });
    document.addEventListener('visibilitychange', function () {
        if (!document.hidden && ui && expiresAt <= Date.now()) {
            disconnect();
            reconnect();
        }
    });
    run(connect);
})();

