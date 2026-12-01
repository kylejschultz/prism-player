use tauri::AppHandle;

#[tauri::command]
pub async fn send_desktop_notification(
    app: AppHandle,
    title: String,
    body: String,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(move || macos::send(app, title, body))
            .await
            .map_err(|_| "The notification task could not finish.".to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        use tauri_plugin_notification::NotificationExt;
        app.notification()
            .builder()
            .title(title)
            .body(body)
            .show()
            .map_err(|error| error.to_string())
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSBundle, NSError, NSString, NSUUID};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNMutableNotificationContent, UNNotificationRequest,
        UNUserNotificationCenter,
    };
    use std::{sync::mpsc, time::Duration};
    use tauri::Manager;

    pub fn send(app: tauri::AppHandle, title: String, body: String) -> Result<(), String> {
        // UNUserNotificationCenter requires a real app bundle. Do not impersonate
        // Terminal or swizzle NSBundle in an unbundled development process.
        if NSBundle::mainBundle().bundleIdentifier().is_none() {
            return Err("macOS notifications require a packaged Prism app.".to_string());
        }
        // The legacy NSUserNotification API retained the old app artwork even
        // when the bundle and explicit icon were current. Let UserNotifications
        // resolve the icon from this app's unchanged bundle identity instead.
        let center = UNUserNotificationCenter::currentNotificationCenter();
        let (sender, receiver) = mpsc::channel();
        let permission = RcBlock::new(move |granted: Bool, error: *mut NSError| {
            let result = if error.is_null() {
                Ok(granted.as_bool())
            } else {
                Err("macOS could not check notification permission.".to_string())
            };
            let _ = sender.send(result);
        });
        center.requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert,
            &permission,
        );
        let granted = receiver
            .recv_timeout(Duration::from_secs(120))
            .map_err(|_| "Notification permission did not finish.".to_string())??;
        if !granted {
            return Ok(());
        }
        // Permission can finish after the user has returned to Prism.
        if app
            .get_webview_window("main")
            .is_some_and(|window| window.is_focused().unwrap_or(true))
        {
            return Ok(());
        }
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&title));
        content.setBody(&NSString::from_str(&body));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSUUID::UUID().UUIDString(),
            &content,
            None,
        );
        let (sender, receiver) = mpsc::channel();
        let completion = RcBlock::new(move |error: *mut NSError| {
            let _ = sender.send(error.is_null());
        });
        center.addNotificationRequest_withCompletionHandler(&request, Some(&completion));
        match receiver.recv_timeout(Duration::from_secs(10)) {
            Ok(true) => Ok(()),
            _ => Err("macOS could not deliver the notification.".to_string()),
        }
    }
}
