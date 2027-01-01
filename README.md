# JambuKit.Web

浏览器入口为 [src/jambukit.js](src/jambukit.js)。在页面加载完整脚本后，通过全局对象 `JambuKit` 访问 Player、RTC、IM 和 Famicom。

**Common + Player · RTC · IM · Famicom**

Build a live stream, a video call, a chat room or a cloud game with four modular Web SDKs on one shared browser library.

用 **Player** 播放一场直播，用 **IM** 让观众边看边聊，再接入 **RTC** 让观众上麦。做云游戏时，**Famicom** 负责接收游戏画面、回传手柄输入。四个模块共用 **Common**，可以按需加载、独立创建实例，使用内置 UI 或接入自己的界面。

[官网](https://oddengine.com) · [快速播放与一键换肤](#快速播放与一键换肤) · [构建与按需加载](#构建与按需加载) · [源码示例](examples/) · [开发者中心](https://oddengine.com/zh/paas/developers/)

> **[Jambu EE](https://oddengine.com/en/paas/products/private.html) · [企业私有化部署](https://oddengine.com/zh/paas/products/private.html)**
>
> Run interactive video and messaging on your own servers. Keep your sign-in flow, route sessions across nodes with Capricorn and store recordings on your network. [Discuss deployment](https://oddengine.com/en/paas/support/contact.html?deployment=enterprise)
>
> 企业培训可用 Player 观看、RTC 连麦、IM 提问。服务端用 Jambu 企业版转发和录制，接入摩羯调度多台节点。客户后台继续管理账号与权限。 [咨询企业部署](https://oddengine.com/zh/paas/support/contact.html?deployment=enterprise) · [比较部署方式](https://oddengine.com/zh/paas/developers/jambu.html)

| 模块 | 适用场景 | 接入入口 |
| --- | --- | --- |
| [Common](src/utils/) | 事件、网络、资源传输、皮肤与质量统计 | [构建清单](compile.sh) |
| [Player](src/player/) | 多协议直播、点播、互动观看 | [播放器示例](examples/player/index.html) |
| [RTC](src/rtc/) | 音视频通话、直播连麦、屏幕共享 | [互动房间](examples/rtc/index.html) |
| [IM](src/im/) | 私聊、群聊、直播间消息与频道事件 | [账号与频道](examples/im/index.html) |
| [Famicom](src/famicom/) | 在浏览器里联机玩 FC 云游戏 | [云游戏示例](examples/famicom/index.html) |

## Common · 共享基础库

Common 提供[事件分发](src/events/)、[HTTP 和 WebSocket 加载器](src/io/)、[连接选路](src/utils/utils.routing.js)、日志、设备设置和主题切换。每个 SDK 实例独立管理自己的连接与状态，同一页面可以同时播放多路视频、收发消息或加入通话。

- **点播传输**　`JambuKit.VOD` 支持分片校验、暂停、续传和本地保存。见[文件传输示例](examples/player/js/vod.js)。
- **质量统计**　`JambuKit.quality` 默认关闭。按需启用后可收集播放缓冲、音视频通话、消息和游戏会话的质量数据。见[采集配置](src/utils/utils.quality.js)。

## Player · 直播与点播

**H.264 / H.265 多编码播放、直播自动追赶、插件组合与一键换肤。** 直播间可以用 HTTP-FLV 覆盖普通观众，用 WebRTC 让嘉宾连麦，回放时复用同一套播放控件。

### 按播放源选择协议

| 播放源 | `type` | 播放方式 |
| --- | --- | --- |
| HTTP-FLV、WebSocket-FLV | `FLV` | 解析 FLV，重封装后通过浏览器 Media Source Extensions（MSE）播放 |
| HTTP-CMAF、WebSocket 分片 MP4 | `FMP4` | 接收并追加 fMP4 媒体分片 |
| HLS、MP4、WebM、MP3 等 | `SRC` | 使用浏览器原生媒体能力，HLS 需要原生支持 |
| MPEG-DASH | `DASH` | 根据流 ID 获取 MPD，解析音视频轨道并通过 MSE 加载分片 |
| WebRTC / WHEP | `RTC` | 通过 RTC 模块订阅实时流，适合低延迟互动 |

- **多编码**　支持 H.264（AVC）、H.265（HEVC）视频与 AAC、Opus 音频。FLV 和 fMP4 中的 H.265 优先使用浏览器原生解码，遇到不支持或解码失败时，按需加载 [FFmpeg WebAssembly 解码器](wasm/hevc/README.md)，在 Worker 中解码。实际可用的音视频组合取决于封装、协议和浏览器。
- **防止直播延迟累积**　网络抖动后，[FLV](src/player/module/module.flv.js) 和 [fMP4](src/player/module/module.fmp4.js) 的 MSE 播放会自动追赶。默认缓冲积压超过 3 秒时以 1.2 倍速播放，超过 5 秒时先向前跳转，追上后恢复正常速度。[H.265 软解](src/player/av/av.hevc.js)则从靠近直播最新画面的关键帧恢复。实际延迟仍受采集、网络和设备影响。
- **多线路与清晰度**　为同一节目配置多个 `sources`，用 `ui.definition(index)` 切换清晰度。接入频道状态后，[Program](src/player/player.program.js) 可以按终端能力选择可用线路，在播放失败时尝试其他线路。

### 插件与互动观看

| 需求 | 如何组合 |
| --- | --- |
| 连麦 | [Chat](src/player/ui/ui.chat.js) 借助 RTC 发布本地音视频、订阅远端嘉宾，在主画面浮窗或网格中展示。应用负责上麦申请和席位授权。 |
| 一起看 | 用 Player 和 IM 组合实现同步观影。应用通过 IM 传递房主的选片、播放状态和时间戳，校验控制权限后调用 `ui.play()`、`ui.pause()` 和 `ui.seek(seconds)` 校准各端进度。 |
| 弹幕 | [Comments](src/player/ui/ui.comments.js) 将 `ui.comment(text)` 送入画面。可以接入 IM 消息或自己的弹幕服务。 |
| 播放界面 | 按需组合海报、Logo、播放列表、控制栏和统计面板。支持截图、剧场模式、全屏及兼容播放源的本地录制。见 [UI 插件](src/player/ui/)。 |

### 快速播放与一键换肤

[构建](#构建与按需加载)后，将下面的页面放在仓库根目录，把 `/live/demo.flv` 换成可直接访问的直播流。通过 HTTPS 打开页面，点击播放键。示例用品牌色标记控制栏，点击按钮调用 `ui.skin()` 切换主题，无需重新拉流。

```html
<link rel="stylesheet" href="./css/jambukit.player.classic.css">
<link rel="stylesheet" href="./css/jambukit.products.css">
<style>
  #player .pe-controlbar { box-shadow: inset 0 3px var(--odd-accent); }
</style>
<div id="player" style="width:100%; max-width:960px; aspect-ratio:16/9"></div>
<button id="theme" type="button">切换深浅主题</button>

<script src="./release/jambukit.min.js"></script>
<script type="module">
  const ui = JambuKit.player.ui.create();
  await ui.setup(document.querySelector('#player'), {
    playlist: [{
      type: 'FLV',
      vod: false,
      sources: [{ url: new URL('/live/demo.flv', location.origin).href }]
    }],
    plugins: [
      { kind: 'Poster', visibility: false },
      { kind: 'Logo', visibility: false },
      { kind: 'Chat', visibility: false },
      {
        kind: 'Controlbar',
        autohide: false,
        layout: '[Toggle:playing=off off=播放;on=暂停]||[Toggle:fullscreen=off off=全屏;on=退出全屏]'
      }
    ]
  });

  let theme = 'light';
  ui.skin({ brand: 'live', theme });
  document.querySelector('#theme').onclick = () => {
    theme = theme === 'light' ? 'dark' : 'light';
    ui.skin({ brand: 'live', theme });
  };
</script>
```

[完整播放器示例](examples/player/js/main.js)支持 `?stream=<流 UUID>`，默认使用 HTTP-FLV。追加 `&format=cmaf` 或 `&format=hls` 切换格式，追加 `&room=<频道 UUID>` 接入聊天。受保护的直播源需提供 `streamId`，由宿主通过 `credentials` 回调获取短期凭据。

## RTC · 实时音视频

同一个 `JambuKit.rtc.create()` 实例可以预览摄像头、发布麦克风和屏幕画面，同时订阅多路远端流。通过 WHIP 发布、WHEP 订阅，应用按流管理开始和停止。

- **采集与处理**　支持设备切换、屏幕共享、人像美颜、音视频混合、音量检测和本地录制。见 [NetStream](src/rtc/rtc.netstream.js) 和[发言人展示](examples/rtc/speakers.js)。
- **多层编码**　[互动房间](examples/rtc/js/main.js)可用 `?simulcast=1` 请求多路编码，`?av1=1` 请求 AV1，`?svc=1` 请求 AV1 分层编码。实际结果以浏览器和服务端协商为准。

在两个浏览器会话中分别登录，加入同一频道。一端点击 **Publish**，另一端把发布端的流 UUID 填入 **Stream ID**，点击 **Play**。

## IM · 即时消息

用 `JambuKit.im.create()` 接入自己的界面，或用 `JambuKit.im.ui.create()` 组合联系人、会话列表、消息窗口和通话面板。

- **私聊与群聊**　[可靠消息示例](examples/im/js/reliable.js)展示订阅、发送、历史翻页和已读处理。使用稳定的设备身份和可写的 IndexedDB，接收消息落盘后再确认。
- **频道与互动**　[频道事件示例](examples/im/js/channel.js)展示如何处理礼物、席位和发布状态。直播间可以把聊天送入 Player 弹幕层，把发布事件交给 RTC 订阅。
- **音视频通话**　IM 管理邀请、接听和挂断，RTC 负责音视频。见[账号、频道和通话配置](examples/im/js/main.js)。

## Famicom · FC 云游戏

游戏运行在云端，浏览器通过 WebRTC 接收音视频，通过 DataChannel 回传控制器输入。玩家可以创建游戏、加入已有实例，或用原玩家标识重新连接。

[控制器](src/famicom/famicom.input.js)支持键盘、实体手柄和多点触控虚拟摇杆。默认用方向键或 WASD 移动，J / K 对应 B / A，G / H 对应 Select / Start。可用 `input.keyboard(mapping)` 自定义键位。

在[云游戏示例](examples/famicom/js/main.js)中设置游戏服务地址和应用令牌，点击 **Create & Play** 启动游戏，或输入已有实例标识后点击 **Join**。

## 构建与按需加载

安装 Node.js 和 Terser。在仓库根目录执行 `bash compile.sh`，Windows 使用 `compile.bat`。构建脚本从 PATH 调用 `terser`，产物写入 `release/`。

| 加载方式 | 脚本顺序 |
| --- | --- |
| 全部模块与 UI | 加载 `jambukit.js` 或压缩版 `jambukit.min.js`，均已包含 Common |
| 按需加载 | 先加载 `jambukit.common.min.js`，再加载所需的 `jambukit.player.min.js`、`jambukit.rtc.min.js`、`jambukit.im.min.js` 或 `jambukit.famicom.min.js` |
| 可选 UI | 在核心模块之后加载对应的 `jambukit.<模块名>.ui.min.js` 和[样式](css/)。Player UI 的设备设置和连麦依赖 RTC，须在 Player UI 之前加载 `jambukit.rtc.min.js` |

保留 `release/wasm/hevc/` 及其相对目录，供 H.265 软件解码按需加载。自定义部署路径时设置 `hevc.url`。本地录制还需部署 `jambukit.recording.worker.js` 并配置 Service Worker 作用域。

[示例](examples/)直接引用源码。用 HTTPS 托管仓库根目录，保留 `src/`、`css/` 和 `examples/` 的相对位置。Player、RTC 和 IM 的账号示例共用 [AccountClient](examples/common/account.js)，默认账号接口前缀为 `/api/account`，可通过页面的 `odd-api` 配置。签名密钥留在服务端。

### 接入参考

[流媒体架构](https://oddengine.com/zh/paas/blogs/webrtc-architecture.html) · [IM 频道架构](https://oddengine.com/zh/paas/blogs/im-architecture.html) · [服务端版本与配置](https://oddengine.com/zh/paas/developers/jambu.html) · [SDK 接口文档](https://github.com/oddengine/jambu.skills/blob/main/knowledge/references/jambukit.web/catalog.md)

## Community

- QQ 群：528109813
- Skype: live:670292548
- Email: <670292548@qq.com>

## License

[BSD 3-Clause License](LICENSE) · [NOTICE](NOTICE) · [HEVC 组件及第三方许可](wasm/hevc/licenses/)
