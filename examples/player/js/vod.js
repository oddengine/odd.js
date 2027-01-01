// Load JambuKit.common (or src/utils/utils.vod.js after JambuKit.Web) before using this
// module. The host supplies the asset returned by its backend, a short-lived
// credential provider and a progress callback. Keep identity fields unchanged.
function transferOptions(asset, getCredential, onprogress) {
    return {
        identity: asset.identity,
        credentials: ({ operation, exclude, signal }) =>
            getCredential(asset.id, { operation, exclude }, signal),
        onprogress,
    };
}

export function uploader(asset, getCredential, onprogress) {
    const upload = new JambuKit.VOD.Upload(transferOptions(asset, getCredential, onprogress));
    return {
        // Resume by passing the same File again. The SDK verifies the committed
        // parts against its contents. A matching file name alone is insufficient.
        async start(file, completeAsset) {
            await upload.start(file);
            // Uploaded bytes still require the backend's completion decision.
            return completeAsset(asset.id, asset.revision);
        },
        pause: () => upload.pause(),
    };
}

export function downloader(asset, getCredential, onprogress) {
    const download = new JambuKit.VOD.Download({
        ...transferOptions(asset, getCredential, onprogress),
        recordingRoot: asset.recordingRoot,
    });
    let handle, checkpoint;

    return {
        // Invoke from a click to obtain the save handle, then reuse this instance
        // to resume. Only closed writes count as a checkpoint, never progress.
        async save() {
            if (!handle) {
                handle = await window.showSaveFilePicker({ suggestedName: asset.name });
            }
            try {
                checkpoint = await download.start(handle, checkpoint);
                return checkpoint;
            } catch (error) {
                if (error.checkpoint) {
                    checkpoint = error.checkpoint;
                }
                throw error;
            }
        },
        pause: () => download.pause(),
        // Without a file picker, hand the short-lived URL to the browser.
        // Never persist or log it. Saving a manifest alone omits its segments.
        async url(signal = new AbortController().signal) {
            await download.prepare(signal);
            return download.url();
        },
    };
}
