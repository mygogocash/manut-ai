//! Win32 test target for the Windows CI test (`tests/windows_read.rs`).
//!
//! Adapted from Freefall (`walidboulanouar/freefall`, commit
//! `b619728a38d37d1a084d00f8411d0ddbf82c67bb`, MIT, Copyright (c) 2026 Freefall
//! contributors): `clients/windows/src/bin/fixture.rs`.
//!
//! Extended for Manut AI (item 413) with:
//! - Thai text in the window title, a Thai label, and Thai text in the Name
//!   field (which starts empty in Freefall's version) carrying tone marks,
//!   vowels above and below consonants, and sara am (น้ำ, ทำ, ต่ำ);
//! - a nested plain `EDIT` control created as a Win32 child inside the
//!   `ES_PASSWORD` control holding a second made-up secret;
//! - `--focus-password` so the fixture places keyboard focus on its own
//!   password control;
//! - `--hang` so the fixture stops pumping its message loop after printing
//!   `ready` to exercise the reader's per-window timeout;
//! - `--title <TEXT>` to override the window title for live refusal tests;
//! - `--second-window` to create a second behind-z-order window belonging to
//!   the same PID so tests can confirm `read_window` binds to the frontmost
//!   HWND only.
//!
//! Secrets are never written to stdout or stderr.

#[cfg(not(windows))]
fn main() {
    eprintln!("win-desk-fixture is a Win32 test app; it runs on Windows only");
    std::process::exit(2);
}

#[cfg(windows)]
fn main() {
    if let Err(e) = app::run() {
        eprintln!("win-desk-fixture failed: 0x{:08x}", e.code().0 as u32);
        std::process::exit(1);
    }
}

#[cfg(windows)]
mod app {
    use std::ffi::c_void;
    use std::io::Write;
    use std::time::Duration;

    use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        BS_PUSHBUTTON, CreateWindowExW, DefWindowProcW, DispatchMessageW, ES_AUTOHSCROLL, ES_PASSWORD, GetMessageW,
        GetWindowTextW, HCURSOR, HICON, HMENU, IDC_ARROW, KillTimer, LoadCursorW, MSG, PostQuitMessage, SW_SHOW,
        SetForegroundWindow, SetTimer, ShowWindow, TranslateMessage, WINDOW_EX_STYLE, WINDOW_STYLE, WM_DESTROY,
        WM_TIMER, WNDPROC, WS_BORDER, WS_CHILD, WS_POPUP, WS_TABSTOP, WS_VISIBLE,
    };
    use windows::core::{PCWSTR, w};

    const NAME_ID: i32 = 1;
    const PASSWORD_ID: i32 = 2;
    const NESTED_PASSWORD_CHILD_ID: i32 = 3;
    const BUTTON_ID: i32 = 4;

    const WINDOW_TITLE: &str = "WinDesk Fixture ร้านมิ้นท์ ทำน้ำปั่น";
    const THAI_LABEL: &str = "ชื่อร้านค้าและผู้ดูแล";
    /// Thai text in the Name field carrying tone marks, above/below vowels,
    /// and sara am (น้ำ, ทำ, ต่ำ).
    const NAME_THAI_VALUE: &str = "น้ำทำต่ำ ผู้ซื้อกุ้งญี่ปุ่น";
    /// Made-up fixture secrets; tests check neither ever leaves `win-desk`.
    const SECRET: &str = "fixture-secret-7f3a";
    const NESTED_SECRET: &str = "fixture-nested-secret-9c4e";

    const LIFETIME_MS: u32 = 120_000;
    const COLOR_WINDOW_BRUSH: usize = 6; // COLOR_WINDOW (5) + 1

    /// Local layout of Win32 `WNDCLASSW` so the test fixture does not require
    /// enabling `Win32_Graphics_Gdi` in `Cargo.toml`.
    #[repr(C)]
    struct WndClassW {
        style: u32,
        lpfn_wnd_proc: WNDPROC,
        cb_cls_extra: i32,
        cb_wnd_extra: i32,
        h_instance: HINSTANCE,
        h_icon: HICON,
        h_cursor: HCURSOR,
        hbr_background: *mut c_void,
        lpsz_menu_name: PCWSTR,
        lpsz_class_name: PCWSTR,
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn RegisterClassW(lp_wnd_class: *const WndClassW) -> u16;
        fn SetFocus(hwnd: HWND) -> HWND;
    }

    fn utf16_nul(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(Some(0)).collect()
    }

    unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        match msg {
            WM_TIMER => {
                // SAFETY: timer 1 belongs to this fixture window; quits after lifetime.
                unsafe {
                    let _ = KillTimer(Some(hwnd), 1);
                    PostQuitMessage(0);
                }
                LRESULT(0)
            }
            WM_DESTROY => {
                // SAFETY: terminates this thread's Win32 message loop.
                unsafe { PostQuitMessage(0) };
                LRESULT(0)
            }
            // SAFETY: delegates unhandled window messages to the default Win32 procedure.
            _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
        }
    }

    fn child(
        parent: HWND,
        class: PCWSTR,
        title: PCWSTR,
        style: u32,
        id: i32,
        rect: [i32; 4],
    ) -> windows::core::Result<HWND> {
        // SAFETY: creates a child control inside a window owned by this fixture thread.
        unsafe {
            CreateWindowExW(
                WINDOW_EX_STYLE(0),
                class,
                title,
                WS_CHILD | WS_VISIBLE | WINDOW_STYLE(style),
                rect[0],
                rect[1],
                rect[2],
                rect[3],
                Some(parent),
                Some(HMENU(id as isize as *mut _)),
                None,
                None,
            )
        }
    }

    pub fn run() -> windows::core::Result<()> {
        let args: Vec<String> = std::env::args().collect();
        let focus_password = args.iter().any(|a| a == "--focus-password");
        let hang = args.iter().any(|a| a == "--hang");
        let second_window = args.iter().any(|a| a == "--second-window");
        let custom_title = args
            .windows(2)
            .find_map(|pair| (pair[0] == "--title").then(|| pair[1].clone()));
        let window_title = custom_title.as_deref().unwrap_or(WINDOW_TITLE);

        // SAFETY: retrieves this executable's module handle.
        let instance: HINSTANCE = unsafe { GetModuleHandleW(None)? }.into();
        let class = w!("WinDeskFixture");
        // SAFETY: loads the standard arrow cursor.
        let cursor = unsafe { LoadCursorW(None, IDC_ARROW)? };
        let wc = WndClassW {
            style: 0,
            lpfn_wnd_proc: Some(wndproc),
            cb_cls_extra: 0,
            cb_wnd_extra: 0,
            h_instance: instance,
            h_icon: HICON::default(),
            h_cursor: cursor,
            hbr_background: COLOR_WINDOW_BRUSH as *mut c_void,
            lpsz_menu_name: PCWSTR::null(),
            lpsz_class_name: class,
        };
        // SAFETY: `wc` is a valid initialized WNDCLASSW for this process.
        unsafe { RegisterClassW(&wc) };

        if second_window {
            let behind_title_w = utf16_nul("WinDesk Secondary Window");
            // SAFETY: creates a second overlapping top-level window for the same
            // process before the primary window so the primary window sits in front.
            let behind_hwnd = unsafe {
                CreateWindowExW(
                    WINDOW_EX_STYLE(0),
                    class,
                    PCWSTR(behind_title_w.as_ptr()),
                    WS_POPUP | WS_BORDER | WS_VISIBLE,
                    140,
                    140,
                    460,
                    220,
                    None,
                    None,
                    Some(instance),
                    None,
                )?
            };
            child(
                behind_hwnd,
                w!("BUTTON"),
                w!("Secondary button"),
                WS_TABSTOP.0 | BS_PUSHBUTTON as u32,
                201,
                [20, 20, 160, 32],
            )?;
            // SAFETY: displays our own secondary window.
            unsafe {
                let _ = ShowWindow(behind_hwnd, SW_SHOW);
            }
        }

        let win_title_w = utf16_nul(window_title);
        // SAFETY: creates the fixture's own top-level Win32 window.
        let hwnd = unsafe {
            CreateWindowExW(
                WINDOW_EX_STYLE(0),
                class,
                PCWSTR(win_title_w.as_ptr()),
                WS_POPUP | WS_BORDER | WS_VISIBLE,
                120,
                120,
                500,
                250,
                None,
                None,
                Some(instance),
                None,
            )?
        };

        // 1. Standalone Thai label.
        let thai_label_w = utf16_nul(THAI_LABEL);
        child(
            hwnd,
            w!("STATIC"),
            PCWSTR(thai_label_w.as_ptr()),
            0,
            100,
            [12, 12, 460, 22],
        )?;

        // 2. Name field initialized with Thai text containing tone marks,
        // above/below vowels, and sara am (น้ำ, ทำ, ต่ำ).
        let name_val_w = utf16_nul(NAME_THAI_VALUE);
        child(hwnd, w!("STATIC"), w!("Name"), 0, 101, [12, 48, 80, 22])?;
        child(
            hwnd,
            w!("EDIT"),
            PCWSTR(name_val_w.as_ptr()),
            (WS_BORDER | WS_TABSTOP).0 | ES_AUTOHSCROLL as u32,
            NAME_ID,
            [100, 44, 370, 26],
        )?;

        // 3. Password field (ES_PASSWORD) with a nested plain EDIT child inside it.
        let secret_w = utf16_nul(SECRET);
        let nested_w = utf16_nul(NESTED_SECRET);
        child(hwnd, w!("STATIC"), w!("Password"), 0, 102, [12, 90, 80, 22])?;
        let pw_hwnd = child(
            hwnd,
            w!("EDIT"),
            PCWSTR(secret_w.as_ptr()),
            (WS_BORDER | WS_TABSTOP).0 | (ES_PASSWORD | ES_AUTOHSCROLL) as u32,
            PASSWORD_ID,
            [100, 86, 370, 28],
        )?;
        let nested_hwnd = child(
            pw_hwnd,
            w!("EDIT"),
            PCWSTR(nested_w.as_ptr()),
            WS_BORDER.0 | ES_AUTOHSCROLL as u32,
            NESTED_PASSWORD_CHILD_ID,
            [4, 2, 120, 20],
        )?;

        // Verify the nested child actually holds text (length only, never print text).
        let mut verify_buf = [0u16; 64];
        // SAFETY: `nested_hwnd` is a child control created by this thread above.
        let nested_len = unsafe { GetWindowTextW(nested_hwnd, &mut verify_buf) };
        let nested_ok = usize::try_from(nested_len).ok() == Some(NESTED_SECRET.encode_utf16().count());

        // 4. Button.
        child(
            hwnd,
            w!("BUTTON"),
            w!("Press me"),
            WS_TABSTOP.0 | BS_PUSHBUTTON as u32,
            BUTTON_ID,
            [100, 146, 140, 34],
        )?;

        // SAFETY: displays our own window and sets our own lifetime timer.
        unsafe {
            let _ = ShowWindow(hwnd, SW_SHOW);
            SetTimer(Some(hwnd), 1, LIFETIME_MS, None);
        }

        let mut focused_ok = false;
        if focus_password {
            // SAFETY: focuses our own password control inside our own fixture window.
            unsafe {
                let _ = SetForegroundWindow(hwnd);
                let _ = SetFocus(pw_hwnd);
            }
            focused_ok = true;
        }

        println!(
            "ready pid={} nested={} focused={}",
            std::process::id(),
            u8::from(nested_ok),
            u8::from(focused_ok)
        );
        let _ = std::io::stdout().flush();

        if hang {
            // Deliberately stop pumping messages so UIA reads hit the timeout.
            std::thread::sleep(Duration::from_secs(30));
            return Ok(());
        }

        let mut msg = MSG::default();
        // 0 is WM_QUIT and -1 is an error; both stop the message loop cleanly.
        loop {
            // SAFETY: pumps this thread's own Win32 message queue.
            let status = unsafe { GetMessageW(&mut msg, None, 0, 0) }.0;
            if status <= 0 {
                break;
            }
            // SAFETY: dispatches the retrieved message on this thread.
            unsafe {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        Ok(())
    }
}
