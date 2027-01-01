#!/usr/bin/env bash

set -euo pipefail

mkdir -p ./release/wasm/hevc
cp ./wasm/hevc/dist/jambukit.hevc.*.mjs ./wasm/hevc/dist/jambukit.hevc.*.wasm ./release/wasm/hevc/
cp ./src/player/av/av.hevc.worker.js ./release/wasm/hevc/jambukit.hevc.worker.js

cp ./src/utils/utils.streamsaver.worker.js ./release/jambukit.recording.worker.js

scripts=()
scripts[0]="./src/jambukit.js"
scripts[1]="./src/utils/utils.js"
scripts[2]="./src/utils/utils.amf.js"
scripts[3]="./src/utils/utils.bitstream.js"
scripts[4]="./src/utils/utils.browser.js"
scripts[5]="./src/utils/utils.crypt.js"
scripts[6]="./src/utils/utils.css.js"
scripts[7]="./src/utils/utils.endian.js"
scripts[8]="./src/utils/utils.filesaver.js"
scripts[9]="./src/utils/utils.golomb.js"
scripts[10]="./src/utils/utils.logger.js"
scripts[11]="./src/utils/utils.url.js"
scripts[12]="./src/utils/utils.xml2json.js"
scripts[13]="./src/utils/mpd/mpd.js"
scripts[14]="./src/utils/mpd/mpd.matchers.js"
scripts[15]="./src/utils/mpd/mpd.matchers.datetime.js"
scripts[16]="./src/utils/mpd/mpd.matchers.duration.js"
scripts[17]="./src/utils/mpd/mpd.matchers.numeric.js"
scripts[18]="./src/utils/mpd/mpd.matchers.string.js"
scripts[19]="./src/events/events.js"
scripts[20]="./src/events/events.eventdispatcher.js"
scripts[21]="./src/utils/utils.streamsaver.js"
scripts[22]="./src/utils/utils.timer.js"
scripts[23]="./src/io/io.js"
scripts[24]="./src/io/io.fetch.js"
scripts[25]="./src/io/io.mozstream.js"
scripts[26]="./src/io/io.msstream.js"
scripts[27]="./src/io/io.websocket.js"
scripts[28]="./src/io/io.xhr.js"
scripts[29]="./src/utils/utils.skin.js"
scripts[30]="./src/utils/utils.settings.js"
scripts[31]="./src/utils/utils.settingspanel.js"
scripts[32]="./src/utils/utils.mediarequest.js"
scripts[33]="./src/utils/utils.routing.js"
scripts[34]="./src/utils/utils.controlmenu.js"
scripts[35]="./src/utils/utils.mediacontrols.js"
scripts[36]="./src/utils/utils.vod.js"
scripts[37]="./src/utils/utils.playbacksession.js"
scripts[38]="./src/utils/mpd/mpd.manifest.js"
scripts[39]="./src/utils/utils.quality.js"
scripts[40]="./src/utils/utils.icerecovery.js"

:>./release/jambukit.common.js

for item in ${scripts[@]};
do
    echo ${item}
    cat ${item} >> ./release/jambukit.common.js
done

scripts=()
scripts[0]="./src/im/im.js"
scripts[1]="./src/im/message/message.protocol.js"
scripts[2]="./src/im/message/message.codec.js"
scripts[3]="./src/im/message/message.schema.js"
scripts[4]="./src/im/im.responder.js"
scripts[5]="./src/im/im.requesttable.js"
scripts[6]="./src/im/im.indexeddb.js"
scripts[7]="./src/im/im.speakers.js"
scripts[8]="./src/im/im.events.js"
scripts[9]="./src/im/im.messaging.js"
scripts[10]="./src/im/im.calls.protocol.js"
scripts[11]="./src/im/im.calls.media.js"
scripts[12]="./src/im/im.calls.js"
scripts[13]="./src/im/im.history.js"
scripts[14]="./src/im/im.voice.js"

:>./release/jambukit.im.js

for item in ${scripts[@]};
do
    echo ${item}
    cat ${item} >> ./release/jambukit.im.js
done

scripts=()
scripts[0]="./src/im/ui/ui.js"
scripts[1]="./src/im/ui/ui.history.js"
scripts[2]="./src/im/ui/components/components.js"
scripts[3]="./src/im/ui/components/components.button.js"
scripts[4]="./src/im/ui/components/components.label.js"
scripts[5]="./src/im/ui/components/components.avatar.js"
scripts[6]="./src/im/ui/components/components.panel.js"
scripts[7]="./src/im/ui/components/components.message.js"
scripts[8]="./src/im/ui/components/components.messages.js"
scripts[9]="./src/im/ui/components/components.composer.js"
scripts[10]="./src/im/ui/components/components.settings.js"
scripts[11]="./src/im/ui/components/components.tab.js"
scripts[12]="./src/im/ui/ui.contacts.js"
scripts[13]="./src/im/ui/ui.conversations.js"
scripts[14]="./src/im/ui/ui.conversation.js"
scripts[15]="./src/im/ui/ui.dashboard.js"
scripts[16]="./src/im/ui/ui.calls.js"
scripts[17]="./src/im/ui/ui.subscriptions.js"
scripts[18]="./src/im/ui/ui.views.js"
scripts[19]="./src/im/ui/ui.reading.js"
scripts[20]="./src/im/ui/components/components.voice.js"

:>./release/jambukit.im.ui.js

for item in ${scripts[@]};
do
    echo ${item}
    cat ${item} >> ./release/jambukit.im.ui.js
done

scripts=()
scripts[0]="./src/rtc/rtc.js"
scripts[1]="./src/rtc/rtc.constraints.js"
scripts[2]="./src/rtc/rtc.encodings.js"
scripts[3]="./src/rtc/rtc.stats.js"
scripts[4]="./src/rtc/rtc.audiometer.js"
scripts[5]="./src/rtc/rtc.beauty.js"
scripts[6]="./src/rtc/rtc.beauty.shader.js"
scripts[7]="./src/rtc/rtc.mixer.js"
scripts[8]="./src/rtc/rtc.audiomixer.js"
scripts[9]="./src/rtc/rtc.videomixer.js"
scripts[10]="./src/rtc/rtc.participation.js"
scripts[11]="./src/rtc/rtc.netstream.js"

:>./release/jambukit.rtc.js

for item in ${scripts[@]};
do
    echo ${item}
    cat ${item} >> ./release/jambukit.rtc.js
done

scripts=()
scripts[0]="./src/rtc/ui/ui.js"
scripts[1]="./src/rtc/ui/components/components.js"
scripts[2]="./src/rtc/ui/components/components.button.js"
scripts[3]="./src/rtc/ui/components/components.toggle.js"
scripts[4]="./src/rtc/ui/components/components.label.js"
scripts[5]="./src/rtc/ui/components/components.panel.js"
scripts[6]="./src/rtc/ui/components/components.settings.js"
scripts[7]="./src/rtc/ui/ui.controlbar.js"
scripts[8]="./src/rtc/ui/ui.display.js"
scripts[9]="./src/rtc/ui/ui.dashboard.js"
scripts[10]="./src/rtc/ui/ui.poster.js"

:>./release/jambukit.rtc.ui.js

for item in ${scripts[@]};
do
    echo ${item}
    cat ${item} >> ./release/jambukit.rtc.ui.js
done

scripts=()
scripts[0]="./src/famicom/famicom.js"
scripts[1]="./src/famicom/famicom.input.js"

:>./release/jambukit.famicom.js

for item in ${scripts[@]};
do
    echo ${item}
    cat ${item} >> ./release/jambukit.famicom.js
done

scripts=()
scripts[0]="./src/famicom/ui/ui.js"
scripts[1]="./src/famicom/ui/components/components.js"
scripts[2]="./src/famicom/ui/components/components.button.js"
scripts[3]="./src/famicom/ui/components/components.joystick.js"
scripts[4]="./src/famicom/ui/components/components.toggle.js"
scripts[5]="./src/famicom/ui/components/components.label.js"
scripts[6]="./src/famicom/ui/components/components.panel.js"
scripts[7]="./src/famicom/ui/components/components.settings.js"
scripts[8]="./src/famicom/ui/ui.display.js"
scripts[9]="./src/famicom/ui/ui.controlbar.js"
scripts[10]="./src/famicom/ui/ui.dashboard.js"

:>./release/jambukit.famicom.ui.js

for item in ${scripts[@]};
do
    echo ${item}
    cat ${item} >> ./release/jambukit.famicom.ui.js
done

scripts=()
scripts[0]="./src/player/av/av.js"
scripts[1]="./src/player/av/codec/codec.js"
scripts[2]="./src/player/av/codec/codec.aac.js"
scripts[3]="./src/player/av/codec/codec.avc.js"
scripts[4]="./src/player/av/codec/codec.avc.sps.js"
scripts[5]="./src/player/av/codec/codec.avc.pps.js"
scripts[6]="./src/player/av/codec/codec.hevc.js"
scripts[7]="./src/player/av/codec/codec.opus.js"
scripts[8]="./src/player/av/format/format.js"
scripts[9]="./src/player/av/format/format.flv.js"
scripts[10]="./src/player/av/format/format.fmp4.js"
scripts[11]="./src/player/av/format/format.fmp4.samples.js"
scripts[12]="./src/player/av/av.mediabuffer.js"
scripts[13]="./src/player/av/av.yuv.js"
scripts[14]="./src/player/av/av.hevc.js"
scripts[15]="./src/player/module/module.js"
scripts[16]="./src/player/module/module.src.js"
scripts[17]="./src/player/module/module.flv.js"
scripts[18]="./src/player/module/module.fmp4.js"
scripts[19]="./src/player/module/module.rtc.js"
scripts[20]="./src/player/player.js"
scripts[21]="./src/player/player.model.js"
scripts[22]="./src/player/player.view.js"
scripts[23]="./src/player/player.controller.js"
scripts[24]="./src/player/player.program.js"
scripts[25]="./src/player/module/module.dash.js"

:>./release/jambukit.player.js

for item in ${scripts[@]};
do
    echo ${item}
    cat ${item} >> ./release/jambukit.player.js
done

scripts=()
scripts[0]="./src/player/ui/ui.js"
scripts[1]="./src/player/ui/components/components.js"
scripts[2]="./src/player/ui/components/components.button.js"
scripts[3]="./src/player/ui/components/components.toggle.js"
scripts[4]="./src/player/ui/components/components.label.js"
scripts[5]="./src/player/ui/components/components.select.js"
scripts[6]="./src/player/ui/components/components.slider.js"
scripts[7]="./src/player/ui/components/components.panel.js"
scripts[8]="./src/player/ui/components/components.settings.js"
scripts[9]="./src/player/ui/ui.poster.js"
scripts[10]="./src/player/ui/ui.chat.js"
scripts[11]="./src/player/ui/ui.comments.js"
scripts[12]="./src/player/ui/ui.display.js"
scripts[13]="./src/player/ui/ui.ad.js"
scripts[14]="./src/player/ui/ui.logo.js"
scripts[15]="./src/player/ui/ui.controlbar.js"
scripts[16]="./src/player/ui/ui.contextmenu.js"
scripts[17]="./src/player/ui/ui.playlist.js"
scripts[18]="./src/player/ui/ui.dashboard.js"

:>./release/jambukit.player.ui.js

for item in ${scripts[@]};
do
    echo ${item}
    cat ${item} >> ./release/jambukit.player.ui.js
done

scripts=()
scripts[0]="./release/jambukit.common.js"
scripts[1]="./release/jambukit.im.js"
scripts[2]="./release/jambukit.im.ui.js"
scripts[3]="./release/jambukit.rtc.js"
scripts[4]="./release/jambukit.rtc.ui.js"
scripts[5]="./release/jambukit.famicom.js"
scripts[6]="./release/jambukit.famicom.ui.js"
scripts[7]="./release/jambukit.player.js"
scripts[8]="./release/jambukit.player.ui.js"

:>./release/jambukit.js

for item in ${scripts[@]};
do
    echo ${item}
    cat ${item} >> ./release/jambukit.js
done

terser ./release/jambukit.common.js -c -m --warn -o ./release/jambukit.common.min.js
terser ./release/jambukit.im.js -c -m --warn -o ./release/jambukit.im.min.js
terser ./release/jambukit.im.ui.js -c -m --warn -o ./release/jambukit.im.ui.min.js
terser ./release/jambukit.rtc.js -c -m --warn -o ./release/jambukit.rtc.min.js
terser ./release/jambukit.rtc.ui.js -c -m --warn -o ./release/jambukit.rtc.ui.min.js
terser ./release/jambukit.famicom.js -c -m --warn -o ./release/jambukit.famicom.min.js
terser ./release/jambukit.famicom.ui.js -c -m --warn -o ./release/jambukit.famicom.ui.min.js
terser ./release/jambukit.player.js -c -m --warn -o ./release/jambukit.player.min.js
terser ./release/jambukit.player.ui.js -c -m --warn -o ./release/jambukit.player.ui.min.js
terser ./release/jambukit.js -c -m --warn -o ./release/jambukit.min.js

rm ./release/jambukit.common.js \
   ./release/jambukit.im.js \
   ./release/jambukit.im.ui.js \
   ./release/jambukit.rtc.js \
   ./release/jambukit.rtc.ui.js \
   ./release/jambukit.famicom.js \
   ./release/jambukit.famicom.ui.js \
   ./release/jambukit.player.js \
   ./release/jambukit.player.ui.js
