//! Finds out whether the user's cursor is in a text field, by asking Windows UI
//! Automation about the focused element. Only its kind and state are read,
//! never its name or content.

use crate::insert::is_chromium;
use std::{
    thread::sleep,
    time::{Duration, Instant},
};
use windows::Win32::{
    System::Com::{
        CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
    },
    UI::Accessibility::{
        CUIAutomation8, IUIAutomation2, IUIAutomationElement, IUIAutomationValuePattern,
        UIA_ButtonControlTypeId, UIA_CONTROLTYPE_ID, UIA_CheckBoxControlTypeId,
        UIA_ComboBoxControlTypeId, UIA_DocumentControlTypeId, UIA_EditControlTypeId,
        UIA_HyperlinkControlTypeId, UIA_ListItemControlTypeId, UIA_MenuItemControlTypeId,
        UIA_RadioButtonControlTypeId, UIA_SliderControlTypeId, UIA_SplitButtonControlTypeId,
        UIA_TabItemControlTypeId, UIA_TextPatternId, UIA_TreeItemControlTypeId, UIA_ValuePatternId,
    },
};

/// How long a frozen program may hold up one question.
const TIMEOUT_MS: u32 = 1000;
/// How long Chromium may take to describe a page it was not asked about before.
const PATIENCE: Duration = Duration::from_millis(500);

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Field {
    Text,
    /// Something that takes no text has the focus, such as a page or a button.
    Other,
    /// The program does not say.
    Unknown,
}

/// What has the focus in `target`, which must be the window in front.
pub fn focused(target: isize) -> Field {
    let Some(com) = Com::new() else {
        return Field::Unknown;
    };
    let deadline = Instant::now() + PATIENCE;
    loop {
        let field = ask(&com).map_or(Field::Unknown, |facts| facts.field());
        if field != Field::Unknown || Instant::now() > deadline || !is_chromium(target) {
            return field;
        }
        sleep(Duration::from_millis(50));
    }
}

/// Chromium describes its pages only after it was asked once, and then takes a
/// moment. Asking when the user starts to speak has the answer ready later.
pub fn prepare() {
    if let Some(com) = Com::new() {
        let _ = ask(&com);
    }
}

struct Com;

impl Com {
    fn new() -> Option<Self> {
        // SAFETY: balanced by `drop` on the same thread.
        unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }
            .is_ok()
            .then_some(Self)
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        // SAFETY: balances the successful CoInitializeEx in `new`.
        unsafe { CoUninitialize() }
    }
}

fn ask(_: &Com) -> windows::core::Result<Facts> {
    // SAFETY: COM is initialized, as `Com` proves, and every object is released
    // before this returns.
    unsafe {
        let automation: IUIAutomation2 = CoCreateInstance(&CUIAutomation8, None, CLSCTX_ALL)?;
        automation.SetConnectionTimeout(TIMEOUT_MS)?;
        automation.SetTransactionTimeout(TIMEOUT_MS)?;
        Facts::read(&automation.GetFocusedElement()?)
    }
}

#[derive(Clone, Debug, Default)]
struct Facts {
    kind: UIA_CONTROLTYPE_ID,
    class: String,
    /// Of its value. `None` when it has none.
    read_only: Option<bool>,
    /// It contains text that can be read piece by piece.
    has_text: bool,
    /// Extra facts from browsers, such as "readonly=true;multiline=false".
    aria: String,
}

impl Facts {
    /// # Safety
    /// COM must be initialized on this thread.
    unsafe fn read(element: &IUIAutomationElement) -> windows::core::Result<Self> {
        // SAFETY: `element` is a live object.
        unsafe {
            let value =
                element.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId);
            Ok(Self {
                kind: element.CurrentControlType()?,
                class: element.CurrentClassName().unwrap_or_default().to_string(),
                read_only: value
                    .and_then(|value| value.CurrentIsReadOnly())
                    .ok()
                    .map(|read_only| read_only.as_bool()),
                has_text: element.GetCurrentPattern(UIA_TextPatternId).is_ok(),
                aria: element
                    .CurrentAriaProperties()
                    .unwrap_or_default()
                    .to_string(),
            })
        }
    }

    fn field(&self) -> Field {
        // Stands in for a page that Chromium has not described yet.
        if self.class == "Chrome_RenderWidgetHostHWND" {
            return Field::Unknown;
        }
        let aria = |fact| self.aria.split(';').any(|f| f == fact);
        if self.read_only == Some(true) || aria("readonly=true") || aria("disabled=true") {
            return Field::Other;
        }
        #[allow(non_upper_case_globals)] // names from Windows
        match self.kind {
            UIA_EditControlTypeId => Field::Text,
            UIA_DocumentControlTypeId if self.read_only == Some(false) => Field::Text,
            // Some of these lists can be typed into, others only opened.
            UIA_ComboBoxControlTypeId if self.has_text => Field::Text,
            UIA_ButtonControlTypeId
            | UIA_CheckBoxControlTypeId
            | UIA_ComboBoxControlTypeId
            | UIA_HyperlinkControlTypeId
            | UIA_ListItemControlTypeId
            | UIA_MenuItemControlTypeId
            | UIA_RadioButtonControlTypeId
            | UIA_SliderControlTypeId
            | UIA_SplitButtonControlTypeId
            | UIA_TabItemControlTypeId
            | UIA_TreeItemControlTypeId => Field::Other,
            // Browsers mark everything else that cannot be edited as read-only,
            // so this is a page's own editor.
            _ if !self.aria.is_empty() && self.has_text => Field::Text,
            _ => Field::Unknown,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::UI::Accessibility::{
        UIA_GroupControlTypeId, UIA_ImageControlTypeId, UIA_SpinnerControlTypeId,
        UIA_WindowControlTypeId,
    };

    fn facts(
        kind: UIA_CONTROLTYPE_ID,
        read_only: Option<bool>,
        has_text: bool,
        aria: &str,
    ) -> Facts {
        Facts {
            kind,
            read_only,
            has_text,
            aria: aria.into(),
            ..Default::default()
        }
    }

    /// As reported by Chrome, Brave and VS Code on 2026-12-16.
    #[test]
    fn browser_elements_are_told_apart() {
        const LOCKED: &str = "readonly=true;expanded=false;multiline=false";
        const FREE: &str = "expanded=false;multiline=true";
        for (name, facts, expected) in [
            (
                "address bar",
                facts(UIA_EditControlTypeId, Some(false), true, FREE),
                Field::Text,
            ),
            (
                "number",
                facts(UIA_SpinnerControlTypeId, Some(false), true, FREE),
                Field::Text,
            ),
            (
                "search list",
                facts(UIA_ComboBoxControlTypeId, Some(false), true, FREE),
                Field::Text,
            ),
            (
                "page editor",
                facts(UIA_GroupControlTypeId, None, true, FREE),
                Field::Text,
            ),
            (
                "editable page",
                facts(UIA_DocumentControlTypeId, Some(false), true, FREE),
                Field::Text,
            ),
            (
                "page",
                facts(UIA_DocumentControlTypeId, Some(true), true, LOCKED),
                Field::Other,
            ),
            (
                "locked field",
                facts(UIA_EditControlTypeId, Some(true), true, LOCKED),
                Field::Other,
            ),
            (
                "disabled",
                facts(UIA_EditControlTypeId, None, true, "disabled=true"),
                Field::Other,
            ),
            (
                "link",
                facts(UIA_HyperlinkControlTypeId, Some(true), false, LOCKED),
                Field::Other,
            ),
            (
                "list",
                facts(UIA_ComboBoxControlTypeId, Some(false), false, FREE),
                Field::Other,
            ),
            (
                "check box",
                facts(UIA_CheckBoxControlTypeId, Some(false), false, FREE),
                Field::Other,
            ),
            (
                "slider",
                facts(UIA_SliderControlTypeId, Some(false), false, FREE),
                Field::Other,
            ),
            (
                "picture",
                facts(UIA_ImageControlTypeId, None, false, LOCKED),
                Field::Other,
            ),
        ] {
            assert_eq!(facts.field(), expected, "{name}");
        }
    }

    #[test]
    fn programs_that_do_not_say_stay_unknown() {
        let console = facts(UIA_DocumentControlTypeId, None, true, "");
        assert_eq!(console.field(), Field::Unknown);
        assert_eq!(
            facts(UIA_WindowControlTypeId, None, false, "").field(),
            Field::Unknown
        );
        let not_ready = Facts {
            class: "Chrome_RenderWidgetHostHWND".into(),
            ..facts(UIA_DocumentControlTypeId, Some(true), true, "")
        };
        assert_eq!(not_ready.field(), Field::Unknown);
    }
}
