//! Lets the web view open a PC with the certificate that the PC proved to be its own (pins.rs), and with no other.
//! On Android, OwnPc.kt does this.

/// The web view of a computer is only for trying the app: test/try-app.mjs.
#[cfg(target_os = "linux")]
pub fn allow(window: &tauri::WebviewWindow, pc: &str, certificate: &str) {
    use webkit2gtk::{gio, glib, WebContextExt, WebViewExt};
    let Some((der, host)) = crate::pins::unhex(certificate).zip(pc.split(':').next().map(str::to_owned)) else {
        return;
    };
    let _ = window.with_webview(move |view| {
        let pem = format!("-----BEGIN CERTIFICATE-----\n{}\n-----END CERTIFICATE-----\n", glib::base64_encode(&der));
        if let (Ok(own), Some(context)) = (gio::TlsCertificate::from_pem(&pem), view.inner().context()) {
            context.allow_tls_certificate_for_host(&own, &host);
        }
    });
}

#[cfg(target_os = "ios")]
pub use ios::watch;

#[cfg(target_os = "ios")]
mod ios {
    use std::ffi::{c_char, c_void, CStr};
    use std::ptr::null_mut;

    use block2::DynBlock;
    use objc2::encode::{Encoding, RefEncode};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{class, ffi, msg_send, sel};

    /// SecTrust of Apple's Security framework: what the other side showed.
    #[repr(C)]
    struct Trust(c_void);
    // SAFETY: this is how Apple's headers name it.
    unsafe impl RefEncode for Trust {
        const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("__SecTrust", &[]));
    }

    #[link(name = "Security", kind = "framework")]
    extern "C" {
        fn SecTrustCopyCertificateChain(trust: *mut Trust) -> *const c_void;
        fn SecCertificateCopyData(certificate: *const c_void) -> *const c_void;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFArrayGetCount(array: *const c_void) -> isize;
        fn CFArrayGetValueAtIndex(array: *const c_void, at: isize) -> *const c_void;
        fn CFDataGetLength(data: *const c_void) -> isize;
        fn CFDataGetBytePtr(data: *const c_void) -> *const u8;
        fn CFRelease(what: *const c_void);
    }

    const USE_CREDENTIAL: isize = 0;
    const AS_USUAL: isize = 1;

    /// The certificate of the other side itself, as bytes. Empty when there is none.
    unsafe fn shown(trust: *mut Trust) -> Vec<u8> {
        let mut bytes = Vec::new();
        let chain = SecTrustCopyCertificateChain(trust);
        if chain.is_null() {
            return bytes;
        }
        if CFArrayGetCount(chain) > 0 {
            let data = SecCertificateCopyData(CFArrayGetValueAtIndex(chain, 0));
            if !data.is_null() {
                let (start, length) = (CFDataGetBytePtr(data), CFDataGetLength(data));
                if !start.is_null() && length > 0 {
                    bytes.extend_from_slice(std::slice::from_raw_parts(start, length as usize));
                }
                CFRelease(data);
            }
        }
        CFRelease(chain);
        bytes
    }

    unsafe fn text(object: *mut AnyObject) -> String {
        if object.is_null() {
            return String::new();
        }
        let start: *const c_char = msg_send![object, UTF8String];
        if start.is_null() {
            String::new()
        } else {
            CStr::from_ptr(start).to_string_lossy().into_owned()
        }
    }

    /// Asked before a line to a PC is used. Anything but the certificate of that very PC is treated as iOS always does.
    unsafe extern "C-unwind" fn asked(
        _this: *mut AnyObject,
        _cmd: Sel,
        _view: *mut AnyObject,
        challenge: *mut AnyObject,
        done: *mut DynBlock<dyn Fn(isize, *mut AnyObject)>,
    ) {
        let space: Retained<AnyObject> = msg_send![challenge, protectionSpace];
        let way: Option<Retained<AnyObject>> = msg_send![&*space, authenticationMethod];
        let host: Option<Retained<AnyObject>> = msg_send![&*space, host];
        let read = |o: &Option<Retained<AnyObject>>| text(o.as_ref().map_or(null_mut(), |o| Retained::as_ptr(o).cast_mut()));
        if read(&way) == "NSURLAuthenticationMethodServerTrust" {
            let port: isize = msg_send![&*space, port];
            let trust: *mut Trust = msg_send![&*space, serverTrust];
            if !trust.is_null() && crate::pins::is_own(&format!("{}:{port}", read(&host)), &shown(trust)) {
                let yes: Retained<AnyObject> = msg_send![class!(NSURLCredential), credentialForTrust: trust];
                (*done).call((USE_CREDENTIAL, Retained::as_ptr(&yes).cast_mut()));
                return;
            }
        }
        (*done).call((AS_USUAL, null_mut()));
    }

    /// wry has no such question of its own, so it is added to the two objects that WebKit asks: for pages, and for files.
    pub fn watch(window: &tauri::WebviewWindow) {
        let _ = window.with_webview(|view| {
            let view: *mut AnyObject = view.inner().cast();
            // SAFETY: this runs on the main thread, `view` is the WKWebView, and `asked` has the form that both questions have.
            unsafe {
                let answer: Imp = std::mem::transmute(asked as unsafe extern "C-unwind" fn(_, _, _, _, _));
                let add =
                    |class: *const AnyClass, question: Sel| ffi::class_addMethod(class.cast_mut(), question, answer, c"v@:@@@?".as_ptr());
                for class in AnyClass::classes().iter().filter(|c| c.name().to_string_lossy().contains("WryDownloadDelegate")) {
                    add(*class, sel!(download:didReceiveAuthenticationChallenge:completionHandler:));
                }
                let asks: Option<Retained<AnyObject>> = msg_send![view, navigationDelegate];
                if let Some(asks) = asks {
                    add(asks.class(), sel!(webView:didReceiveAuthenticationChallenge:completionHandler:));
                    // WebKit looks only once what it can ask, when it is given the object.
                    let _: () = msg_send![view, setNavigationDelegate: null_mut::<AnyObject>()];
                    let _: () = msg_send![view, setNavigationDelegate: &*asks];
                }
            }
        });
    }
}
