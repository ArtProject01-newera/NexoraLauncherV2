use serde::{Deserialize, Serialize};
use std::collections::HashMap;

use crate::modules::core_engine::AbiInfo;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RendererBackend {
    pub id: String,
    pub display_name: String,
    pub description: String,
    pub supported_abis: Vec<String>,
    pub requires_gles_version: String,
    pub compatible_with_current_abi: bool,
    pub env_vars: HashMap<String, String>,
}

pub struct RendererManager {
    abi_info: AbiInfo,
}

impl RendererManager {
    pub fn new(abi_info: AbiInfo) -> Self {
        Self { abi_info }
    }

    pub fn available_backends(&self) -> Vec<RendererBackend> {
        let current = self.abi_info.android_abi;
        let mut gl4es_env = HashMap::new();
        gl4es_env.insert("LIBGL_ES".to_string(), "2".to_string());
        gl4es_env.insert("LIBGL_GL".to_string(), "21".to_string());
        gl4es_env.insert("LIBGL_MIPMAP".to_string(), "3".to_string());

        let mut angle_env = HashMap::new();
        angle_env.insert("ANGLE_DEFAULT_PLATFORM".to_string(), "vulkan".to_string());

        let mut zink_env = HashMap::new();
        zink_env.insert("GALLIUM_DRIVER".to_string(), "zink".to_string());
        zink_env.insert("MESA_LOADER_DRIVER_OVERRIDE".to_string(), "zink".to_string());

        vec![
            RendererBackend {
                id: "gl4es".to_string(),
                display_name: "GL4ES (OpenGL ES 2/3 Bridge)".to_string(),
                description: "Translates desktop OpenGL 2.1 calls used by Minecraft Java into OpenGL ES.".to_string(),
                supported_abis: vec!["armeabi-v7a".to_string(), "arm64-v8a".to_string()],
                requires_gles_version: "2.0".to_string(),
                compatible_with_current_abi: true,
                env_vars: gl4es_env,
            },
            RendererBackend {
                id: "angle".to_string(),
                display_name: "ANGLE (Vulkan Backend)".to_string(),
                description: "Targets modern Android GPUs with Vulkan driver support on 64-bit ARM.".to_string(),
                supported_abis: vec!["arm64-v8a".to_string()],
                requires_gles_version: "3.0".to_string(),
                compatible_with_current_abi: current == "arm64-v8a",
                env_vars: angle_env,
            },
            RendererBackend {
                id: "zink".to_string(),
                display_name: "Mesa Zink (Vulkan GL)".to_string(),
                description: "Full desktop OpenGL via Vulkan translation for modern ARM64 hardware.".to_string(),
                supported_abis: vec!["arm64-v8a".to_string()],
                requires_gles_version: "3.1".to_string(),
                compatible_with_current_abi: current == "arm64-v8a",
                env_vars: zink_env,
            },
        ]
    }
}
