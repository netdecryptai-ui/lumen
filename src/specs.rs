//! Hardware inventory collected once at startup with read-only WMI/CIM queries.

use crate::win::run_powershell;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

const SPECS_SCRIPT: &str = include_str!("specs.ps1");

#[derive(Clone)]
enum SpecState {
    Loading,
    Ready(Value),
    Error(String),
}

pub struct SpecStore {
    state: Mutex<SpecState>,
    in_flight: AtomicBool,
}

impl SpecStore {
    pub fn new() -> Arc<Self> {
        let store = Arc::new(Self {
            state: Mutex::new(SpecState::Loading),
            in_flight: AtomicBool::new(false),
        });
        store.refresh();
        store
    }

    /// Starts a collection pass unless one is already running. Called at
    /// startup and when the UI explicitly asks to retry after an error.
    pub fn refresh(self: &Arc<Self>) {
        if self.in_flight.swap(true, Ordering::SeqCst) {
            return;
        }
        if let Ok(mut st) = self.state.lock() {
            *st = SpecState::Loading;
        }
        let me = Arc::clone(self);
        thread::spawn(move || {
            let result = collect();
            if let Ok(mut st) = me.state.lock() {
                *st = match result {
                    Ok(data) => SpecState::Ready(data),
                    Err(err) => SpecState::Error(err),
                };
            }
            me.in_flight.store(false, Ordering::SeqCst);
        });
    }

    pub fn status_json(&self) -> Value {
        match self.state.lock() {
            Ok(st) => match &*st {
                SpecState::Loading => json!({ "status": "loading" }),
                SpecState::Ready(data) => json!({ "status": "ready", "data": data }),
                SpecState::Error(err) => json!({ "status": "error", "error": err }),
            },
            Err(_) => json!({ "status": "error", "error": "Specs store is unavailable." }),
        }
    }
}

fn collect() -> Result<Value, String> {
    let out = run_powershell(SPECS_SCRIPT, false)?;
    // Be tolerant of stray PowerShell warnings before the JSON object.
    let start = out.find('{').ok_or_else(|| "Hardware query returned no data.".to_string())?;
    let end = out.rfind('}').ok_or_else(|| "Hardware query returned malformed data.".to_string())?;
    if end < start {
        return Err("Hardware query returned malformed data.".into());
    }
    serde_json::from_str::<Value>(&out[start..=end])
        .map_err(|e| format!("Could not read hardware information: {e}"))
}
