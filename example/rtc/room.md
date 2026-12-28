# Two participants in one room

Serve the SDK sources and examples from the same HTTPS origin as the account API. Set the odd-api meta value in the account and RTC pages to the same relative account route. The server needs account sessions, room membership, broadcast IM, media signing, and working WHIP and WHEP endpoints. Keep issuer keys on the server. The RTC page uses a local console logger.

## Run a session

1. In two browser profiles, sign in as different people through the [account example](../im/). Give both accounts access to one room and permission to publish messages and media. Obtain consent before recording anyone.
2. Open [the room](index.html) in each profile. Enter the same channel UUID and choose Join. Send a short message in each direction. The example displays the last 100 received text messages and clears them on disconnect. It uses broadcast delivery without durable history.
3. Publish a camera or shared screen in the first window. Copy the published stream UUID to Stream ID in the second window and choose Play. For two-way video, publish in the second window and play its ID in the first. Only the named stream is played. Chat never selects a stream.
4. With a single local publication, choose Record locally and then Stop Record. Pick the completed download under Local replay. Recording uses the browser media recorder and the same-origin recording worker. Playback uses a temporary local URL. Format support depends on the browser. A failed or cancelled download may be incomplete.
5. Disconnect before changing rooms. This closes local sessions and clears the view. It leaves the account's membership intact. If the connection ends, rejoin and obtain fresh playback credentials.

For version-specific setup and troubleshooting, see the [odd-media developer skill](../../skills/odd-media/SKILL.md).

## Test an assistant interruption locally

Open the [synthetic audio example](voice/index.html) over HTTPS. Grant consent, send a tone and interrupt it while waiting or playing. A delayed reply should time out. Withdrawing consent or handing off stops the assistant's output track. Start again to obtain a fresh track. This standalone exercise uses no live room credentials, personal audio or external model. Confirm actual human participation separately in the two-profile exercise above.

## Connect an isolated audio assistant

[connectSupport](voice/support.js) is a reference integration for a trusted customer host. It uses a separate, restricted support room on the account resource API. Leave the ordinary human room and its membership alone. Do not use this adapter with a general product application token.

- Provision separate caller and assistant identities in the support room. Permit only audio publishing and playback there. Give the assistant no other room membership. Supply two authenticated account clients with `userId` and an abortable `request(path, method, body, signal)` function using your account API. Keep their sessions outside the model and visitor page.
- Run this reference in a trusted WebRTC-capable host. Supply an already authorized audio track, an active AudioContext, approved HTTPS media origins, the current call's AbortSignal and consent from that caller. Abort on withdrawal, source change, sign-out or disconnection. For a distributed deployment keep [broker.js](voice/broker.js) at the customer backend and propagate cancellation in both directions.
- The broker creates two dedicated audio resources. The caller publishes a clone of its selected input. The assistant plays only that input and publishes a separate reply track. The caller subscribes to the reply. The worker receives finite stream grants. No IM session or customer private key is needed by the adapter.
- `respond(buffer, signal)` accepts a mono AudioBuffer at the current context sample rate. Return a mono reply of at most five seconds at that rate. Start with an in-memory echo. Stop processing on abort, never persist samples and keep any model credential in the approved backend. Regional processing and any external model require separate approval.
- `receive(track, signal)` starts playback for the caller and stops it on abort. Attach the reply to an audio element with `srcObject = new MediaStream([track])`, await `play()` and handle playback denial. In Chrome, observing packet counts or attaching an analyser alone can leave remote audio silent. `notify(event, latency)` receives lifecycle events and local processing duration. `admitHuman()` must resolve only after a human actually connects. Keep the room's own exit and human contact actions available even if setup fails.

An illustrative call in the trusted host follows.

```js
const bridge = await connectSupport({
    room, caller, assistant, allowedOrigins, context, track, consent, signal,
    respond: async (buffer, cancel) => {
        cancel.throwIfAborted();
        return buffer;
    },
    receive, notify, admitHuman,
});
```

Use `bridge.interrupt()` to discard queued output or `await bridge.handoff()` to detach and connect a human. Use `await bridge.close()` on withdrawal. Retry a pending revocation with the same broker. If setup itself fails with unconfirmed cleanup, the error exposes a retryClose function. A successful DELETE acknowledges resource revocation, not full physical drain. Confirm terminal node state separately. The sample limits one consent to 60 seconds and ten turns and times out each reply after three seconds. It requires non-trickle ICE connectivity and has no built-in model or agent queue. Report timing and billing from actual sessions only.

## Deployment notes

The credential request includes channelId. Use the account authority and a V2 node with reliable room events and a durable outbox. Standalone V1 cannot reserve a room publication. Keep the room constraint on every credential request. The server still authorizes each resource using the authenticated account and stored room. A mismatched room must fail even for a member of both rooms. Check the selected room, stream ID, media permissions, origin and signing configuration if access fails. Never paste tokens, session cookies, or raw logs into support requests.

A browser recording captures a local publisher. For platform-managed recording, an authorized operator selects a live or RTC source already associated with the product channel. The platform tracks the source instance, recording task and archive separately. Use the [VOD integration](../vod.md) for an authorized ready asset. Local completion alone cannot establish remote asset availability.
