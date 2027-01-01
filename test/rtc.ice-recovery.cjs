// Run against an isolated licensed Jambu node with loopback WHIP, WHEP and /health.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const path = require("node:path");
const udp = require("node:dgram");

const origin = new URL(process.env.RTC_TEST_ORIGIN || "http://127.0.0.1:18081");

if (origin.protocol !== "http:" || origin.hostname !== "127.0.0.1") {
    throw Error("A loopback fixture is required");
}

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROMIUM_PATH,
        headless: true,
        args: [ "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--allow-loopback-in-peer-connection", "--disable-features=WebRtcHideLocalIpsWithMdns", "--autoplay-policy=no-user-gesture-required" ]
    });
    const proxies = [];
    try {
        const page = await browser.newPage({
            permissions: [ "camera", "microphone" ]
        });
        page.on("pageerror", e => console.log("page-error", e.message));
        await page.exposeFunction("remap", async (sdp, key) => {
            const udpCandidate = /^(a=candidate:[^\r\n]+? udp \d+ )127\.0\.0\.1 (\d+)/im;
            const found = sdp.match(udpCandidate);
            if (!found) throw Error("missing UDP candidate");
            const port = Number(found[2]);
            const socket = udp.createSocket("udp4");
            await new Promise(res => socket.bind(0, "127.0.0.1", res));
            const proxy = {
                socket,
                key,
                drop: false
            };
            proxies.push(proxy);
            let client;
            socket.on("message", (buf, src) => {
                if (proxy.drop) return;
                if (src.port === port) {
                    if (client) socket.send(buf, client.port, client.address);
                } else {
                    client = src;
                    socket.send(buf, port, "127.0.0.1");
                }
            });
            return sdp.replace(new RegExp("127\\.0\\.0\\.1 " + port + " typ", "g"), "127.0.0.1 " + socket.address().port + " typ");
        });
        await page.exposeFunction("interruptPath", key => {
            proxies.filter(p => p.key === key).forEach(p => p.drop = true);
        });
        await page.goto(new URL("/health", origin).href);
        await page.addScriptTag({
            path: path.resolve(__dirname, "../src/jambukit.js")
        });
        await page.addScriptTag({
            path: path.resolve(__dirname, "../src/utils/utils.js")
        });
        await page.addScriptTag({
            path: path.resolve(__dirname, "../src/utils/utils.icerecovery.js")
        });
        const result = await page.evaluate(async () => {
            const wait = ms => new Promise(r => setTimeout(r, ms));
            const until = async (fn, ms, why) => {
                const deadline = Date.now() + ms;
                do {
                    const result = await fn();
                    if (result) return result;
                    await wait(80);
                } while (Date.now() < deadline);
                throw Error(why);
            };
            const token = "Bearer rtc-loopback-fixture";
            const auth = {
                Authorization: token
            };
            const records = [];
            const connect = async (mode, name) => {
                const pc = new RTCPeerConnection({
                    iceServers: [],
                    bundlePolicy: "max-bundle"
                });
                let track, resource, tag, first, restarts = 0;
                if (mode === "whip") {
                    track = await navigator.mediaDevices.getUserMedia({
                        audio: true,
                        video: true
                    });
                    name = track.id;
                    track.getTracks().forEach(t => pc.addTrack(t, track));
                } else {
                    for (const kind of [ "audio", "video" ]) pc.addTransceiver(kind, {
                        direction: "recvonly"
                    });
                }
                const body = await pc.createOffer();
                await pc.setLocalDescription(body);
                const prefix = (mode === "whip" ? "/whip/" : "/whep/") + name;
                const res = await fetch(prefix, {
                    method: "POST",
                    headers: {
                        ...auth,
                        "Content-Type": "application/sdp"
                    },
                    body: body.sdp
                });
                if (res.status !== 201) throw Error("POST " + mode + " " + res.status);
                resource = new URL(res.headers.get("Location"), res.url);
                tag = first = res.headers.get("ETag");
                await pc.setRemoteDescription({
                    type: "answer",
                    sdp: await remap(await res.text(), mode)
                });
                await until(() => pc.connectionState === "connected", 11000, mode + " initial ICE " + pc.connectionState);
                const patch = (body, etag) => fetch(resource, {
                    method: "PATCH",
                    headers: {
                        ...auth,
                        "Content-Type": "application/trickle-ice-sdpfrag",
                        "If-Match": etag
                    },
                    body
                });
                const recovery = new JambuKit.utils.IceRecovery(pc, {
                    available: () => true,
                    begin() {},
                    async patch(body) {
                        const res = await patch(body, "*");
                        if (res.status !== 200) throw Error("PATCH " + res.status);
                        const fragment = await res.text();
                        const retry = await patch(body, "*");
                        if (retry.status !== 200 || retry.headers.get("ETag") !== res.headers.get("ETag") || await retry.text() !== fragment) throw Error("lost response replay");
                        restarts++;
                        return {
                            status: 200,
                            type: res.headers.get("Content-Type"),
                            etag: res.headers.get("ETag"),
                            body: await remap(fragment, mode)
                        };
                    },
                    commit(nextTag) {
                        tag = nextTag;
                    },
                    flush() {},
                    observe(m) {
                        records.push([ mode, m.outcome, m.attempts, m.durationMs ]);
                    },
                    failed() {
                        records.push([ mode, "failed" ]);
                    }
                });
                pc.addEventListener("iceconnectionstatechange", recovery.changed);
                return {
                    pc,
                    name,
                    async cut() {
                        await interruptPath(mode);
                        await until(() => restarts > 0 && tag !== first && pc.iceConnectionState === "connected", 40000, mode + " recovery " + JSON.stringify(records));
                        const stale = await patch("a=end-of-candidates\r\n", first);
                        if (stale.status !== 412) throw Error("stale PATCH status " + stale.status);
                    },
                    async close() {
                        recovery.close();
                        pc.close();
                        if (track) track.getTracks().forEach(t => t.stop());
                        await fetch(resource, {
                            method: "DELETE",
                            headers: {
                                ...auth,
                                "If-Match": tag
                            }
                        });
                    }
                };
            };
            const name = "ice" + Date.now();
            let pub, sub;
            try {
                pub = await connect("whip", name);
                sub = await connect("whep", pub.name);
                const frames = async () => {
                    let n = 0;
                    (await sub.pc.getStats()).forEach(r => {
                        if (r.type === "inbound-rtp" && r.kind === "video") n += r.framesDecoded || 0;
                    });
                    return n;
                };
                const first = await until(frames, 10000, "no initial video");
                await sub.cut();
                const resumedSub = await frames();
                const after = await until(async () => {
                    const n = await frames();
                    return n > resumedSub + 8 && n;
                }, 10000, "WHEP frames stalled");
                await pub.cut();
                const resumedPub = await frames();
                const next = await until(async () => {
                    const n = await frames();
                    return n > resumedPub + 8 && n;
                }, 10000, "WHIP frames stalled");
                return {
                    frames: [ first, after, next ],
                    events: records
                };
            } finally {
                if (sub) await sub.close();
                if (pub) await pub.close();
            }
        });
        console.log(JSON.stringify(result));
    } finally {
        proxies.forEach(p => p.socket.close());
        await browser.close();
    }
})().catch(e => {
    console.error(e.message);
    process.exitCode = 1;
});
