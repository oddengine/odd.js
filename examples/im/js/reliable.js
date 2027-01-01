// Optional Core example for an authenticated account client with storageFactory.
// Use a separate client from the IM page's Conversation plugin. It already
// manages its subscriptions and does not share ownership with this module.

// Configure a raw JambuKit.im.create() with the same credentials and storageFactory
// shown in main.js. Register IMEvent.MESSAGE before subscribing. On teardown,
// close the conversation, then destroy the client if your host owns it.
// Pass { type: 'user', id } or { type: 'group', id }. Keep the resolved
// conversation ID for messages, reads and history, even for a single peer.
export async function openConversation(im, contact) {
    const { conversationId } = await im.resolve(contact);
    const target = { type: 'conversation', id: conversationId };
    const action = JambuKit.IM.Protocol.Action;
    await im.subscribe(target, {
        messaging: true,
        actions: action.MESSAGE_SUBSCRIBE | action.MESSAGE_COMMIT |
            action.MESSAGE_READ | action.MESSAGE_PUBLISH,
    });

    return {
        conversationId,
        send(text) {
            // The SDK persists the original packet before sending. A timeout
            // leaves an unknown result. Recover it instead of sending twice.
            return im.send(target, text, { messaging: true });
        },
        read(message) {
            // Call from the visible conversation after displaying a received
            // message. This private READ does not opt the user into public reads.
            if (!message.messaging || !message.meta || message.meta.conversationId !== conversationId) {
                throw new TypeError('Select a saved message from this conversation.');
            }
            return im.read(conversationId, message.meta.messageId, message.meta.messageSequence);
        },
        close() {
            return im.unsubscribe(target, { messaging: true });
        },
    };
}

// Start with a null cursor. Pass page.nextCursor only if page.hasMore.
// Saving cloud history does not acknowledge delivery or mark messages read.
export async function earlierMessages(im, conversationId, cursor = null) {
    if (!im.historyCapabilities().history) {
        throw new Error('Cloud history is unavailable for this session.');
    }
    return im.history(conversationId, cursor, 32);
}

// Wire these actions to separate user controls. Read the current policy before
// showing the switch. Only submit saved IDs the user actually saw in this visit.
export function publicReading(im, conversationId) {
    const capabilities = im.historyCapabilities();
    if (!capabilities.history || !capabilities.publicRead) {
        throw new Error('Public read receipts are unavailable.');
    }
    return {
        policy: () => im.receipts(conversationId, 'policy'),
        enable: () => im.receipt(conversationId, 'enable'),
        disable: () => im.receipt(conversationId, 'disable'),
        share: messageIds => im.receipt(conversationId, 'read', { messageIds }),
        // Keep the SDK's exact sequence representation. "unknown" does not
        // establish unread status. Restart pagination if the snapshot changes.
        summary: sequence => im.receipts(conversationId, 'summary', { sequences: [sequence] }),
        readers: (sequence, cursor) => im.receipts(conversationId, 'detail', {
            sequences: [sequence], category: 'read', cursor, limit: 32,
        }),
    };
}
