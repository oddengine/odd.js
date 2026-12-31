# odd.js

odd.js provides independent Player, RTC, IM and Famicom SDKs for the browser. Each instance manages its own lifecycle and can run with or without a UI.

odd.js 是面向媒体播放、实时通信、即时消息与云游戏的模块化 Web SDK 系列。它以共享浏览器基础库为底座，提供独立的 Player、RTC、IM、Famicom SDK，并将协议及运行时逻辑与可选 UI 插件分离，支持多个实例独立运行。服务端可参考 [odd.d](https://github.com/oddengine/odd.d)。

[Website](https://oddengine.com) · [Examples](examples/) · [SDK 文档](https://github.com/oddengine/odd.skills/blob/main/knowledge/references/odd.js/catalog.md)

## Examples / 示例

从仓库根目录提供 HTTPS 静态服务，保留 `src/`、`css/` 和 `examples/` 的相对位置。示例页直接加载源码。IM、RTC 和 Player 共用 [AccountClient](examples/common/account.js)，将三个页面的 `odd-api` 设置为相同的同源账号接口前缀，默认值为 `/api/account`。签名密钥留在服务端。

| 页面 | 如何使用 |
|---|---|
| [IM 账号与频道](examples/im/index.html) | 登录两个有权限的账号，创建或加入同一频道。查看[登录、频道订阅和通话配置](examples/im/js/main.js)。 |
| [RTC 互动房间](examples/rtc/index.html) | 在两个浏览器配置中分别登录，填入相同的频道 UUID，点击 Join。一方 Publish，另一方把发布端显示的流 UUID 填入 Stream ID，再点击 Play。 |
| [语音助手](examples/rtc/voice/index.html) | 用合成音试验中断、超时、撤回同意和转人工，无需麦克风或外部模型。真实客服接入见[受信宿主示例](examples/rtc/voice/support.js)。 |
| [Player](examples/player/index.html) | 用 `?stream=<流 UUID>` 播放 HTTP-FLV，追加 `&format=cmaf` 或 `&format=hls` 切换格式。追加 `&room=<频道 UUID>` 可同时连接聊天。 |
| [Famicom 云游戏](examples/famicom/index.html) | 设置游戏服务地址和应用令牌。用 Create & Play 启动，或输入现有实例标识后 Join。 |

### IM 与频道

[可靠消息](examples/im/js/reliable.js)和[频道事件](examples/im/js/channel.js)是按需导入的 ES 模块。传入登录完成的 Core IM 实例，按[账号示例](examples/im/js/main.js)配置 `credentials` 和 `storageFactory`。每个订阅只由一处管理。使用内置 Conversation 插件时，它会随会话切换处理订阅。

```js
// 在 examples/im/ 下的宿主模块中使用，im 和 peerId 由宿主提供。
import { openConversation } from './js/reliable.js';

const chat = await openConversation(im, { type: 'user', id: peerId });
try {
    await chat.send('Hello');
} finally {
    await chat.close();
}
```

- 可靠收发需要稳定的设备身份和可写的 IndexedDB。消息落盘后才能确认。发送结果未知时保留原请求 ID，按原操作恢复。
- 本地翻页、云端历史、私人已读和公开阅读是独立操作。公开阅读须经本人同意，只提交实际显示的消息。详见[存储与阅读契约](https://github.com/oddengine/odd.skills/blob/main/knowledge/references/odd.js/im-api.md)。
- 礼物、席位和发布状态走可靠事件。礼物结果未知时查原交易，历史展示不触发扣款或动画。通话还要同时满足账号服务和 IM 握手公布的能力，媒体使用本次通话已分配的流。

### RTC 与语音

账号服务须支持频道成员、媒体授权和房间发布预留，媒体节点须提供 WHIP、WHEP 及对应频道事件。每次授权都带上频道 ID。聊天只显示本次连接最近的 100 条广播。断开会关闭本地会话并清空视图，保留频道成员身份。

- [发布参数](examples/rtc/js/main.js)支持 `?simulcast=1`、`?av1=1`、`?svc=1` 和 `?svc=1&simulcast=1`，以浏览器实际协商结果为准。[说话者示例](examples/rtc/speakers.js)将资源 ID、发布代次和真实 NetStream 关联到 RTC UI。
- 录制前取得参与者同意。只发布一路本地媒体，选择 Record locally，停止后在 Local replay 选择下载的文件。平台录制另有独立任务和资产状态。
- 真实客服使用独立的音频房间与两个专用账号。将[授权与回收](examples/rtc/voice/broker.js)留在受信环境，撤回同意、切换音源或断线时取消操作。只有人工实际接入后才报告交接完成。

### Player 与点播

[原生 HLS](examples/player/js/main.js)需要浏览器支持、有效的直播流和服务端允许的页面来源。示例默认请求 `/live/hls/<流 UUID>/v2/index.m3u8`，可在页面的播放地址输入框中指定部署使用的清单地址。路径中的版本用于选择分片格式，凭据版本由后台返回。

[点播传输](examples/player/js/vod.js)展示分片校验、暂停续传和本地保存。使用前加载包含 `odd.VOD` 的 common 包，或在 `src/odd.js` 后加载 [utils.vod.js](src/utils/utils.vod.js)。由宿主提供资产身份、短期凭据和完成接口。在用户点击时选择保存位置，续传保留原文件句柄及已写入的检查点。保存录制清单只会下载清单本身。

## SDK notes / 接入说明

### Signed admission and native HLS

IM accepts short signed tickets as well as legacy opaque tickets. The IM example
uses /session im.admissionVersion to avoid periodic v1 channel renewal in v2. The
business session still has an expiry. Live-channel creation and explicit timed /
permanent restrictions replace the old ambiguous banned/muted member writes.
An active subscription may request a fresh ordinary grant after a low-frequency
restriction event. Closed subscriptions and media publishers are not resurrected.

For credentials.version=2, native HLS loads the signed manifest URL directly and
refreshes its proof at 75% of playbackUntil, without playback POST/PATCH/DELETE.
Refreshing replaces the native media URL and can affect continuity. v1 behavior below remains available. External DASH clients
can use the same signed GET URL.

### Protected native HLS (v1 compatibility)

SRC supports protected HLS on browsers with native HLS playback. Supply an
explicit `streamId`, a configured manifest URL, `mode: 'live'`, and an async
`credentials(context)` callback. The context includes protocol `HLS`, format
`cmaf` or `mpegts`, connectionId, decimal-string generation, `renew`, and signal.
Forward only the media API fields. Keep connectionId/generation unchanged when
renew is true. Return the backend credential response including playbackUntil.

SRC opens a bounded playback session, uses per-session HttpOnly cookies and
`crossOrigin = 'use-credentials'`, renews before expiry, and stops the permission
on stop, error, ended or destroy. Changing sources cancels pending work. A lost
DELETE is bounded by the node's playback lifetime. Renewal does not reload the
video or allocate each fragment. Configure exact media-server CORS and a
same-site HTTPS deployment. Cookie restrictions still apply. No DASH decode
module or HLS software decoder is included.

### IM and RTC

[频道普通消息](https://github.com/oddengine/odd.skills/blob/main/knowledge/references/odd.js/channel-messages.md)：具名用户使用稳定设备与持久存储；在线广播和可靠消息沿原消息接口，媒体发现仍使用 events。

IM `fetch(conversationId, cursor, limit)`一次获取一页，默认50、可请求1–64条；不加查询速度／次数限制。页保存后的自动COMMIT同样免于查询限速，连接背压及原存储预算保留。实际页可因编码预算少于请求条数，继续使用nextCursor翻页。

网站审批后的只读呈现：[IM 只读会话](https://github.com/oddengine/odd.skills/blob/main/knowledge/references/odd.js/im-api.md)。

[RTC 产品参与接口](https://github.com/oddengine/odd.skills/blob/main/knowledge/references/odd.js/rtc-participation.md)：同一实例多路发布／订阅共享用户凭据与参与生命周期。节点WHIP／WHEP、独立资源管理证明和平台调度回调已有源码接线；调度、分发与运行覆盖按知识库对应专题分别记录。

产品直播的WHIP／WHEP、HTTP-FLV／CMAF已接[新版App凭据与独立媒体证明](https://github.com/oddengine/odd.skills/blob/main/knowledge/references/odd.js/media-live.md)，复用既有credentials回调；直播不注册RTC参与，按所属live产品计字节。本次仅源码接线，release未重建。

Shared regional discovery / 共享地域入口：[接口说明](https://github.com/oddengine/odd.skills/blob/main/knowledge/references/odd.js/common-connection-routing.md)。IM、RTC、Player 复用公开地域提示；媒体目标、凭据和原子分配保持各自职责。

[正常密钥轮转](https://github.com/oddengine/odd.skills/blob/main/knowledge/references/odd.js/common-key-rotation.md)已接入按需重取：HTTP 明确凭据失效最多重试一次；频道 IM 新连接主动取新票据。已建立的连接不因普通换钥断开。

### UI and game controls

聚合 App SDK 已移除。产品应用直接组合独立 Player、RTC、IM、Famicom 实例和可选 UI；巨蟹直播、天秤会议、双子通信的业务流程由网站产品层实现。`odd.min.js` 仅是独立 SDK 的合并分发文件，不提供 `odd.App`／`odd.app`。

独立视图、共享订阅、AppID 握手绑定与模块设置见 [组合接口](https://github.com/oddengine/odd.skills/blob/main/knowledge/references/odd.js/ui-composition.md)。

2.5.25：独立 Player／RTC／IM 的产品皮肤与网站已确认配色同步，字号、尺寸、圆角和安全留白保持。加载 `css/odd.products.css` 会自动加载 `odd.brand-tokens.css`，再用 `ui.skin({brand,theme})` 选择品牌／深浅。颜色由相邻 www 的 `scripts/sync-sdk-brand-tokens.mjs` 生成并随本仓提交；独立使用或编译 SDK 不需要 www，也不加载网站背景。详见 [皮肤同步](https://github.com/oddengine/odd.skills/blob/main/knowledge/references/odd.js/ui-composition.md#设置与外观)。

Famicom keyboard / 游戏键位：`odd.Famicom.Input.Keyboard` 提供默认的 `KeyboardEvent.code → Famicom.Key` 映射；`input.keyboard()` 返回副本，`input.keyboard(mapping)` 校验并替换映射，成功返回 `true`，非法映射返回 `false` 且保持原值。替换会清除旧按键状态，须重新按下才生效；宿主负责设置界面与保存偏好。`Input.isKeyboard(mapping)` 可用于加载前校验。默认 Select=G、Start=H、B=J、A=K，方向键与 WASD 均可移动。

`Input.Keyboard` exposes the default code-to-button map. `input.keyboard()` returns a copy. `input.keyboard(map)` validates and replaces it, clears held inputs, and returns a boolean. `Input.isKeyboard(map)` validates persisted mappings. Preferences and the settings UI belong to the host. Browser regression: serve this repository and open `test/famicom.input.html` after `bash compile.sh`.

Player 新增 [H.265 原生优先与 WASM 回退](https://github.com/oddengine/odd.skills/blob/main/knowledge/references/odd.js/player-hevc.md)，FFmpeg 7.0.1 C 源码、scalar/SIMD 产物与可复现脚本随仓库提供。

### Quality

质量采集默认关闭；粒度分为 `basic`（基础）、`standard`（标准）、`detailed`（详细），开关由 `enabled` 独立控制。在创建 SDK 会话前调用 `odd.quality.setup({ enabled: true, level: 'standard', endpoint: '/api/paas/quality/batches', samplePercent: 100 })` 启用 Player直播／点播、游戏、RTC、IM采集。Player复用媒体事件统计播放缓冲，剔除暂停／seek／后台时间；没有呈现帧回调时不伪造首帧。`odd.quality.status()` 返回队列与丢弃计数，`flush()` 尽力推送当前批次，`close()` 停采并丢弃尾量。默认 HTTP 出口不带 Cookie；接收端的 `202` 仅表示内存受理。可用 `setup(config, async (events, signal) => { ... })` 替换批量出口；适配器必须遵守取消信号。源码清单已接入，release 尚未重建。

## Community

- QQ 群：528109813
- Skype: live:670292548
- Email: <670292548@qq.com>

## License

[BSD 3-Clause License](LICENSE) · [NOTICE](NOTICE)
