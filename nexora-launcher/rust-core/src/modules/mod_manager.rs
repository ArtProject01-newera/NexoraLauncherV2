use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use zip::ZipArchive;

use crate::modules::core_engine::NexoraError;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledMod {
    pub file_name: String,
    pub path: String,
    pub enabled: bool,
    pub loader: String,
    pub mod_id: Option<String>,
    pub name: Option<String>,
    pub version: Option<String>,
    pub size_bytes: u64,
    pub sha256: String,
}

pub struct ModManager {
    mods_dir: PathBuf,
}

impl ModManager {
    pub fn new(mods_dir: PathBuf) -> Self {
        Self { mods_dir }
    }

    pub fn scan_mods(&self) -> Result<Vec<InstalledMod>, NexoraError> {
        if !self.mods_dir.exists() {
            return Ok(Vec::new());
        }

        let mut mods = Vec::new();
        for entry in fs::read_dir(&self.mods_dir)? {
            let entry = entry?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().into_owned();
            let is_enabled = file_name.ends_with(".jar");
            let is_disabled = file_name.ends_with(".jar.disabled");
            if !is_enabled && !is_disabled {
                continue;
            }

            let size_bytes = entry.metadata()?.len();
            let sha256 = compute_sha256(&path).unwrap_or_default();
            let (loader, mod_id, name, version) = inspect_mod_jar(&path);

            mods.push(InstalledMod {
                file_name,
                path: path.to_string_lossy().into_owned(),
                enabled: is_enabled,
                loader,
                mod_id,
                name,
                version,
                size_bytes,
                sha256,
            });
        }
        mods.sort_by(|a, b| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()));
        Ok(mods)
    }

    pub fn set_enabled(&self, file_name: &str, enabled: bool) -> Result<PathBuf, NexoraError> {
        let current = self.mods_dir.join(file_name);
        if !current.exists() {
            return Err(NexoraError::NotFound(format!("Mod file not found: {file_name}")));
        }

        let target_name = if enabled {
            file_name.strip_suffix(".disabled").unwrap_or(file_name).to_string()
        } else if file_name.ends_with(".disabled") {
            file_name.to_string()
        } else {
            format!("{file_name}.disabled")
        };

        let target = self.mods_dir.join(target_name);
        if target != current {
            fs::rename(&current, &target)?;
        }
        Ok(target)
    }

    pub fn remove_mod(&self, file_name: &str) -> Result<(), NexoraError> {
        let target = self.mods_dir.join(file_name);
        if !target.exists() {
            return Err(NexoraError::NotFound(format!("Mod file not found: {file_name}")));
        }
        fs::remove_file(target)?;
        Ok(())
    }
}

fn inspect_mod_jar(path: &Path) -> (String, Option<String>, Option<String>, Option<String>) {
    let Ok(file) = File::open(path) else {
        return ("unknown".into(), None, None, None);
    };
    let Ok(mut archive) = ZipArchive::new(file) else {
        return ("unknown".into(), None, None, None);
    };

    if let Ok(mut entry) = archive.by_name("fabric.mod.json") {
        let mut content = String::new();
        if entry.read_to_string(&mut content).is_ok() {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                return (
                    "fabric".into(),
                    val.get("id").and_then(|v| v.as_str()).map(String::from),
                    val.get("name").and_then(|v| v.as_str()).map(String::from),
                    val.get("version").and_then(|v| v.as_str()).map(String::from),
                );
            }
        }
    }

    for (loader, meta_path) in [
        ("neoforge", "META-INF/neoforge.mods.toml"),
        ("forge", "META-INF/mods.toml"),
    ] {
        if let Ok(mut entry) = archive.by_name(meta_path) {
            let mut content = String::new();
            if entry.read_to_string(&mut content).is_ok() {
                if let Ok(val) = content.parse::<toml::Value>() {
                    if let Some(first) = val
                        .get("mods")
                        .and_then(|m| m.as_array())
                        .and_then(|arr| arr.first())
                    {
                        return (
                            loader.into(),
                            first.get("modId").and_then(|v| v.as_str()).map(String::from),
                            first.get("displayName").and_then(|v| v.as_str()).map(String::from),
                            first.get("version").and_then(|v| v.as_str()).map(String::from),
                        );
                    }
                }
            }
        }
    }

    ("unknown".into(), None, None, None)
}

fn compute_sha256(path: &Path) -> Result<String, NexoraError> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 32 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}
