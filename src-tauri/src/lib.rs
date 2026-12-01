#[cfg(target_os = "linux")]
mod linux_credentials;
mod window_placement;
mod desktop_notifications;

use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
use keyring::Entry;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{Emitter, Manager, PhysicalPosition};
use tauri_plugin_window_state::StateFlags;

const DISCORD_CLIENT_ID: &str = "1537904664740364418";
const KEYRING_SERVICE: &str = "com.kylejschultz.prism-player";
const NAVIDROME_PASSWORD_ACCOUNT: &str = "navidrome-password";

fn navidrome_password_entry() -> Result<Entry, String> {
    Entry::new(KEYRING_SERVICE, NAVIDROME_PASSWORD_ACCOUNT).map_err(|error| error.to_string())
}

#[tauri::command]
fn get_navidrome_password() -> Result<Option<String>, String> {
    match navidrome_password_entry()?.get_password() {
        Ok(password) => Ok(Some(password)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
async fn set_navidrome_password(password: String) -> Result<(), String> {
    // The system keyring may show a create/unlock dialog. Keep the app responsive
    // while its blocking credential API waits for the user's response.
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "linux")]
        linux_credentials::ensure_default_collection()?;

        navidrome_password_entry()?
            .set_password(&password)
            .map_err(|error| format!("Could not save the Navidrome password securely. {error}"))
    })
    .await
    .map_err(|_| "Password storage could not finish. Please try connecting again.".to_string())?
}

#[tauri::command]
fn clear_navidrome_password() -> Result<(), String> {
    match navidrome_password_entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
fn get_native_architecture() -> &'static str {
    match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "x64",
        _ => "unknown",
    }
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiscordPresence {
    title: String,
    artist: String,
    station: Option<String>,
    playing: bool,
    started_at: Option<i64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DiscordPresenceStatus {
    state: &'static str,
    message: String,
}

#[derive(Default)]
struct DiscordPresenceClient {
    client: Mutex<Option<DiscordIpcClient>>,
}

#[tauri::command]
fn update_discord_presence(app: tauri::AppHandle, presence: DiscordPresence) {
    tauri::async_runtime::spawn_blocking(move || {
        let status = match publish_discord_presence(&app, presence) {
            Ok(()) => DiscordPresenceStatus {
                state: "connected",
                message: "Connected to Discord.".to_string(),
            },
            Err(error) => DiscordPresenceStatus {
                state: "unavailable",
                message: format!("Discord unavailable: {error}"),
            },
        };

        let _ = app.emit("discord-presence-status", status);
    });
}

fn publish_discord_presence(app: &tauri::AppHandle, presence: DiscordPresence) -> Result<(), String> {
    let state = app.state::<DiscordPresenceClient>();
    let mut client = state.client.lock().map_err(|_| "Discord IPC lock failed".to_string())?;
    if client.is_none() {
        let mut new_client = DiscordIpcClient::new(DISCORD_CLIENT_ID);
        new_client.connect().map_err(|error| error.to_string())?;
        *client = Some(new_client);
    }

    if client.as_mut().expect("Discord client is connected").set_activity(build_discord_activity(presence.clone())).is_err() {
        let mut replacement = DiscordIpcClient::new(DISCORD_CLIENT_ID);
        replacement.connect().map_err(|error| error.to_string())?;
        replacement.set_activity(build_discord_activity(presence)).map_err(|error| error.to_string())?;
        *client = Some(replacement);
    }

    Ok(())
}

fn build_discord_activity(presence: DiscordPresence) -> activity::Activity<'static> {
    let station = presence.station.filter(|station| !station.trim().is_empty());
    let title = presence.title;
    // Discord uses `details` for the compact activity line in the online list.
    // Include the artist there so it identifies the song without relying on the
    // expanded profile card's secondary line.
    let track_details = format!("{title} · {}", presence.artist);
    let details = if presence.playing {
        track_details
    } else {
        format!("Paused · {track_details}")
    };
    let mut activity = activity::Activity::new()
        .activity_type(activity::ActivityType::Listening)
        .status_display_type(activity::StatusDisplayType::Details)
        .details(details)
        .buttons(vec![
            activity::Button::new("Get Prism", "https://prismplayer.app"),
            activity::Button::new("Join the Discord", "https://discord.gg/hzeAqu7EwF"),
        ])
        .assets(
            activity::Assets::new()
                .large_image("prism-player")
                .large_text("Prism Player"),
        );

    if let Some(station) = station {
        activity = activity.state(format!("Live on {station}"));
    }

    if presence.playing {
        if let Some(started_at) = presence.started_at {
            activity = activity.timestamps(activity::Timestamps::new().start(started_at));
        }
    }

    activity
}

#[tauri::command]
fn clear_discord_presence(app: tauri::AppHandle) {
    tauri::async_runtime::spawn_blocking(move || clear_discord_presence_in_background(&app));
}

fn clear_discord_presence_in_background(app: &tauri::AppHandle) {
    let state = app.state::<DiscordPresenceClient>();
    let Ok(mut client) = state.client.lock() else {
        return;
    };

    if let Some(active_client) = client.as_mut() {
        if active_client.clear_activity().is_err() {
            *client = None;
        }
    }
}

/// Validate restored state after the window-state plugin has applied it and
/// before showing the window. Use work areas so the titlebar avoids system UI.
fn ensure_main_window_is_visible(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if window.is_fullscreen().unwrap_or(false) || window.is_maximized().unwrap_or(false) {
        return;
    }
    let (Ok(position), Ok(size), Ok(monitors)) = (
        window.outer_position(),
        window.outer_size(),
        window.available_monitors(),
    ) else {
        return;
    };
    let primary = window.primary_monitor().ok().flatten();
    let work_areas: Vec<_> = primary
        .iter()
        .chain(monitors.iter())
        .map(|monitor| {
            let area = monitor.work_area();
            window_placement::Bounds {
                x: area.position.x,
                y: area.position.y,
                width: area.size.width,
                height: area.size.height,
            }
        })
        .collect();
    let bounds = window_placement::Bounds {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    };
    if let Some((x, y)) = window_placement::corrected_position(bounds, &work_areas) {
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        // Keep the window hidden until Ready validates its restored placement.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE)
                .build(),
        )
        .setup(|_app| {
            #[cfg(target_os = "macos")]
            {
                let main_webview = _app
                    .get_webview_window("main")
                    .expect("main Prism webview should exist during setup");
                main_webview.with_webview(|webview| unsafe {
                    let view: &objc2_web_kit::WKWebView = &*webview.inner().cast();
                    // Prism converts completed trackpad wheel gestures into
                    // history navigation without letting WebKit drag the page.
                    view.setAllowsBackForwardNavigationGestures(false);
                })?;
            }

            Ok(())
        })
        .manage(DiscordPresenceClient::default())
        .invoke_handler(tauri::generate_handler![
            update_discord_presence,
            clear_discord_presence,
            get_navidrome_password,
            set_navidrome_password,
            clear_navidrome_password,
            get_native_architecture,
            desktop_notifications::send_desktop_notification
        ])
        .build(tauri::generate_context!())
        .expect("error while building Prism Player")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Ready) {
                ensure_main_window_is_visible(app);
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
        });
}
