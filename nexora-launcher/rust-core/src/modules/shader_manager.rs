use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use zip::ZipArchive;

use crate::modules::core_engine::NexoraError;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShaderPackInfo {
    pub file_name: String,
    pub path: String,
    pub valid_structure: bool,
    pub has_properties: bool,
    pub size_bytes: u64,
}

pub struct ShaderManager {
    dir: PathBuf,
}

impl ShaderManager {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    pub fn scan_shaders(&self) -> Result<Vec<ShaderPackInfo>, NexoraError> {
        if !self.dir.exists() {
            return Ok(Vec::new());
        }
        let mut shaders = Vec::new();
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
            let (valid_structure, has_properties) = inspect_shader_zip(&path);
            shaders.push(ShaderPackInfo {
                file_name,
                path: path.to_string_lossy().into_owned(),
                valid_structure,
                has_properties,
                size_bytes: entry.metadata()?.len(),
            });
        }
        shaders.sort_by(|a, b| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()));
        Ok(shaders)
    }

    pub fn remove_shader(&self, file_name: &str) -> Result<(), NexoraError> {
        let target = self.dir.join(file_name);
        if !target.exists() {
            return Err(NexoraError::NotFound(format!("Shader pack not found: {file_name}")));
        }
        fs::remove_file(target)?;
        Ok(())
    }
}

fn inspect_shader_zip(path: &Path) -> (bool, bool) {
    let Ok(file) = File::open(path) else {
        return (false, false);
    };
    let Ok(mut archive) = ZipArchive::new(file) else {
        return (false, false);
    };
    let mut has_shaders_dir = false;
    let mut has_props = false;
    for idx in 0..archive.len() {
        if let Ok(item) = archive.by_index(idx) {
            let name = item.name();
            if name.starts_with("shaders/") || name.contains("/shaders/") {
                has_shaders_dir = true;
            }
            if name.ends_with("shaders.properties") {
                has_props = true;
            }
        }
    }
    (has_shaders_dir, has_props)
}
