# Desktop notifications

Prism sends track-change and playback-error notifications while the app is in the background. Notifications are optional: denial or delivery errors never interrupt playback. Track changes share a two-second cooldown; error notifications use fifteen seconds.

macOS uses Apple's UserNotifications framework from the packaged app, with the existing bundle identifier and app icon. It requests alert permission through the system, respects denial, and checks window focus again after permission completes. Unbundled development processes do not impersonate Terminal. Notification authorization and submission run off the UI thread with bounded waits. No sound, badge, cache deletion or notification-history reset is requested.

Windows and Linux keep the Tauri notification plugin's delivery backend. The frontend invokes one native command for all desktop platforms.

For a macOS smoke test, launch a signed packaged build, start playback, switch to another app, and let the next track begin. Confirm that the banner shows Prism's current faceted/play icon, title and artist. Foreground playback should stay quiet. If macOS has notifications disabled, playback should continue normally. A development build is not a substitute for this packaged-app check.
