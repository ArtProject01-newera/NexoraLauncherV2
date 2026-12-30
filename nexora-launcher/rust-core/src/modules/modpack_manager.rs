use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use zip::ZipArchive;

use crate::modules::core_engine::NexoraError;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModpackInfo {
    pub file_name: String,
    pub path: String,
    pub format: String,
    pub name: Option<String>,
    pub version_id: Option<String>,
    pub minecraft_version: Option<String>,
    pub file_count: usize,
    pub size_bytes: u64,
}

#[derive(Debug, Deserialize)]
struct ModrinthIndex {
    name: String,
    #[serde(rename = "versionId")]
    version_id: String,
    dependencies: HashMap<String, String>,
    files: Vec<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct CurseForgeManifest {
    name: String,
    version: String,
    minecraft: CurseForgeMinecraft,
    files: Vec<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct CurseForgeMinecraft {
    version: String,
}

pub struct ModpackManager {
    dir: PathBuf,
}

impl ModpackManager {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    pub fn scan_modpacks(&self) -> Result<Vec<ModpackInfo>, NexoraError> {
        if !self.dir.exists() {
            return Ok(Vec::new());
        }
        let mut packs = Vec::new();
        for entry in fs::read_dir(&self.dir)? {
            let entry = entry?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().into_owned();
            if !file_name.ends_with(".mrpack") && !file_name.ends_with(".zip") {
                continue;
            }
            let size_bytes = entry.metadata()?.len();
            packs.push(inspect_modpack(&path, file_name, size_bytes));
        }
        packs.sort_by(|a, b| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()));
        Ok(packs)
    }
}

fn inspect_modpack(path: &Path, file_name: String, size_bytes: u64) -> ModpackInfo {
    let fallback = ModpackInfo {
        file_name: file_name.clone(),
        path: path.to_string_lossy().into_owned(),
        format: "unknown".into(),
        name: None,
        version_id: None,
        minecraft_version: None,
        file_count: 0,
        size_bytes,
    };

    let Ok(file) = File::open(path) else {
        return fallback;
    };
    let Ok(mut archive) = ZipArchive::new(file) else {
        return fallback;
    };

    if let Ok(mut entry) = archive.by_name("modrinth.index.json") {
        let mut raw = String::new();
        if entry.read_to_string(&mut raw).is_ok() {
            if let Ok(idx) = serde_json::from_str::<ModrinthIndex>(&raw) {
                return ModpackInfo {
                    file_name,
                    path: path.to_string_lossy().into_owned(),
                    format: "modrinth".into(),
                    name: Some(idx.name),
                    version_id: Some(idx.version_id),
                    minecraft_version: idx.dependencies.get("minecraft").cloned(),
                    file_count: idx.files.len(),
                    size_bytes,
                };
            }
        }
    }

    if let Ok(mut entry) = archive.by_name("manifest.json") {
        let mut raw = String::new();
        if entry.read_to_string(&mut raw).is_ok() {
            if let Ok(cf) = serde_json::from_str::<CurseForgeManifest>(&raw) {
                return ModpackInfo {
                    file_name,
                    path: path.to_string_lossy().into_owned(),
                    format: "curseforge".into(),
                    name: Some(cf.name),
                    version_id: Some(cf.version),
                    minecraft_version: Some(cf.minecraft.version),
                    file_count: cf.files.len(),
                    size_bytes,
                };
            }
        }
    }

    fallback
}
