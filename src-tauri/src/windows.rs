//! Native per-monitor docking. Coordinates are physical pixels; saved widths are DIPs.
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use serde::{Deserialize, Serialize};
use std::{
    ffi::c_void,
    mem::size_of,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{Manager, WebviewWindow};

type Handle = *mut c_void;
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}
#[repr(C)]
struct MonitorInfo {
    size: u32,
    monitor: Rect,
    work: Rect,
    flags: u32,
    device: [u16; 32],
}
#[link(name = "user32")]
extern "system" {
    fn GetMonitorInfoW(monitor: Handle, info: *mut MonitorInfo) -> i32;
    fn MonitorFromWindow(hwnd: Handle, flags: u32) -> Handle;
    fn EnumDisplayMonitors(
        dc: Handle,
        clip: *const Rect,
        callback: unsafe extern "system" fn(Handle, Handle, *mut Rect, isize) -> i32,
        data: isize,
    ) -> i32;
    fn SetWindowPos(hwnd: Handle, after: Handle, x: i32, y: i32, w: i32, h: i32, flags: u32)
        -> i32;
    fn GetWindowRect(hwnd: Handle, rect: *mut Rect) -> i32;
    fn GetAsyncKeyState(key: i32) -> i16;
}
#[link(name = "shcore")]
extern "system" {
    fn GetDpiForMonitor(monitor: Handle, kind: i32, x: *mut u32, y: *mut u32) -> i32;
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
struct Settings {
    monitor: String,
    vertical: bool,
    top: bool,
    right: bool,
    width: f64,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            monitor: String::new(),
            vertical: false,
            top: false,
            right: false,
            width: 0.0,
        }
    }
}
struct DockState {
    settings: Settings,
    last: Rect,
}
static GENERATION: AtomicU64 = AtomicU64::new(0);
static PENDING: AtomicBool = AtomicBool::new(false);

fn hwnd(window: &WebviewWindow) -> Option<Handle> {
    match window.window_handle().ok()?.as_raw() {
        RawWindowHandle::Win32(h) => Some(h.hwnd.get() as Handle),
        _ => None,
    }
}
fn settings_path(window: &WebviewWindow) -> Option<PathBuf> {
    Some(super::data_directory(window.app_handle())?.join("windows-dock.json"))
}
fn monitor_info(monitor: Handle) -> Option<MonitorInfo> {
    let mut info = MonitorInfo {
        size: size_of::<MonitorInfo>() as u32,
        monitor: Rect::default(),
        work: Rect::default(),
        flags: 0,
        device: [0; 32],
    };
    (unsafe { GetMonitorInfoW(monitor, &mut info) } != 0).then_some(info)
}
fn device_name(info: &MonitorInfo) -> String {
    String::from_utf16_lossy(&info.device[..info.device.iter().position(|c| *c == 0).unwrap_or(32)])
}
unsafe extern "system" fn enum_monitor(
    monitor: Handle,
    _: Handle,
    _: *mut Rect,
    data: isize,
) -> i32 {
    (*(data as *mut Vec<isize>)).push(monitor as isize);
    1
}
fn saved_monitor(name: &str) -> Option<Handle> {
    let mut monitors = Vec::<isize>::new();
    unsafe {
        EnumDisplayMonitors(
            std::ptr::null_mut(),
            std::ptr::null(),
            enum_monitor,
            &mut monitors as *mut _ as isize,
        );
    }
    monitors
        .into_iter()
        .map(|m| m as Handle)
        .find(|m| monitor_info(*m).is_some_and(|info| device_name(&info) == name))
}
fn geometry(work: Rect, scale: f64, settings: &Settings) -> Rect {
    let width = work.right - work.left;
    let height = work.bottom - work.top;
    if settings.vertical {
        let desired = if settings.width.is_finite() && settings.width > 0.0 {
            settings.width * scale
        } else {
            width as f64 / 2.0
        };
        let w =
            (desired.round() as i32).clamp((300.0 * scale).round().min(width as f64) as i32, width);
        let x = if settings.right {
            work.right - w
        } else {
            work.left
        };
        Rect {
            left: x,
            right: x + w,
            top: work.top,
            bottom: work.bottom,
        }
    } else {
        let h = (super::BAR_HEIGHT * scale).round().min(height as f64) as i32;
        let y = if settings.top {
            work.top
        } else {
            work.bottom - h
        };
        Rect {
            left: work.left,
            right: work.right,
            top: y,
            bottom: y + h,
        }
    }
}
pub fn lower(window: &WebviewWindow) {
    if let Some(hwnd) = hwnd(window) {
        unsafe {
            SetWindowPos(hwnd, 1usize as Handle, 0, 0, 0, 0, 0x0013);
        }
    }
}
fn dock(window: &WebviewWindow, restore: bool, dragged: bool) {
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    let Some(hwnd) = hwnd(window) else { return };
    let state = window.state::<Mutex<DockState>>();
    let Ok(mut state) = state.lock() else { return };
    let monitor = if restore {
        saved_monitor(&state.settings.monitor)
    } else {
        None
    }
    .unwrap_or_else(|| unsafe { MonitorFromWindow(hwnd, 2) });
    let Some(info) = monitor_info(monitor) else {
        return;
    };
    if info.work.right <= info.work.left || info.work.bottom <= info.work.top {
        return;
    }
    let mut dx = 96;
    let mut dy = 96;
    let scale = if unsafe { GetDpiForMonitor(monitor, 0, &mut dx, &mut dy) } >= 0 {
        dx as f64 / 96.0
    } else {
        window.scale_factor().unwrap_or(1.0)
    };
    let mut current = Rect::default();
    unsafe {
        GetWindowRect(hwnd, &mut current);
    }
    if dragged {
        if state.settings.vertical {
            state.settings.right = (current.left as i64 + current.right as i64)
                > (info.work.left as i64 + info.work.right as i64);
            if current.right - current.left != state.last.right - state.last.left {
                state.settings.width = (current.right - current.left) as f64 / scale;
            }
        } else {
            state.settings.top = (current.top as i64 + current.bottom as i64)
                < (info.work.top as i64 + info.work.bottom as i64);
        }
    }
    state.settings.monitor = device_name(&info);
    let target = geometry(info.work, scale, &state.settings);
    state.last = target;
    let settings = state.settings.clone();
    // Release the lock before SetWindowPos, which can synchronously emit window events.
    drop(state);
    if target != current {
        unsafe {
            SetWindowPos(
                hwnd,
                1usize as Handle,
                target.left,
                target.top,
                target.right - target.left,
                target.bottom - target.top,
                0x0010,
            );
        }
    }
    if let Some(path) = settings_path(window) {
        if let Ok(raw) = serde_json::to_string_pretty(&settings) {
            let _ = std::fs::write(path, raw);
        }
    }
    let _ = window.eval(&format!(
        "document.documentElement.dataset.hEdge='{}';document.documentElement.dataset.vEdge='{}'",
        if settings.top { "top" } else { "bottom" },
        if settings.right { "right" } else { "left" }
    ));
}
fn schedule(window: WebviewWindow) {
    GENERATION.fetch_add(1, Ordering::SeqCst);
    if PENDING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        loop {
            let generation = GENERATION.load(Ordering::SeqCst);
            std::thread::sleep(Duration::from_millis(250));
            // Never pull a window away from an active drag/resize gesture.
            if generation != GENERATION.load(Ordering::SeqCst) || unsafe { GetAsyncKeyState(1) } < 0
            {
                continue;
            }
            PENDING.store(false, Ordering::SeqCst);
            let w = window.clone();
            let _ = window.run_on_main_thread(move || dock(&w, false, true));
            break;
        }
    });
}
pub fn set_orientation(window: &WebviewWindow, vertical: bool) {
    if let Ok(mut state) = window.state::<Mutex<DockState>>().lock() {
        state.settings.vertical = vertical;
    }
    dock(window, true, false);
}
pub fn reset(window: &WebviewWindow) {
    if let Ok(mut state) = window.state::<Mutex<DockState>>().lock() {
        state.settings = Settings::default();
    }
    let _ = window.eval("window.__gittySetOrientation?.('h')");
    dock(window, false, false);
    let _ = window.show();
}
pub fn setup(window: &WebviewWindow) {
    let settings = settings_path(window)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    window.app_handle().manage(Mutex::new(DockState {
        settings,
        last: Rect::default(),
    }));
    // Native acrylic is optional: use a readable opaque fallback when unavailable.
    if window_vibrancy::apply_acrylic(window, Some((18, 18, 18, 160))).is_err() {
        let _ = window.set_background_color(Some(tauri::window::Color(30, 30, 27, 255)));
    }
    dock(window, true, false);
    let _ = window.show();
    lower(window);
    let w = window.clone();
    window.on_window_event(move |event| match event {
        tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
            let Some(hwnd) = hwnd(&w) else { return };
            let mut rect = Rect::default();
            unsafe {
                GetWindowRect(hwnd, &mut rect);
            }
            let changed = w
                .state::<Mutex<DockState>>()
                .lock()
                .map(|s| s.last != rect)
                .unwrap_or(false);
            if changed {
                schedule(w.clone());
            }
        }
        tauri::WindowEvent::ScaleFactorChanged { .. } => schedule(w.clone()),
        tauri::WindowEvent::Focused(false) => lower(&w),
        tauri::WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let _ = w.hide();
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn secondary_monitor_and_taskbar() {
        let work = Rect {
            left: -1920,
            top: 0,
            right: 0,
            bottom: 1040,
        };
        assert_eq!(
            geometry(work, 1.0, &Settings::default()),
            Rect {
                left: -1920,
                top: 725,
                right: 0,
                bottom: 1040
            }
        );
    }
    #[test]
    fn vertical_half_screen_and_dpi_clamp() {
        let work = Rect {
            left: 0,
            top: 40,
            right: 2560,
            bottom: 1440,
        };
        let mut s = Settings {
            vertical: true,
            right: true,
            ..Default::default()
        };
        assert_eq!(geometry(work, 1.5, &s).left, 1280);
        s.width = 10.0;
        assert_eq!(geometry(work, 1.5, &s).left, 2110);
        s.width = 99999.0;
        assert_eq!(geometry(work, 1.5, &s), work);
    }
    #[test]
    fn small_monitor_and_top_edge() {
        let work = Rect {
            left: 100,
            top: -400,
            right: 350,
            bottom: -200,
        };
        let s = Settings {
            top: true,
            ..Default::default()
        };
        assert_eq!(geometry(work, 2.0, &s), work);
    }
}
