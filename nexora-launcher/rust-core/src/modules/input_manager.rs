use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::RwLock;

use crate::modules::core_engine::NexoraError;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TouchControlButton {
    pub id: String,
    pub label: String,
    pub glfw_keycode: i32,
    pub x_norm: f32,
    pub y_norm: f32,
    pub width_dp: f32,
    pub height_dp: f32,
    pub toggle_mode: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InputProfile {
    pub profile_name: String,
    pub mouse_sensitivity: f32,
    pub invert_y: bool,
    pub buttons: Vec<TouchControlButton>,
}

impl Default for InputProfile {
    fn default() -> Self {
        Self {
            profile_name: "Default Landscape".to_string(),
            mouse_sensitivity: 1.0,
            invert_y: false,
            buttons: vec![
                TouchControlButton {
                    id: "forward".into(),
                    label: "W".into(),
                    glfw_keycode: 87,
                    x_norm: 0.12,
                    y_norm: 0.65,
                    width_dp: 54.0,
                    height_dp: 54.0,
                    toggle_mode: false,
                },
                TouchControlButton {
                    id: "jump".into(),
                    label: "Space".into(),
                    glfw_keycode: 32,
                    x_norm: 0.88,
                    y_norm: 0.72,
                    width_dp: 60.0,
                    height_dp: 60.0,
                    toggle_mode: false,
                },
                TouchControlButton {
                    id: "sneak".into(),
                    label: "Shift".into(),
                    glfw_keycode: 340,
                    x_norm: 0.80,
                    y_norm: 0.84,
                    width_dp: 54.0,
                    height_dp: 46.0,
                    toggle_mode: true,
                },
                TouchControlButton {
                    id: "inventory".into(),
                    label: "E".into(),
                    glfw_keycode: 69,
                    x_norm: 0.88,
                    y_norm: 0.18,
                    width_dp: 48.0,
                    height_dp: 48.0,
                    toggle_mode: false,
                },
            ],
        }
    }
}

pub struct InputManager {
    profile_path: PathBuf,
    profile: RwLock<InputProfile>,
}

impl InputManager {
    pub fn new(profile_path: PathBuf) -> Result<Self, NexoraError> {
        let initial = if profile_path.exists() {
            let raw = fs::read_to_string(&profile_path)?;
            serde_json::from_str::<InputProfile>(&raw).unwrap_or_default()
        } else {
            let defaults = InputProfile::default();
            Self::persist(&profile_path, &defaults)?;
            defaults
        };

        Ok(Self {
            profile_path,
            profile: RwLock::new(initial),
        })
    }

    pub fn get_profile(&self) -> InputProfile {
        self.profile
            .read()
            .map(|p| p.clone())
            .expect("input profile lock poisoned")
    }

    pub fn save_profile(&self, updated: InputProfile) -> Result<InputProfile, NexoraError> {
        let sanitized = InputProfile {
            mouse_sensitivity: updated.mouse_sensitivity.clamp(0.1, 4.0),
            ..updated
        };
        Self::persist(&self.profile_path, &sanitized)?;
        if let Ok(mut guard) = self.profile.write() {
            *guard = sanitized.clone();
        }
        Ok(sanitized)
    }

    fn persist(path: &PathBuf, profile: &InputProfile) -> Result<(), NexoraError> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_string_pretty(profile)?)?;
        fs::rename(&tmp, path)?;
        Ok(())
    }
}
