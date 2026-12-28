# Two participants in one room

Serve the SDK sources and examples from the same HTTPS origin as the account API. Set the odd-api meta value in the account and RTC pages to the same relative account route. The server needs account sessions, room membership, broadcast IM, media signing, and working WHIP and WHEP endpoints. Keep issuer keys on the server. The RTC page uses a local console logger.

## Run a session

1. In two browser profiles, sign in as different people through the [account example](../im/). Give both accounts access to one room and permission to publish messages and media. Obtain consent before recording anyone.
2. Open [the room](index.html) in each profile. Enter the same channel UUID and choose Join. Send a short message in each direction. The example displays the last 100 received text messages and clears them on disconnect. It uses broadcast delivery without durable history.
3. Publish a camera or shared screen in the first window. Copy the published stream UUID to Stream ID in the second window and choose Play. For two-way video, publish in the second window and play its ID in the first. Only the named stream is played. Chat never selects a stream.
4. With a single local publication, choose Record locally and then Stop Record. Pick the completed download under Local replay. Recording uses the browser media recorder and the same-origin recording worker. Playback uses a temporary local URL. Format support depends on the browser. A failed or cancelled download may be incomplete.
5. Disconnect before changing rooms. This closes local sessions and clears the view. It leaves the account's membership intact. If the connection ends, rejoin and obtain fresh playback credentials.

## Deployment notes

The credential request includes channelId. Deploy the compatible account authority before this example. The server still authorizes each resource using the authenticated account and stored room. A mismatched room must fail even for a member of both rooms. Check the selected room, stream ID, media permissions, origin and signing configuration if access fails. Never paste tokens, session cookies, or raw logs into support requests.

A browser recording captures a local publisher. For platform-managed recording, an authorized operator selects a live or RTC source already associated with the product channel. The platform tracks the source instance, recording task and archive separately. Use the [VOD integration](../vod.md) for an authorized ready asset. Local completion alone cannot establish remote asset availability.
