@echo off
if not exist .\release\wasm\hevc mkdir .\release\wasm\hevc
copy /y .\wasm\hevc\dist\jambukit.hevc.*.mjs .\release\wasm\hevc\ >nul
if errorlevel 1 exit /b 1
copy /y .\wasm\hevc\dist\jambukit.hevc.*.wasm .\release\wasm\hevc\ >nul
if errorlevel 1 exit /b 1
copy /y .\src\player\av\av.hevc.worker.js .\release\wasm\hevc\jambukit.hevc.worker.js >nul
if errorlevel 1 exit /b 1

copy /Y .\src\utils\utils.streamsaver.worker.js .\release\jambukit.recording.worker.js >nul
if errorlevel 1 exit /b 1

set scripts[0]=".\src\jambukit.js"
set scripts[1]=".\src\utils\utils.js"
set scripts[2]=".\src\utils\utils.amf.js"
set scripts[3]=".\src\utils\utils.bitstream.js"
set scripts[4]=".\src\utils\utils.browser.js"
set scripts[5]=".\src\utils\utils.crypt.js"
set scripts[6]=".\src\utils\utils.css.js"
set scripts[7]=".\src\utils\utils.endian.js"
set scripts[8]=".\src\utils\utils.filesaver.js"
set scripts[9]=".\src\utils\utils.golomb.js"
set scripts[10]=".\src\utils\utils.logger.js"
set scripts[11]=".\src\utils\utils.url.js"
set scripts[12]=".\src\utils\utils.xml2json.js"
set scripts[13]=".\src\utils\mpd\mpd.js"
set scripts[14]=".\src\utils\mpd\mpd.matchers.js"
set scripts[15]=".\src\utils\mpd\mpd.matchers.datetime.js"
set scripts[16]=".\src\utils\mpd\mpd.matchers.duration.js"
set scripts[17]=".\src\utils\mpd\mpd.matchers.numeric.js"
set scripts[18]=".\src\utils\mpd\mpd.matchers.string.js"
set scripts[19]=".\src\events\events.js"
set scripts[20]=".\src\events\events.eventdispatcher.js"
set scripts[21]=".\src\utils\utils.streamsaver.js"
set scripts[22]=".\src\utils\utils.timer.js"
set scripts[23]=".\src\io\io.js"
set scripts[24]=".\src\io\io.fetch.js"
set scripts[25]=".\src\io\io.mozstream.js"
set scripts[26]=".\src\io\io.msstream.js"
set scripts[27]=".\src\io\io.websocket.js"
set scripts[28]=".\src\io\io.xhr.js"
set scripts[29]=".\src\utils\utils.skin.js"
set scripts[30]=".\src\utils\utils.settings.js"
set scripts[31]=".\src\utils\utils.settingspanel.js"
set scripts[32]=".\src\utils\utils.mediarequest.js"
set scripts[33]=".\src\utils\utils.routing.js"
set scripts[34]=".\src\utils\utils.controlmenu.js"
set scripts[35]=".\src\utils\utils.mediacontrols.js"
set scripts[36]=".\src\utils\utils.vod.js"
set scripts[37]=".\src\utils\utils.playbacksession.js"
set scripts[38]=".\src\utils\mpd\mpd.manifest.js"
set scripts[39]=".\src\utils\utils.quality.js"
set scripts[40]=".\src\utils\utils.icerecovery.js"
set length=41

cd.>.\release\jambukit.common.js

set index=0
:loop0
if %index% equ %length% goto end0

for /f "usebackq delims== tokens=1-7" %%i in (`set scripts[%index%]`) do (
    echo %%j
    type %%j >> .\release\jambukit.common.js
)
set /a index=%index% + 1

goto loop0
:end0

set scripts[0]=".\src\im\im.js"
set scripts[1]=".\src\im\message\message.protocol.js"
set scripts[2]=".\src\im\message\message.codec.js"
set scripts[3]=".\src\im\message\message.schema.js"
set scripts[4]=".\src\im\im.responder.js"
set scripts[5]=".\src\im\im.requesttable.js"
set scripts[6]=".\src\im\im.indexeddb.js"
set scripts[7]=".\src\im\im.speakers.js"
set scripts[8]=".\src\im\im.events.js"
set scripts[9]=".\src\im\im.messaging.js"
set scripts[10]=".\src\im\im.calls.protocol.js"
set scripts[11]=".\src\im\im.calls.media.js"
set scripts[12]=".\src\im\im.calls.js"
set scripts[13]=".\src\im\im.history.js"
set length=14

cd.>.\release\jambukit.im.js

set index=0
:loop3
if %index% equ %length% goto end3

for /f "usebackq delims== tokens=1-7" %%i in (`set scripts[%index%]`) do (
    echo %%j
    type %%j >> .\release\jambukit.im.js
)
set /a index=%index% + 1

goto loop3
:end3

set scripts[0]=".\src\im\ui\ui.js"
set scripts[1]=".\src\im\ui\ui.history.js"
set scripts[2]=".\src\im\ui\components\components.js"
set scripts[3]=".\src\im\ui\components\components.button.js"
set scripts[4]=".\src\im\ui\components\components.label.js"
set scripts[5]=".\src\im\ui\components\components.avatar.js"
set scripts[6]=".\src\im\ui\components\components.panel.js"
set scripts[7]=".\src\im\ui\components\components.message.js"
set scripts[8]=".\src\im\ui\components\components.messages.js"
set scripts[9]=".\src\im\ui\components\components.composer.js"
set scripts[10]=".\src\im\ui\components\components.settings.js"
set scripts[11]=".\src\im\ui\components\components.tab.js"
set scripts[12]=".\src\im\ui\ui.contacts.js"
set scripts[13]=".\src\im\ui\ui.conversations.js"
set scripts[14]=".\src\im\ui\ui.conversation.js"
set scripts[15]=".\src\im\ui\ui.dashboard.js"
set scripts[16]=".\src\im\ui\ui.calls.js"
set scripts[17]=".\src\im\ui\ui.subscriptions.js"
set scripts[18]=".\src\im\ui\ui.views.js"
set scripts[19]=".\src\im\ui\ui.reading.js"
set length=20

cd.>.\release\jambukit.im.ui.js

set index=0
:loop4
if %index% equ %length% goto end4

for /f "usebackq delims== tokens=1-7" %%i in (`set scripts[%index%]`) do (
    echo %%j
    type %%j >> .\release\jambukit.im.ui.js
)
set /a index=%index% + 1

goto loop4
:end4

set scripts[0]=".\src\rtc\rtc.js"
set scripts[1]=".\src\rtc\rtc.constraints.js"
set scripts[2]=".\src\rtc\rtc.encodings.js"
set scripts[3]=".\src\rtc\rtc.stats.js"
set scripts[4]=".\src\rtc\rtc.audiometer.js"
set scripts[5]=".\src\rtc\rtc.beauty.js"
set scripts[6]=".\src\rtc\rtc.beauty.shader.js"
set scripts[7]=".\src\rtc\rtc.mixer.js"
set scripts[8]=".\src\rtc\rtc.audiomixer.js"
set scripts[9]=".\src\rtc\rtc.videomixer.js"
set scripts[10]=".\src\rtc\rtc.participation.js"
set scripts[11]=".\src\rtc\rtc.netstream.js"
set length=12

cd.>.\release\jambukit.rtc.js

set index=0
:loop5
if %index% equ %length% goto end5

for /f "usebackq delims== tokens=1-7" %%i in (`set scripts[%index%]`) do (
    echo %%j
    type %%j >> .\release\jambukit.rtc.js
)
set /a index=%index% + 1

goto loop5
:end5

set scripts[0]=".\src\rtc\ui\ui.js"
set scripts[1]=".\src\rtc\ui\components\components.js"
set scripts[2]=".\src\rtc\ui\components\components.button.js"
set scripts[3]=".\src\rtc\ui\components\components.toggle.js"
set scripts[4]=".\src\rtc\ui\components\components.label.js"
set scripts[5]=".\src\rtc\ui\components\components.panel.js"
set scripts[6]=".\src\rtc\ui\components\components.settings.js"
set scripts[7]=".\src\rtc\ui\ui.controlbar.js"
set scripts[8]=".\src\rtc\ui\ui.display.js"
set scripts[9]=".\src\rtc\ui\ui.dashboard.js"
set scripts[10]=".\src\rtc\ui\ui.poster.js"
set length=11

cd.>.\release\jambukit.rtc.ui.js

set index=0
:loop13
if %index% equ %length% goto end13

for /f "usebackq delims== tokens=1-7" %%i in (`set scripts[%index%]`) do (
    echo %%j
    type %%j >> .\release\jambukit.rtc.ui.js
)
set /a index=%index% + 1

goto loop13
:end13

set scripts[0]=".\src\famicom\famicom.js"
set length=1

cd.>.\release\jambukit.famicom.js

set index=0
:loop9
if %index% equ %length% goto end9

for /f "usebackq delims== tokens=1-7" %%i in (`set scripts[%index%]`) do (
    echo %%j
    type %%j >> .\release\jambukit.famicom.js
)
set /a index=%index% + 1

goto loop9
:end9

set scripts[0]=".\src\famicom\ui\ui.js"
set scripts[1]=".\src\famicom\ui\components\components.js"
set scripts[2]=".\src\famicom\ui\components\components.button.js"
set scripts[3]=".\src\famicom\ui\components\components.joystick.js"
set scripts[4]=".\src\famicom\ui\components\components.toggle.js"
set scripts[5]=".\src\famicom\ui\components\components.label.js"
set scripts[6]=".\src\famicom\ui\components\components.panel.js"
set scripts[7]=".\src\famicom\ui\components\components.settings.js"
set scripts[8]=".\src\famicom\ui\ui.display.js"
set scripts[9]=".\src\famicom\ui\ui.controlbar.js"
set scripts[10]=".\src\famicom\ui\ui.dashboard.js"
set length=11

cd.>.\release\jambukit.famicom.ui.js

set index=0
:loop10
if %index% equ %length% goto end10

for /f "usebackq delims== tokens=1-7" %%i in (`set scripts[%index%]`) do (
    echo %%j
    type %%j >> .\release\jambukit.famicom.ui.js
)
set /a index=%index% + 1

goto loop10
:end10

set scripts[0]=".\src\player\av\av.js"
set scripts[1]=".\src\player\av\codec\codec.js"
set scripts[2]=".\src\player\av\codec\codec.aac.js"
set scripts[3]=".\src\player\av\codec\codec.avc.js"
set scripts[4]=".\src\player\av\codec\codec.avc.sps.js"
set scripts[5]=".\src\player\av\codec\codec.avc.pps.js"
set scripts[6]=".\src\player\av\codec\codec.hevc.js"
set scripts[7]=".\src\player\av\codec\codec.opus.js"
set scripts[8]=".\src\player\av\format\format.js"
set scripts[9]=".\src\player\av\format\format.flv.js"
set scripts[10]=".\src\player\av\format\format.fmp4.js"
set scripts[11]=".\src\player\av\format\format.fmp4.samples.js"
set scripts[12]=".\src\player\av\av.mediabuffer.js"
set scripts[13]=".\src\player\av\av.yuv.js"
set scripts[14]=".\src\player\av\av.hevc.js"
set scripts[15]=".\src\player\module\module.js"
set scripts[16]=".\src\player\module\module.src.js"
set scripts[17]=".\src\player\module\module.flv.js"
set scripts[18]=".\src\player\module\module.fmp4.js"
set scripts[19]=".\src\player\module\module.rtc.js"
set scripts[20]=".\src\player\player.js"
set scripts[21]=".\src\player\player.model.js"
set scripts[22]=".\src\player\player.view.js"
set scripts[23]=".\src\player\player.controller.js"
set scripts[24]=".\src\player\player.program.js"
set scripts[25]=".\src\player\module\module.dash.js"

set length=26

cd.>.\release\jambukit.player.js

set index=0
:loop6
if %index% equ %length% goto end6

for /f "usebackq delims== tokens=1-7" %%i in (`set scripts[%index%]`) do (
    echo %%j
    type %%j >> .\release\jambukit.player.js
)
set /a index=%index% + 1

goto loop6
:end6

set scripts[0]=".\src\player\ui\ui.js"
set scripts[1]=".\src\player\ui\components\components.js"
set scripts[2]=".\src\player\ui\components\components.button.js"
set scripts[3]=".\src\player\ui\components\components.toggle.js"
set scripts[4]=".\src\player\ui\components\components.label.js"
set scripts[5]=".\src\player\ui\components\components.select.js"
set scripts[6]=".\src\player\ui\components\components.slider.js"
set scripts[7]=".\src\player\ui\components\components.panel.js"
set scripts[8]=".\src\player\ui\components\components.settings.js"
set scripts[9]=".\src\player\ui\ui.poster.js"
set scripts[10]=".\src\player\ui\ui.chat.js"
set scripts[11]=".\src\player\ui\ui.comments.js"
set scripts[12]=".\src\player\ui\ui.display.js"
set scripts[13]=".\src\player\ui\ui.ad.js"
set scripts[14]=".\src\player\ui\ui.logo.js"
set scripts[15]=".\src\player\ui\ui.controlbar.js"
set scripts[16]=".\src\player\ui\ui.contextmenu.js"
set scripts[17]=".\src\player\ui\ui.playlist.js"
set scripts[18]=".\src\player\ui\ui.dashboard.js"
set length=19

cd.>.\release\jambukit.player.ui.js

set index=0
:loop7
if %index% equ %length% goto end7

for /f "usebackq delims== tokens=1-7" %%i in (`set scripts[%index%]`) do (
    echo %%j
    type %%j >> .\release\jambukit.player.ui.js
)
set /a index=%index% + 1

goto loop7
:end7

set scripts[0]=".\release\jambukit.common.js"
set scripts[1]=".\release\jambukit.im.js"
set scripts[2]=".\release\jambukit.im.ui.js"
set scripts[3]=".\release\jambukit.rtc.js"
set scripts[4]=".\release\jambukit.rtc.ui.js"
set scripts[5]=".\release\jambukit.famicom.js"
set scripts[6]=".\release\jambukit.famicom.ui.js"
set scripts[7]=".\release\jambukit.player.js"
set scripts[8]=".\release\jambukit.player.ui.js"
set length=9

cd.>.\release\jambukit.js

set index=0
:loop8
if %index% equ %length% goto end8

for /f "usebackq delims== tokens=1-7" %%i in (`set scripts[%index%]`) do (
    echo %%j
    type %%j >> .\release\jambukit.js
)
set /a index=%index% + 1

goto loop8
:end8

terser .\\release\\jambukit.common.js -c -m --warn -o .\\release\\jambukit.common.min.js || exit /b 1
terser .\\release\\jambukit.im.js -c -m --warn -o .\\release\\jambukit.im.min.js || exit /b 1
terser .\\release\\jambukit.im.ui.js -c -m --warn -o .\\release\\jambukit.im.ui.min.js || exit /b 1
terser .\\release\\jambukit.rtc.js -c -m --warn -o .\\release\\jambukit.rtc.min.js || exit /b 1
terser .\\release\\jambukit.rtc.ui.js -c -m --warn -o .\\release\\jambukit.rtc.ui.min.js || exit /b 1
terser .\\release\\jambukit.famicom.js -c -m --warn -o .\\release\\jambukit.famicom.min.js || exit /b 1
terser .\\release\\jambukit.famicom.ui.js -c -m --warn -o .\\release\\jambukit.famicom.ui.min.js || exit /b 1
terser .\\release\\jambukit.player.js -c -m --warn -o .\\release\\jambukit.player.min.js || exit /b 1
terser .\\release\\jambukit.player.ui.js -c -m --warn -o .\\release\\jambukit.player.ui.min.js || exit /b 1
terser .\\release\\jambukit.js -c -m --warn -o .\\release\\jambukit.min.js || exit /b 1

del /q .\\release\\jambukit.common.js
del /q .\\release\\jambukit.im.js
del /q .\\release\\jambukit.im.ui.js
del /q .\\release\\jambukit.rtc.js
del /q .\\release\\jambukit.rtc.ui.js
del /q .\\release\\jambukit.famicom.js
del /q .\\release\\jambukit.famicom.ui.js
del /q .\\release\\jambukit.player.js
del /q .\\release\\jambukit.player.ui.js
