use md5::{Digest, Md5};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::RwLock;
use uuid::Uuid;

use crate::modules::core_engine::NexoraError;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AccountType {
    Offline,
    Microsoft,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LauncherAccount {
    pub uuid: String,
    pub username: String,
    pub account_type: AccountType,
    pub active: bool,
    pub created_at: String,
}

pub struct AccountManager {
    store_path: PathBuf,
    accounts: RwLock<Vec<LauncherAccount>>,
}

impl AccountManager {
    pub fn new(store_path: PathBuf) -> Result<Self, NexoraError> {
        let initial = if store_path.exists() {
            let raw = fs::read_to_string(&store_path)?;
            serde_json::from_str::<Vec<LauncherAccount>>(&raw).unwrap_or_default()
        } else {
            Vec::new()
        };

        Ok(Self {
            store_path,
            accounts: RwLock::new(initial),
        })
    }

    pub fn list_accounts(&self) -> Result<Vec<LauncherAccount>, NexoraError> {
        let guard = self
            .accounts
            .read()
            .map_err(|_| NexoraError::Io("Account lock poisoned".into()))?;
        Ok(guard.clone())
    }

    pub fn add_offline_account(&self, username: &str) -> Result<LauncherAccount, NexoraError> {
        let trimmed = username.trim();
        if trimmed.len() < 3 || trimmed.len() > 16 {
            return Err(NexoraError::InvalidInput(
                "Username must be between 3 and 16 characters".into(),
            ));
        }
        if !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_')
        {
            return Err(NexoraError::InvalidInput(
                "Username may only contain letters, numbers, and underscores".into(),
            ));
        }

        let uuid = minecraft_offline_uuid(trimmed).to_string();
        let account = LauncherAccount {
            uuid: uuid.clone(),
            username: trimmed.to_string(),
            account_type: AccountType::Offline,
            active: true,
            created_at: chrono::Utc::now().to_rfc3339(),
        };

        let mut guard = self
            .accounts
            .write()
            .map_err(|_| NexoraError::Io("Account lock poisoned".into()))?;
        for existing in guard.iter_mut() {
            existing.active = false;
        }
        guard.retain(|a| a.uuid != uuid);
        guard.push(account.clone());
        self.persist(&guard)?;
        Ok(account)
    }

    pub fn remove_account(&self, uuid: &str) -> Result<(), NexoraError> {
        let mut guard = self
            .accounts
            .write()
            .map_err(|_| NexoraError::Io("Account lock poisoned".into()))?;
        let before = guard.len();
        guard.retain(|a| a.uuid != uuid);
        if guard.len() == before {
            return Err(NexoraError::NotFound(format!("Account {uuid} not found")));
        }
        if !guard.iter().any(|a| a.active) {
            if let Some(first) = guard.first_mut() {
                first.active = true;
            }
        }
        self.persist(&guard)?;
        Ok(())
    }

    fn persist(&self, accounts: &[LauncherAccount]) -> Result<(), NexoraError> {
        if let Some(parent) = self.store_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp = self.store_path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_string_pretty(accounts)?)?;
        fs::rename(&tmp, &self.store_path)?;
        Ok(())
    }
}

/// Computes the exact version-3 MD5 UUID Minecraft Java Edition uses for offline players.
pub fn minecraft_offline_uuid(username: &str) -> Uuid {
    let mut hasher = Md5::new();
    hasher.update(format!("OfflinePlayer:{username}").as_bytes());
    let mut bytes: [u8; 16] = hasher.finalize().into();
    bytes[6] = (bytes[6] & 0x0f) | 0x30; // version 3
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
    Uuid::from_bytes(bytes)
}
