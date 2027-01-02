//! The desktop shell of Orbyn Planner: a window around the web build.
//!
//! The page is the same app that runs in a browser. The shell may open the window, remember where
//! it was, give it a native menu and refuse to navigate anywhere but the app. Its commands open
//! web links, save files the person chooses, operate the main Windows title bar and run optional Assistant turns. The page can relay authenticated local connector jobs
//! through a mailbox. There are no plugins the page can reach. The page talks to the planner engine itself, as far as the content security policy in
//! `tauri.conf.json` allows; the shell contacts only the selected Assistant provider and local Engineering.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod connector;
mod editor;
mod forward;
mod owner;
mod reminders;

use forward::{Action, Rendezvous};
use std::sync::atomic::Ordering;
#[cfg(target_os = "macos")]
use tauri::TitleBarStyle;
use tauri::menu::{Menu, PredefinedMenuItem, Submenu};
use tauri::webview::{NewWindowResponse, WebviewWindowBuilder};
use tauri::{AppHandle, Manager, Runtime, WebviewUrl};
use tauri_plugin_dialog::DialogExt;
use url::Url;

const TITLE: &str = "Orbyn Planner";
const WIDTH: f64 = 1280.0;
const HEIGHT: f64 = 820.0;
const MIN_WIDTH: f64 = 900.0;
const MIN_HEIGHT: f64 = 600.0;
/// Keep the macOS traffic lights 16 px from the left and centred on the 44 px row.
/// Tao adds the Y offset to the button height when sizing the title bar.
#[cfg(target_os = "macos")]
const TRAFFIC_LIGHT_X: f64 = 16.0;
#[cfg(target_os = "macos")]
const TRAFFIC_LIGHT_Y: f64 = 20.0;
/// Where `npm run dev` serves the web app; `tauri.conf.json` has the same address.
const DEV_URL: &str = "http://localhost:5173";

/// Whether the window may show `url`: the app's own pages, and in a debug build the dev server.
/// Everything else, the engine included, is for the page to fetch, never to navigate to.
fn may_show(url: &Url, debug: bool) -> bool {
    match url.scheme() {
        // macOS and Linux serve the build from tauri://localhost.
        "tauri" => url.host_str() == Some("localhost"),
        // Windows and Android serve it from http(s)://tauri.localhost.
        "http" | "https" if url.host_str() == Some("tauri.localhost") => true,
        "http" if debug => {
            url.host_str() == Some("localhost")
                && url.port() == Some(5173)
                && url.username().is_empty()
        }
        "about" => url.as_str() == "about:blank",
        _ => false,
    }
}

/// Whether `url` may be handed to the system browser: a plain http or https address, nothing else.
fn is_web_link(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.has_host()
        && url.username().is_empty()
        && url.password().is_none()
}

/// The page's one command: open a link in the system browser. It refuses anything but http(s).
#[tauri::command]
fn open_link(url: String) -> Result<(), String> {
    let parsed = Url::parse(&url).map_err(|_| "not a web address".to_string())?;
    if !is_web_link(&parsed) {
        return Err("only http and https links open".to_string());
    }
    open::that_detached(parsed.as_str()).map_err(|e| e.to_string())
}

/// The largest export the page may hand over: far more than any planner holds, so a bug can't fill a disk.
const MAX_EXPORT_BYTES: usize = 64 * 1024 * 1024;

/// Whether `name` is a file name the page may suggest for a saved file: a plain `.json`, `.ics` or `.txt` name (an export, or recovery codes), no path.
fn export_name_ok(name: &str) -> bool {
    (name.ends_with(".json") || name.ends_with(".ics") || name.ends_with(".txt"))
        && name.len() <= 100
        && !name.starts_with('.')
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | ' '))
        && !windows_reserved(name)
}

/// Windows device names (CON, NUL, COM1 …), which it refuses as file names whatever the extension.
fn windows_reserved(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit()
            && stem.as_bytes()[3] != b'0')
}

/// The page's second command: save an export. The person always picks the place in the system's own save dialog (the page
/// can't choose a path); the answer is true when a file was written and false when they cancelled.
#[tauri::command]
async fn save_export(app: AppHandle, name: String, contents: String) -> Result<bool, String> {
    if !export_name_ok(&name) {
        return Err("not a name for an export".to_string());
    }
    if contents.len() > MAX_EXPORT_BYTES {
        return Err("too large to export".to_string());
    }
    let extension = if name.ends_with(".json") {
        "json"
    } else if name.ends_with(".txt") {
        "txt"
    } else {
        "ics"
    };
    let Some(chosen) = app
        .dialog()
        .file()
        .set_file_name(&name)
        .add_filter("Export", &[extension])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = chosen.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, contents).map_err(|e| e.to_string())?;
    Ok(true)
}

#[derive(Debug, PartialEq, Eq)]
enum DesktopAction {
    Ready,
    Fallback,
    State,
    Menu,
    Minimize,
    ToggleMaximize,
    Close,
    Drag,
}

fn validate_desktop_action(
    windows: bool,
    label: &str,
    action: &str,
) -> Result<DesktopAction, String> {
    if !windows || label != "main" {
        return Err("custom window controls are only available in the main Windows window".into());
    }
    match action {
        "ready" => Ok(DesktopAction::Ready),
        "fallback" => Ok(DesktopAction::Fallback),
        "state" => Ok(DesktopAction::State),
        "menu" => Ok(DesktopAction::Menu),
        "minimize" => Ok(DesktopAction::Minimize),
        "toggle_maximize" => Ok(DesktopAction::ToggleMaximize),
        "close" => Ok(DesktopAction::Close),
        "drag" => Ok(DesktopAction::Drag),
        _ => Err("unknown window action".into()),
    }
}

fn validate_menu_position(
    x: Option<f64>,
    y: Option<f64>,
    width: f64,
    height: f64,
) -> Result<tauri::LogicalPosition<f64>, String> {
    match (x, y) {
        (Some(x), Some(y))
            if x.is_finite()
                && y.is_finite()
                && width.is_finite()
                && height.is_finite()
                && width > 0.0
                && height > 0.0
                && x >= 0.0
                && y >= 0.0
                && x <= width
                && y <= height =>
        {
            Ok(tauri::LogicalPosition::new(x, y))
        }
        _ => Err("the menu position must be inside the main window".into()),
    }
}

/// The custom title bar operates only its own main Windows window. It takes no window label,
/// executable, path, menu contents or script from the page. Native decorations remain until `ready`.
#[tauri::command]
fn desktop_shell(
    window: tauri::WebviewWindow,
    action: String,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<bool, String> {
    let action = validate_desktop_action(cfg!(target_os = "windows"), window.label(), &action)?;
    if action != DesktopAction::Menu && (x.is_some() || y.is_some()) {
        return Err("only the menu accepts a position".into());
    }
    match action {
        DesktopAction::Ready => {
            window.hide_menu().map_err(|e| e.to_string())?;
            if let Err(error) = window.set_decorations(false) {
                // The page is mounted, but the native frame must remain usable if this step fails.
                let _ = window.show_menu();
                return Err(error.to_string());
            }
        }
        DesktopAction::Fallback => {
            window.set_decorations(true).map_err(|e| e.to_string())?;
            window.show_menu().map_err(|e| e.to_string())?;
        }
        DesktopAction::State => {}
        DesktopAction::Menu => {
            let menu = window
                .menu()
                .ok_or_else(|| "the window menu is unavailable".to_string())?;
            let size = window.inner_size().map_err(|e| e.to_string())?;
            let scale = window.scale_factor().map_err(|e| e.to_string())?;
            let position = validate_menu_position(
                x,
                y,
                f64::from(size.width) / scale,
                f64::from(size.height) / scale,
            )?;
            // The right-hand Menu button supplies its actual left edge and the header's bottom edge.
            window
                .popup_menu_at(&menu, position)
                .map_err(|e| e.to_string())?;
        }
        DesktopAction::Minimize => window.minimize().map_err(|e| e.to_string())?,
        DesktopAction::ToggleMaximize => {
            if window.is_maximized().map_err(|e| e.to_string())? {
                window.unmaximize().map_err(|e| e.to_string())?;
            } else {
                window.maximize().map_err(|e| e.to_string())?;
            }
        }
        DesktopAction::Close => {
            window.close().map_err(|e| e.to_string())?;
            return Ok(false);
        }
        DesktopAction::Drag => window.start_dragging().map_err(|e| e.to_string())?,
    }
    window.is_maximized().map_err(|e| e.to_string())
}

/// The page's own background, as CSS reports it ("rgb(246, 246, 246)"), so the window is the app's colour in the frames
/// before the page paints instead of white. The value comes from tokens.css; nothing is repeated here.
fn css_color(text: &str) -> Option<tauri::window::Color> {
    let body = text
        .trim()
        .strip_prefix("rgb(")
        .or_else(|| text.trim().strip_prefix("rgba("))?
        .strip_suffix(')')?;
    let mut parts = body.split(',').map(|part| part.trim().parse::<f32>());
    let red = parts.next()?.ok()?;
    let green = parts.next()?.ok()?;
    let blue = parts.next()?.ok()?;
    let alpha = parts.next().and_then(|value| value.ok()).unwrap_or(1.0);
    let byte = |value: f32| value.clamp(0.0, 255.0).round() as u8;
    Some(tauri::window::Color(
        byte(red),
        byte(green),
        byte(blue),
        byte(alpha * 255.0),
    ))
}

/// The page's third command: show the window. It is created hidden (`visible(false)` below) so the first thing on screen is
/// the splash `web/index.html` draws, never an empty window: the page calls this once its markup and stylesheet are parsed,
/// and the guard in `setup` shows the window anyway if it never does.
#[tauri::command]
fn show_window(window: tauri::WebviewWindow, background: Option<String>) -> Result<(), String> {
    // The frames between showing the window and the page's first paint are the window's own colour, not white.
    if let Some(color) = background.as_deref().and_then(css_color) {
        let _ = window.set_background_color(Some(color));
    }
    // A window restored maximized zooms into place when it is first shown; re-applying it while it is still hidden sets
    // the frame now, so the first frame on screen is already the size it stays.
    if window.is_maximized().unwrap_or(false) {
        let _ = window.maximize();
    }
    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
}

/// The standard menus: the app, Edit, View and Window. Editing and window items are the system's own,
/// so the shell has no handler for any of them.
fn menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let menu = Menu::new(app)?;

    #[cfg(target_os = "macos")]
    menu.append(&Submenu::with_items(
        app,
        TITLE,
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?)?;

    #[cfg(not(target_os = "macos"))]
    menu.append(&Submenu::with_items(
        app,
        "File",
        true,
        &[
            &PredefinedMenuItem::close_window(app, None)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?)?;

    menu.append(&Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?)?;

    menu.append(&Submenu::with_items(
        app,
        "View",
        true,
        &[&PredefinedMenuItem::fullscreen(app, None)?],
    )?)?;

    menu.append(&Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?)?;

    Ok(menu)
}

fn open_editor(app: &AppHandle, hosted: bool) -> tauri::Result<()> {
    let debug = cfg!(debug_assertions);
    if let Some(window) = app.get_webview_window("main") {
        window.show()?;
        window.unminimize()?;
        return window.set_focus();
    }
    // In development the window shows the dev server; otherwise the built app, which Tauri serves.
    let url = if debug {
        WebviewUrl::External(Url::parse(DEV_URL).expect("a valid dev URL"))
    } else {
        WebviewUrl::default()
    };
    let window = WebviewWindowBuilder::new(app, "main", url)
        .title(TITLE)
        .inner_size(WIDTH, HEIGHT)
        .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
        .on_page_load(|window, payload| {
            // A new document cannot hear the old one's answer.
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                window.state::<assistant::Engine>().cancel_page();
            }
            // A reload can fail before JavaScript mounts. Each new document starts with
            // a working system frame; only its mounted custom title bar can hide it again.
            if cfg!(target_os = "windows")
                && matches!(payload.event(), tauri::webview::PageLoadEvent::Started)
            {
                if let Err(error) = window.set_decorations(true) {
                    eprintln!("restore window frame for page load: {error}");
                }
                if let Err(error) = window.show_menu() {
                    eprintln!("restore window menu for page load: {error}");
                }
            }
        })
        // Hidden until the page shows it, so a launch never flashes an empty window first (see `show_window`).
        .visible(false)
        .on_navigation(move |url| {
            may_show(url, debug)
                && (!hosted
                    || !matches!(
                        url.path(),
                        "/cancel-deletion" | "/delete-unused" | "/owner.html"
                    ))
        })
        // A link that wants a new window gets none: the shell opens no other windows.
        .on_new_window(|_, _| NewWindowResponse::Deny);
    // macOS: the page draws up to the top edge and the traffic lights sit over it (Components `window-title-row`):
    // 16 px from the left edge, centred on the 44 px row. The page marks the draggable parts of the row.
    #[cfg(target_os = "macos")]
    let window = window
        .title_bar_style(TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(
            TRAFFIC_LIGHT_X,
            TRAFFIC_LIGHT_Y,
        ));
    let window = if hosted {
        window.initialization_script(
            "Object.defineProperty(window,'__PLANNER_HOSTED__',{value:true})",
        )
    } else {
        window
    };
    let editor = window.build()?;
    if hosted {
        let app = app.clone();
        editor.on_window_event(move |event| {
            let mailbox = app.state::<connector::Mailbox>();
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    mailbox.editor.closing.store(true, Ordering::Release);
                }
                tauri::WindowEvent::Destroyed => mailbox.editor.invalidate(),
                _ => {}
            }
        });
    }
    // The window starts hidden and the page shows it. A page that never asks (a failed load, a script the policy
    // refused) still gets a window: it is shown after this long anyway, so the app is never invisible.
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(3));
        if let Some(window) = handle.get_webview_window("main") {
            let _ = window.show();
        }
    });

    Ok(())
}

fn supervise(handle: AppHandle, mut forward: Rendezvous, login: bool) {
    std::thread::spawn(move || {
        let mut lifecycle = editor::Lifecycle::new();
        if login {
            lifecycle.background();
        }
        #[cfg(feature = "owner-package")]
        let mut heartbeat = None;
        loop {
            std::thread::sleep(std::time::Duration::from_millis(200));
            let mailbox = handle.state::<connector::Mailbox>();
            let now = std::time::Instant::now();
            mailbox.watch.supervise(now);
            if mailbox.watch.expired(now) {
                handle.exit(1);
                break;
            }
            #[cfg(feature = "owner-package")]
            if heartbeat.is_none_or(|previous| {
                now.saturating_duration_since(previous) >= std::time::Duration::from_secs(4)
            }) {
                forward.health(mailbox.health());
                heartbeat = Some(now);
            }
            let Ok(request) = forward.poll() else {
                handle.exit(1);
                break;
            };
            let window = handle.get_webview_window("main");
            use editor::Step;
            let result = match lifecycle.tick(&mailbox.editor, request, window.is_some()) {
                Step::Wait => continue,
                Step::Exit => {
                    // After editor release let the owner finish its current command,
                    // drain local persistence and withdraw native notifications.
                    if mailbox.editor.ready.load(Ordering::Acquire) {
                        mailbox.stopping.store(true, Ordering::Release);
                        continue;
                    }
                    handle.exit(0);
                    break;
                }
                Step::Destroy => window.expect("editor was present").destroy(),
                // Synchronous WebView2 creation inside event handlers can deadlock.
                Step::Open => open_editor(&handle, true),
            };
            if result.is_err() {
                handle.exit(1);
                break;
            }
        }
    });
}

#[cfg(feature = "owner-package")]
fn registered() -> bool {
    std::env::current_exe()
        .is_ok_and(|exe| planner_bridge::package::login_enabled(&exe) == Ok(true))
}

fn main() {
    #[cfg(feature = "owner-package")]
    let login = {
        use planner_bridge::package;
        let marker = concat!(
            "ORB-PAIR[owner:planner-owner/1/bridge/1/mcp/2025-06-18/",
            env!("CARGO_PKG_VERSION"),
            "]"
        );
        if package::peer(true, marker).is_err() {
            std::process::exit(2);
        }
        let args: Vec<_> = std::env::args_os().skip(1).collect();
        if args
            .iter()
            .any(|arg| arg.to_string_lossy().starts_with("--planner-login"))
        {
            if args.len() != 1
                || args[0] != std::ffi::OsString::from(package::login_arg())
                || !registered()
            {
                std::process::exit(2);
            }
            true
        } else {
            false
        }
    };
    #[cfg(not(feature = "owner-package"))]
    let login = {
        if std::env::args_os()
            .skip(1)
            .any(|arg| arg.to_string_lossy().starts_with("--planner-login"))
        {
            std::process::exit(2);
        }
        false
    };
    let debug = cfg!(debug_assertions);
    let account = std::env::args_os()
        .skip(1)
        .any(|arg| arg == "--planner-account");
    #[cfg(feature = "owner-package")]
    let opted_in = registered();
    #[cfg(not(feature = "owner-package"))]
    let opted_in = false;
    let requested = login
        || opted_in
        || account
        || std::env::args_os()
            .skip(1)
            .any(|arg| arg == "--planner-owner-probe" || arg == "--planner-owner");
    let disable = std::env::args_os()
        .skip(1)
        .any(|arg| arg == "--disable-planner-owner");
    let Ok(mode) = owner::Mode::select(requested, cfg!(feature = "persistent-owner")) else {
        std::process::exit(2);
    };
    tauri::Builder::default()
        // Remembers the window's size, position and whether it is maximised between runs.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_denylist(&[owner::LABEL])
                .build(),
        )
        // Used by `save_export` only: the plugin's own commands are not in any capability, so the page cannot reach them.
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            open_link,
            save_export,
            desktop_shell,
            show_window,
            connector::planner_bridge,
            engineering::engineering_connect,
            engineering::engineering_snapshot,
            engineering::engineering_disconnect,
            assistant::assistant_status,
            assistant::assistant_connect,
            assistant::assistant_models,
            assistant::assistant_choose_model,
            assistant::assistant_disconnect,
            assistant::assistant_send,
            assistant::assistant_tool_result,
            assistant::assistant_stop
        ])
        .menu(menu)
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.state::<assistant::Engine>().cancel_page();
            }
        })
        .setup(move |app| {
            app.manage(assistant::Engine::system(app.path().app_config_dir()?));
            // Acquire before either runtime opens a profile or listens for bridge calls.
            let root = app.path().app_local_data_dir()?;
            let lease = match mode.acquire(&root) {
                Err(e) if login && e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::process::exit(0)
                }
                Ok(_) if disable => std::process::exit(0),
                Ok(file) => file,
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    let action = if disable {
                        Action::Disable
                    } else if account {
                        Action::Account
                    } else {
                        Action::Show
                    };
                    std::process::exit(if Rendezvous::forward(&root, action).is_ok() {
                        0
                    } else {
                        1
                    });
                }
                Err(error) => return Err(error.into()),
            };
            if !app.manage(lease) {
                return Err("Planner process lease already registered".into());
            }
            #[cfg(feature = "owner-package")]
            if login && !registered() {
                std::process::exit(2);
            }
            app.manage(connector::start(mode, login, root.clone()));
            if mode == owner::Mode::Persistent {
                let url = if debug {
                    WebviewUrl::External(Url::parse(DEV_URL)?.join("owner.html")?)
                } else {
                    WebviewUrl::App("owner.html".into())
                };
                app.state::<connector::Mailbox>()
                    .editor
                    .account
                    .store(account, Ordering::Release);
                let runtime = WebviewWindowBuilder::new(app, owner::LABEL, url)
                    .title(TITLE)
                    .inner_size(WIDTH, HEIGHT)
                    .visible(false)
                    .skip_taskbar(true)
                    .focused(false)
                    .on_navigation(move |url| may_show(url, debug) && url.path() == "/owner.html")
                    .on_new_window(|_, _| NewWindowResponse::Deny)
                    .build()?;
                let prompt = runtime.clone();
                runtime.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = prompt.hide();
                    }
                });
                supervise(app.handle().clone(), Rendezvous::start(&root)?, login);
                return Ok(());
            }
            open_editor(app.handle(), false)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("build Orbyn Planner")
        .run(|_app, _event| {
            // Finder and Dock activations may not start another process.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                _app.state::<connector::Mailbox>()
                    .editor
                    .reopen
                    .store(true, Ordering::Release);
            }
        });
}

mod assistant;
#[cfg(test)]
mod desktop_shell_tests;
mod engineering;

#[cfg(test)]
mod tests {
    use super::*;

    fn allowed(url: &str, debug: bool) -> bool {
        may_show(&Url::parse(url).expect("url"), debug)
    }

    #[test]
    fn the_apps_own_pages_are_shown() {
        assert!(allowed("tauri://localhost/", false));
        assert!(allowed("tauri://localhost/tasks", false));
        assert!(allowed("http://tauri.localhost/today", false));
        assert!(allowed("https://tauri.localhost/", false));
        assert!(allowed("about:blank", false));
    }

    #[test]
    fn nothing_remote_is_shown_not_even_the_engine() {
        for url in [
            "https://example.com/",
            "http://localhost:8080/health",
            "http://127.0.0.1:8080/",
            "tauri://evil.example/",
            "http://tauri.localhost.evil.example/",
            "https://tauri.localhost.evil.example/",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,hi",
            "about:srcdoc",
        ] {
            assert!(!allowed(url, false), "{url}");
            assert!(!allowed(url, true), "{url}");
        }
    }

    #[test]
    fn only_web_links_open_outside() {
        let ok = |u: &str| is_web_link(&Url::parse(u).expect("url"));
        assert!(ok("https://example.com/a?b=1"));
        assert!(ok("http://example.com/"));
        for bad in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,hi",
            "ftp://example.com/",
            "tauri://localhost/",
            "mailto:a@b.c",
            "https://user:pw@example.com/",
        ] {
            if let Ok(u) = Url::parse(bad) {
                assert!(!is_web_link(&u), "{bad}");
            }
        }
        assert!(open_link("javascript:alert(1)".into()).is_err());
        assert!(open_link("not a url".into()).is_err());
    }

    #[test]
    fn only_plain_json_and_ics_names_are_saved() {
        for ok in [
            "orbyn-planner-2026-11-07.json",
            "orbyn-planner-2026-11-07.ics",
            "My planner.json",
            "COM0.json",
            "CONSOLE.json",
        ] {
            assert!(export_name_ok(ok), "{ok}");
        }
        for bad in [
            "",
            ".json",
            "a.exe",
            "../a.json",
            "a/b.json",
            "a\\b.ics",
            "a.json.exe",
            "a\n.json",
            "CON.json",
            "nul.ics",
            "Com1.json",
            "LPT9.ics",
            &format!("{}.json", "x".repeat(100)),
        ] {
            assert!(!export_name_ok(bad), "{bad:?}");
        }
    }

    #[test]
    fn only_a_debug_build_shows_the_dev_server() {
        assert!(allowed("http://localhost:5173/", true));
        assert!(!allowed("http://localhost:5173/", false));
        assert!(!allowed("http://localhost:5174/", true));
        assert!(!allowed("http://localhost.evil.example:5173/", true));
        assert!(!allowed("https://localhost:5173/", true));
    }
}
