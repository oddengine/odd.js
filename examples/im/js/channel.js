// Use an account client with durable storage. The room target here belongs
// to the account protocol. Keep the app-profile channel target separate.
export async function watchChannel(im, channelId, render, resume = false) {
    const target = { type: 'room', id: channelId };
    const topic = { topic: 'events', messaging: true };
    const event = JambuKit.events.IMEvent.MESSAGE;
    function onFact({ data }) {
        if (data.messaging && data.target?.type === target.type && data.target.id === channelId) {
            // Only a live gift.confirmed can animate. Reading saved facts must
            // never replay an effect, create a payment or change a permission.
            render(data, data.type === 'gift.confirmed' && data.live === true);
        }
    }

    // Install before SUBSCRIBE so the first saved events are visible. Use
    // resume only for the same visit, never for a fresh explicit join.
    im.addEventListener(event, onFact);
    try {
        const visit = await im.subscribe(target, { ...topic, resume });
        return {
            visit,
            async saved(after = null) {
                const records = await im.storage().channelEvents(visit.conversationId, visit.epoch, after, 64);
                return records.map(record => JambuKit.IM.Protocol.decode(record.packet).fields[1].value);
            },
            close() {
                im.removeEventListener(event, onFact);
                return im.unsubscribe(target, topic);
            },
        };
    } catch (error) {
        im.removeEventListener(event, onFact);
        throw error;
    }
}

// Prepare once per confirmed user action. Save the returned request with
// its channel ID before sending. Keep the catalog revision as { high, low }.
export function prepareGift(visit, item, receiverId) {
    return {
        clientMessageId: JambuKit.IM.Protocol.messageId(visit.partition, visit.partitions),
        gift: { giftId: item.id, count: 1, receiverId, catalogRevision: item.revision },
    };
}

export async function sendGift(im, channelId, { gift, clientMessageId }) {
    try {
        return await im.gift(channelId, gift, { clientMessageId });
    } catch (error) {
        if (error.code !== JambuKit.IM.Protocol.Status.UNKNOWN) {
            throw error;
        }
        // A committed debit can still have pending delivery. Keep the same
        // ID for reconciliation even when this inspection also fails.
        return im.inspectGift(channelId, clientMessageId);
    }
}

// Supply channelRequest: ({ path, method, body }) => account.request(path, method, body)
// during im.setup(). The host stores the intent before the first POST and
// retries an uncertain result with im.requestStage(channelId, savedIntent).
// A manager changes policy separately, after reviewing the current revision:
// const { policy } = await im.stage(channelId);
// await im.saveStage(channelId, { mode: 'apply', capacity: 9,
//     allowedActions: ['audio', 'video'], expectedRevision: policy.revision });
export async function requestSeat(im, channelId, saveIntent) {
    const intent = {
        requestId: crypto.randomUUID(),
        requestedAt: String(Date.now()),
        actions: ['audio', 'video'],
    };
    await saveIntent(channelId, intent);
    return im.requestStage(channelId, intent);
}

// In approval mode the applicant keeps the application ID. A manager in a
// separate session chooses a pending entry from im.stageRequests(channelId,
// { all: true }) and may grant fewer actions than requested.
export async function approveAudio(im, channelId, pending, saveDecision) {
    const decision = { decision: 'approve', expectedRevision: pending.revision, actions: ['audio'] };
    await saveDecision(channelId, pending.id, decision);
    return im.decideStage(channelId, pending.id, decision);
}

// Free mode returns a grant directly. After approval, fetch the actual grant
// before creating media. A pending application grants no publishing rights.
export async function approvedSeat(im, channelId, applicationId) {
    const application = await im.stageRequest(channelId, applicationId);
    if (application.state !== 'approved') {
        return null;
    }
    return im.stageGrant(channelId, application.grantId);
}

// Store requestId before calling. Use the grant's actual actions and deadlines.
// End the seat with im.endStage(channelId, grant.id) before leaving, then wait
// for the terminal "ended" fact. An "ending" response still occupies the seat.
export function createStageStream(account, channelId, grant, requestId, signal) {
    if (!grant || grant.channelId !== channelId || !['reserved', 'in-use'].includes(grant.state)) {
        throw new Error('An active grant for this channel is required.');
    }
    const audio = grant.actions.includes('audio');
    const video = grant.actions.includes('video');
    if (!audio && !video) {
        throw new Error('This grant does not allow microphone or camera publishing.');
    }
    return account.request('/channels/' + encodeURIComponent(channelId) + '/streams', 'POST', {
        requestId, stageGrantId: grant.id, purpose: video ? 'camera' : 'audio', audio, video,
    }, signal);
}
