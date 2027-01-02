use windows::Data::Xml::Dom::XmlDocument;
use windows::Foundation::TypedEventHandler;
use windows::UI::Notifications::{
    NotificationSetting, ToastActivatedEventArgs, ToastFailedEventArgs, ToastNotification,
    ToastNotificationManager, ToastNotifier,
};
use windows::core::{HSTRING, IInspectable, Interface};

pub struct Handle(ToastNotifier, ToastNotification);
impl super::Notification for Handle {
    fn withdraw(&mut self) -> bool {
        self.0.Hide(&self.1).is_ok()
    }
}
impl Drop for Handle {
    fn drop(&mut self) {
        let _ = self.0.Hide(&self.1);
    }
}

fn notifier() -> windows::core::Result<ToastNotifier> {
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(
        "com.kinqsradio.orbyn.planner",
    ))
}

pub fn permission(_: bool) -> &'static str {
    match notifier().and_then(|n| n.Setting()) {
        Ok(NotificationSetting::Enabled) => "granted",
        Ok(_) => "denied",
        Err(_) => "unsupported",
    }
}

pub fn show(ticket: &str) -> Result<Handle, &'static str> {
    let n = notifier().map_err(|_| "failed")?;
    if n.Setting().map_err(|_| "failed")? != NotificationSetting::Enabled {
        return Err("blocked");
    }
    submit(n, ticket).map_err(|_| "failed")
}

fn submit(n: ToastNotifier, ticket: &str) -> windows::core::Result<Handle> {
    let xml = XmlDocument::new()?;
    xml.LoadXml(&HSTRING::from(r#"<toast><visual><binding template="ToastGeneric"><text>Orbyn Planner</text><text>Task reminder</text></binding></visual><actions><action content="Snooze 10 min" arguments="snooze"/><action content="Dismiss" arguments="dismiss"/></actions></toast>"#))?;
    let toast = ToastNotification::CreateToastNotification(&xml)?;
    let id = ticket.to_owned();
    toast.Activated(&TypedEventHandler::<ToastNotification, IInspectable>::new(
        move |_, args| {
            if let Some(args) = args.as_ref() {
                let value = args.cast::<ToastActivatedEventArgs>()?.Arguments()?;
                super::action(&id, &value.to_string_lossy());
            }
            Ok(())
        },
    ))?;
    let id = ticket.to_owned();
    toast.Failed(
        &TypedEventHandler::<ToastNotification, ToastFailedEventArgs>::new(move |_, _| {
            super::action(&id, "failed");
            Ok(())
        }),
    )?;
    n.Show(&toast)?;
    Ok(Handle(n, toast))
}
