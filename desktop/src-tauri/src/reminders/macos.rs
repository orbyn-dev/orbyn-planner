use std::ffi::{CStr, CString, c_char};
unsafe extern "C" {
    fn planner_permission(ask: bool) -> i32;
    fn planner_submit(ticket: *const c_char) -> i32;
    fn planner_cancel(ticket: *const c_char);
}

#[unsafe(no_mangle)]
unsafe extern "C" fn planner_action(ticket: *const c_char, snooze: bool) {
    // Both strings are owned by the notification callback for this call.
    if !ticket.is_null()
        && let Ok(id) = unsafe { CStr::from_ptr(ticket) }.to_str()
    {
        super::action(id, if snooze { "snooze" } else { "dismiss" });
    }
}

pub struct Handle(CString);
impl super::Notification for Handle {
    // The notification centre reports no failure to remove a notification.
    fn withdraw(&mut self) -> bool {
        unsafe { planner_cancel(self.0.as_ptr()) }
        true
    }
}
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe { planner_cancel(self.0.as_ptr()) }
    }
}
pub fn permission(ask: bool) -> &'static str {
    match unsafe { planner_permission(ask) } {
        0 => "default",
        1 => "granted",
        2 => "denied",
        _ => "unsupported",
    }
}
pub fn show(ticket: &str) -> Result<Handle, &'static str> {
    match permission(false) {
        "granted" => (),
        "unsupported" => return Err("failed"),
        _ => return Err("blocked"),
    }
    let id = CString::new(ticket).map_err(|_| "failed")?;
    match unsafe { planner_submit(id.as_ptr()) } {
        1 => Ok(Handle(id)),
        0 => Err("failed"),
        _ => Err("uncertain"),
    }
}
