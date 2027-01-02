//! Atlas for iPhone and Android.
//!
//! The app has one page of its own (mobile/app): the list of your PCs. When you open a PC, the same window shows
//! the page that PC offers to invited people (src/ui/member), so the app always fits the version on the PC.
//!
//!   - It opens private addresses only, and stays on the PC you chose (address.rs).
//!   - At home, a PC encrypts with a certificate of its own. Only the one it proved with your code is accepted (look.rs, own.rs).
//!   - A page from a PC can not call the app: only the app's own page has the permission (capabilities/main.json).
//!     It can ask to go back to the list, by opening `atlas-pcs:`, and on Android to switch notifications for itself,
//!     by opening `atlas-notify:on` or `atlas-notify:off`. MainActivity.kt decides about that.
//!   - On Android it can also ask to be spoken to, by opening `atlas-mic:on`. MainActivity.kt asks the person, and Ear.kt records. The
//!     web view itself gives no page the microphone there. On an iPhone the web view does, and asks the person each time a page wants it.
//!   - The sign-in is the cookie the PC sets. The app never reads it, except on Android to fetch a file from that PC, and to wait for its
//!     questions when notifications are on (Watch.kt).
mod address;
mod look;
mod own;
mod pins;
#[cfg(feature = "trial")]
mod trial;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::webview::{Color, NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse};
use tauri::{AppHandle, Manager, State, Url, WebviewUrl, WebviewWindowBuilder};

const WINDOW: &str = "main";
/// Where the app's own page is. Android can not use a scheme of its own for it.
const HOME: &str = if cfg!(any(target_os = "android", windows)) { "http://tauri.localhost/" } else { "tauri://localhost/" };

#[derive(Default)]
struct Now {
    /// The PC that is open, such as "100.101.102.103:47800".
    pc: Mutex<Option<String>>,
    /// The code that came with its link, to fill in once.
    code: Mutex<Option<String>>,
    started: AtomicBool,
}

impl Now {
    fn is_on(&self, url: &Url) -> bool {
        self.pc.lock().unwrap().as_deref().is_some_and(|pc| address::is_on(url, pc, pins::get(pc).is_some()))
    }
}

#[tauri::command]
fn read_address(text: &str) -> Option<address::Found> {
    address::find(text)
}

#[tauri::command]
fn tidy_code(text: &str) -> Option<String> {
    address::tidy_code(text)
}

#[tauri::command]
async fn look(pc: String, code: Option<String>) -> &'static str {
    let code = code.filter(|c| address::is_code(c));
    tauri::async_runtime::spawn_blocking(move || look::look(&pc, code.as_deref())).await.unwrap_or("silent")
}

#[tauri::command]
fn open_pc(app: AppHandle, now: State<'_, Now>, pc: String, code: Option<String>) -> Result<(), String> {
    address::exact(&pc).ok_or("That is not the address of a PC on a private network.")?;
    let own = pins::get(&pc);
    let url = Url::parse(&format!("{}://{pc}/", if own.is_some() { "https" } else { "http" })).map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    if let (Some(own), Some(w)) = (&own, app.get_webview_window(WINDOW)) {
        own::allow(&w, &pc, own);
    }
    *now.pc.lock().unwrap() = Some(pc);
    *now.code.lock().unwrap() = code.filter(|c| address::is_code(c));
    go(&app, url);
    Ok(())
}

/// A PC was taken off the list, so its certificate is not kept either.
#[tauri::command]
fn forget(app: AppHandle, pc: &str) {
    if address::exact(pc).is_some() {
        tell(&app, "atlasNotify", format!("gone {pc}"));
        tell(&app, "atlasMic", format!("gone {pc}"));
    }
    pins::put(pc, None);
}

/// Tells MainActivity.kt something about notifications or the microphone: atlasNotify() and atlasMic() there. Only Android has them.
#[cfg_attr(not(target_os = "android"), allow(unused_variables))]
fn tell(app: &AppHandle, whom: &'static str, what: String) {
    #[cfg(target_os = "android")]
    if let Some(w) = app.get_webview_window(WINDOW) {
        let _ = w.with_webview(move |view| {
            view.jni_handle().exec(move |env, activity, _| {
                let done = env
                    .new_string(&what)
                    .and_then(|s| env.call_method(activity, whom, "(Ljava/lang/String;)V", &[(&s).into()]).map(|_| ()));
                if done.is_err() {
                    // An error left standing would end the app at the next call.
                    let _ = env.exception_clear();
                }
            });
        });
    }
}

/// True once each time the app starts: then the PC used last opens by itself. Coming back to the list does not open it again.
#[tauri::command]
fn first_start(now: State<'_, Now>) -> bool {
    !now.started.swap(true, Ordering::Relaxed)
}

fn go(app: &AppHandle, url: Url) {
    if let Some(w) = app.get_webview_window(WINDOW) {
        let _ = w.navigate(url);
    }
}

/// May the window show this? Everything that is neither the app's own page nor the open PC is refused.
fn may_show(app: &AppHandle, url: &Url) -> bool {
    if url.scheme() == "atlas-pcs" {
        let app = app.clone();
        // Not from inside the question itself: the window waits for the answer.
        tauri::async_runtime::spawn(async move { go(&app, Url::parse(HOME).unwrap()) });
        return false;
    }
    if url.scheme() == "atlas-notify" {
        // Three words and no more. Which PC it is about is not for the page to say.
        if let what @ ("on" | "off" | "ask") = url.path() {
            let (app, what) = (app.clone(), what.to_owned());
            tauri::async_runtime::spawn(async move { tell(&app, "atlasNotify", what) });
        }
        return false;
    }
    if url.scheme() == "atlas-mic" {
        if let what @ ("on" | "off") = url.path() {
            let (app, what) = (app.clone(), what.to_owned());
            tauri::async_runtime::spawn(async move { tell(&app, "atlasMic", what) });
        }
        return false;
    }
    let home = Url::parse(HOME).unwrap();
    (url.scheme() == home.scheme() && url.host_str() == home.host_str() && url.port() == home.port()) || app.state::<Now>().is_on(url)
}

/// What a page may ask the web view itself for. Without this it would get the microphone unasked once the app has it, whosever PC it is from.
fn may_use(kind: PermissionKind) -> PermissionResponse {
    match kind {
        PermissionKind::Camera => PermissionResponse::Deny,
        PermissionKind::Microphone if cfg!(target_os = "android") => PermissionResponse::Deny,
        // The person is asked, with the address of the PC in the question.
        _ => PermissionResponse::Default,
    }
}

/// On iPhone a file is saved where the Files app shows it: "On My iPhone", Atlas. Android does this in MainActivity.kt.
fn may_save(app: &AppHandle, url: &Url, to: &mut std::path::PathBuf) -> bool {
    let from = match url.scheme() {
        "blob" => Url::parse(url.path()).ok(),
        _ => Some(url.clone()),
    };
    if !from.is_some_and(|u| app.state::<Now>().is_on(&u)) {
        return false;
    }
    let (Ok(dir), Some(name)) = (app.path().document_dir(), to.file_name()) else {
        return false;
    };
    let (dir, name) = (dir.clone(), std::path::PathBuf::from(name));
    let stem = name.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let end = name.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let free = (1..1000).map(|n| if n == 1 { dir.join(&name) } else { dir.join(format!("{stem} ({n}){end}")) }).find(|p| !p.exists());
    match free {
        Some(p) => {
            let _ = std::fs::create_dir_all(&dir);
            *to = p;
            true
        }
        None => false,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Now::default())
        .invoke_handler(tauri::generate_handler![read_address, tidy_code, look, open_pc, forget, first_start])
        .setup(|app| {
            pins::start(&app.path().app_data_dir()?);
            let asked = app.handle().clone();
            let builder = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html".into()))
                .background_color(Color(8, 13, 26, 255))
                .initialization_script(include_str!("on-pc.js"))
                .on_navigation(move |url| may_show(&asked, url))
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_permission_request(|_, kind| may_use(kind))
                .on_page_load(|window, page| {
                    let now = window.state::<Now>();
                    if !now.is_on(page.url()) {
                        return;
                    }
                    // As soon as the page begins, so that a slow page has the code too; and once more at the end,
                    // because Android may still show the page before this one at that moment.
                    let mut code = now.code.lock().unwrap();
                    if let Some(code) = code.as_deref() {
                        let _ = window.eval(format!("window.atlasCode?.({})", serde_json::json!(code)));
                    }
                    if page.event() == PageLoadEvent::Finished {
                        *code = None;
                    }
                })
                .on_download(|view, event| {
                    use tauri::webview::DownloadEvent;
                    match event {
                        DownloadEvent::Requested { url, destination } => {
                            return may_save(view.app_handle(), &url, destination);
                        }
                        DownloadEvent::Finished { success, .. } => {
                            let words = if success {
                                "Saved. You find it in the Files app, under Atlas."
                            } else {
                                "The file could not be saved. Try again."
                            };
                            let _ = view.eval(format!("window.atlasSay?.({})", serde_json::json!(words)));
                        }
                        _ => {}
                    }
                    true
                });
            #[cfg(desktop)]
            let builder = builder.title("Atlas").inner_size(412.0, 840.0);
            let _window = builder.build()?;
            #[cfg(target_os = "ios")]
            own::watch(&_window);
            #[cfg(feature = "trial")]
            trial::listen(_window);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Atlas could not start");
}
