use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use zip::ZipArchive;

use crate::modules::core_engine::NexoraError;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResourcePackInfo {
    pub file_name: String,
    pub path: String,
    pub pack_format: Option<u32>,
    pub description: Option<String>,
    pub size_bytes: u64,
}

pub struct ResourcePackManager {
    dir: PathBuf,
}

impl ResourcePackManager {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    pub fn scan_packs(&self) -> Result<Vec<ResourcePackInfo>, NexoraError> {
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
            if !file_name.ends_with(".zip") {
                continue;
            }
            let (pack_format, description) = read_pack_mcmeta(&path);
            packs.push(ResourcePackInfo {
                file_name,
                path: path.to_string_lossy().into_owned(),
                pack_format,
                description,
                size_bytes: entry.metadata()?.len(),
            });
        }
        packs.sort_by(|a, b| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()));
        Ok(packs)
    }

    pub fn remove_pack(&self, file_name: &str) -> Result<(), NexoraError> {
        let target = self.dir.join(file_name);
        if !target.exists() {
            return Err(NexoraError::NotFound(format!("Resource pack not found: {file_name}")));
        }
        fs::remove_file(target)?;
        Ok(())
    }
}

fn read_pack_mcmeta(path: &Path) -> (Option<u32>, Option<String>) {
    let Ok(file) = File::open(path) else {
        return (None, None);
    };
    let Ok(mut archive) = ZipArchive::new(file) else {
        return (None, None);
    };
    let Ok(mut entry) = archive.by_name("pack.mcmeta") else {
        return (None, None);
    };
    let mut raw = String::new();
    if entry.read_to_string(&mut raw).is_err() {
        return (None, None);
    }
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return (None, None);
    };
    let pack = json.get("pack");
    let format = pack
        .and_then(|p| p.get("pack_format"))
        .and_then(|v| v.as_u64())
        .map(|n| n as u32);
    let desc = pack
        .and_then(|p| p.get("description"))
        .and_then(|v| v.as_str())
        .map(String::from);
    (format, desc)
}
