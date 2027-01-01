#include "nexora_renderer.h"

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <mutex>

#ifdef __ANDROID__
#include <EGL/egl.h>
#include <GLES2/gl2.h>
#include <android/log.h>
#include <android/native_window.h>
#include <dlfcn.h>
#include <sys/stat.h>

#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, "NexoraRenderer", __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, "NexoraRenderer", __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, "NexoraRenderer", __VA_ARGS__)
#else
#define LOGI(...) ((void)0)
#define LOGW(...) ((void)0)
#define LOGE(...) ((void)0)
#endif

#ifndef NEXORA_ABI_NAME
#define NEXORA_ABI_NAME "host"
#endif

#ifndef NEXORA_POINTER_BITS
#define NEXORA_POINTER_BITS (static_cast<int32_t>(sizeof(void*) * 8))
#endif

namespace {

void copy_cstr(char* dst, size_t dst_size, const char* src) {
    if (!dst || dst_size == 0) {
        return;
    }
    if (!src) {
        dst[0] = '\0';
        return;
    }
    std::strncpy(dst, src, dst_size - 1);
    dst[dst_size - 1] = '\0';
}

struct RendererState {
    void* window = nullptr;
    int32_t width = 0;
    int32_t height = 0;
    int32_t frames_presented = 0;
    bool surface_attached = false;
    bool context_active = false;
    void* backend_handle = nullptr;
    bool backend_loaded = false;
    char backend_id[64] = {0};
    char backend_lib[256] = {0};
    char gl_vendor[128] = {0};
    char gl_renderer[256] = {0};
    char gl_version[256] = {0};
    char last_error[256] = {0};
#ifdef __ANDROID__
    EGLDisplay display = EGL_NO_DISPLAY;
    EGLSurface surface = EGL_NO_SURFACE;
    EGLContext context = EGL_NO_CONTEXT;
#endif
};

std::mutex g_mu;
RendererState g_state;

void set_error_locked(const char* msg) {
    copy_cstr(g_state.last_error, sizeof(g_state.last_error), msg ? msg : "unknown renderer error");
    LOGE("%s", g_state.last_error);
}

#ifdef __ANDROID__
const char* egl_error_name(EGLint err) {
    switch (err) {
        case EGL_SUCCESS: return "EGL_SUCCESS";
        case EGL_NOT_INITIALIZED: return "EGL_NOT_INITIALIZED";
        case EGL_BAD_ACCESS: return "EGL_BAD_ACCESS";
        case EGL_BAD_ALLOC: return "EGL_BAD_ALLOC";
        case EGL_BAD_ATTRIBUTE: return "EGL_BAD_ATTRIBUTE";
        case EGL_BAD_CONTEXT: return "EGL_BAD_CONTEXT";
        case EGL_BAD_CONFIG: return "EGL_BAD_CONFIG";
        case EGL_BAD_CURRENT_SURFACE: return "EGL_BAD_CURRENT_SURFACE";
        case EGL_BAD_DISPLAY: return "EGL_BAD_DISPLAY";
        case EGL_BAD_SURFACE: return "EGL_BAD_SURFACE";
        case EGL_BAD_MATCH: return "EGL_BAD_MATCH";
        case EGL_BAD_PARAMETER: return "EGL_BAD_PARAMETER";
        case EGL_BAD_NATIVE_PIXMAP: return "EGL_BAD_NATIVE_PIXMAP";
        case EGL_BAD_NATIVE_WINDOW: return "EGL_BAD_NATIVE_WINDOW";
        case EGL_CONTEXT_LOST: return "EGL_CONTEXT_LOST";
        default: return "EGL_UNKNOWN_ERROR";
    }
}

void set_egl_error_locked(const char* stage, EGLint err) {
    char buf[256] = {0};
    std::snprintf(buf, sizeof(buf), "%s failed: %s (0x%04x)", stage, egl_error_name(err), static_cast<unsigned int>(err));
    set_error_locked(buf);
}

bool path_exists(const char* p) {
    struct stat st{};
    return p && stat(p, &st) == 0;
}

bool verify_so_elf_abi(const char* so_path, char* out_err, size_t out_err_len) {
    struct stat st{};
    if (stat(so_path, &st) != 0) {
        char buf[256];
        std::snprintf(buf, sizeof(buf), "Renderer library not found: %s", so_path);
        copy_cstr(out_err, out_err_len, buf);
        return false;
    }
    if (!S_ISREG(st.st_mode)) {
        copy_cstr(out_err, out_err_len, "Renderer library path is not a regular file.");
        return false;
    }
    if (st.st_size < 64) {
        copy_cstr(out_err, out_err_len, "Renderer library is truncated or empty (<64 bytes).");
        return false;
    }

    FILE* fp = std::fopen(so_path, "rb");
    if (!fp) {
        copy_cstr(out_err, out_err_len, "Cannot open renderer library for ELF validation.");
        return false;
    }
    uint8_t hdr[20] = {0};
    size_t read_n = std::fread(hdr, 1, sizeof(hdr), fp);
    std::fclose(fp);
    if (read_n < sizeof(hdr)) {
        copy_cstr(out_err, out_err_len, "Failed to read ELF header from renderer library.");
        return false;
    }
    if (hdr[0] != 0x7f || hdr[1] != 'E' || hdr[2] != 'L' || hdr[3] != 'F') {
        copy_cstr(out_err, out_err_len, "Invalid renderer library: missing ELF magic header.");
        return false;
    }
    const uint8_t elf_class = hdr[4]; // 1 = ELF32, 2 = ELF64
    const uint8_t elf_data = hdr[5];  // 1 = little-endian
    if (elf_data != 1) {
        copy_cstr(out_err, out_err_len, "Unsupported renderer library endianness (expected little-endian ELF).");
        return false;
    }
    const uint16_t e_type = static_cast<uint16_t>(hdr[16]) | (static_cast<uint16_t>(hdr[17]) << 8);
    const uint16_t e_machine = static_cast<uint16_t>(hdr[18]) | (static_cast<uint16_t>(hdr[19]) << 8);
    if (e_type != 3) { // ET_DYN
        copy_cstr(out_err, out_err_len, "Renderer library is not an ELF shared object (ET_DYN).");
        return false;
    }

    const int32_t expected_bits = NEXORA_POINTER_BITS;
    if (expected_bits == 64) {
        if (elf_class != 2 || e_machine != 183) { // ELFCLASS64 + EM_AARCH64
            char buf[256];
            std::snprintf(buf, sizeof(buf),
                          "ABI mismatch for %s: expected ELF64 arm64-v8a (EM_AARCH64=183), got class=%u machine=%u.",
                          NEXORA_ABI_NAME, elf_class, e_machine);
            copy_cstr(out_err, out_err_len, buf);
            return false;
        }
    } else if (expected_bits == 32) {
        if (elf_class != 1 || e_machine != 40) { // ELFCLASS32 + EM_ARM
            char buf[256];
            std::snprintf(buf, sizeof(buf),
                          "ABI mismatch for %s: expected ELF32 armeabi-v7a (EM_ARM=40), got class=%u machine=%u.",
                          NEXORA_ABI_NAME, elf_class, e_machine);
            copy_cstr(out_err, out_err_len, buf);
            return false;
        }
    }
    return true;
}

void unload_backend_locked() {
    if (g_state.backend_handle) {
        dlclose(g_state.backend_handle);
        g_state.backend_handle = nullptr;
    }
    g_state.backend_loaded = false;
    g_state.backend_id[0] = '\0';
    g_state.backend_lib[0] = '\0';
}

void detach_window_locked() {
    if (g_state.display != EGL_NO_DISPLAY) {
        eglMakeCurrent(g_state.display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
        if (g_state.context != EGL_NO_CONTEXT) {
            eglDestroyContext(g_state.display, g_state.context);
            g_state.context = EGL_NO_CONTEXT;
        }
        if (g_state.surface != EGL_NO_SURFACE) {
            eglDestroySurface(g_state.display, g_state.surface);
            g_state.surface = EGL_NO_SURFACE;
        }
        eglTerminate(g_state.display);
        g_state.display = EGL_NO_DISPLAY;
    }
    if (g_state.window) {
        ANativeWindow_release(static_cast<ANativeWindow*>(g_state.window));
        g_state.window = nullptr;
    }
    g_state.surface_attached = false;
    g_state.context_active = false;
    g_state.width = 0;
    g_state.height = 0;
    g_state.frames_presented = 0;
    g_state.gl_vendor[0] = '\0';
    g_state.gl_renderer[0] = '\0';
    g_state.gl_version[0] = '\0';
}

bool compile_and_link_shader(const char* vertex_src, const char* fragment_src, char* out_log, size_t out_log_len) {
    auto compile = [&](GLenum type, const char* src) -> GLuint {
        GLuint s = glCreateShader(type);
        if (s == 0) {
            copy_cstr(out_log, out_log_len, "glCreateShader returned 0");
            return 0;
        }
        glShaderSource(s, 1, &src, nullptr);
        glCompileShader(s);
        GLint compiled = 0;
        glGetShaderiv(s, GL_COMPILE_STATUS, &compiled);
        if (!compiled) {
            if (out_log && out_log_len > 0) {
                glGetShaderInfoLog(s, static_cast<GLsizei>(out_log_len), nullptr, out_log);
                out_log[out_log_len - 1] = '\0';
            }
            glDeleteShader(s);
            return 0;
        }
        return s;
    };

    GLuint vs = compile(GL_VERTEX_SHADER, vertex_src);
    if (!vs) return false;
    GLuint fs = compile(GL_FRAGMENT_SHADER, fragment_src);
    if (!fs) {
        glDeleteShader(vs);
        return false;
    }

    GLuint prog = glCreateProgram();
    if (prog == 0) {
        copy_cstr(out_log, out_log_len, "glCreateProgram returned 0");
        glDeleteShader(vs);
        glDeleteShader(fs);
        return false;
    }
    glAttachShader(prog, vs);
    glAttachShader(prog, fs);
    glLinkProgram(prog);
    GLint linked = 0;
    glGetProgramiv(prog, GL_LINK_STATUS, &linked);
    if (!linked) {
        if (out_log && out_log_len > 0) {
            glGetProgramInfoLog(prog, static_cast<GLsizei>(out_log_len), nullptr, out_log);
            out_log[out_log_len - 1] = '\0';
        }
    } else {
        copy_cstr(out_log, out_log_len, "OK");
    }
    glDeleteProgram(prog);
    glDeleteShader(vs);
    glDeleteShader(fs);
    return linked == GL_TRUE;
}

void parse_gles_version(const char* version_str, int32_t* major_out, int32_t* minor_out) {
    *major_out = 0;
    *minor_out = 0;
    if (!version_str) return;
    const char* p = std::strstr(version_str, "ES ");
    if (!p) {
        p = version_str;
    } else {
        p += 3;
    }
    int maj = 0;
    int min = 0;
    if (std::sscanf(p, "%d.%d", &maj, &min) == 2) {
        *major_out = maj;
        *minor_out = min;
    }
}

void probe_vulkan_runtime(NexoraGraphicsCaps* out_caps) {
    // Dynamically probe libvulkan.so so devices without Vulkan never fail to load nexora_renderer.so.
    dlerror();
    void* vk = dlopen("libvulkan.so", RTLD_NOW | RTLD_LOCAL);
    if (!vk) {
        out_caps->vulkan_supported = false;
        const char* dl_err = dlerror();
        copy_cstr(out_caps->vulkan_driver, sizeof(out_caps->vulkan_driver),
                  dl_err ? dl_err : "libvulkan.so unavailable");
        return;
    }

    using PFN_vkVoidFunction = void (*)();
    using PFN_vkGetInstanceProcAddr = PFN_vkVoidFunction (*)(void*, const char*);
    auto get_proc = reinterpret_cast<PFN_vkGetInstanceProcAddr>(dlsym(vk, "vkGetInstanceProcAddr"));
    if (!get_proc) {
        dlclose(vk);
        out_caps->vulkan_supported = false;
        copy_cstr(out_caps->vulkan_driver, sizeof(out_caps->vulkan_driver), "vkGetInstanceProcAddr missing");
        return;
    }

    struct VkApplicationInfo {
        int sType;
        const void* pNext;
        const char* pApplicationName;
        uint32_t applicationVersion;
        const char* pEngineName;
        uint32_t engineVersion;
        uint32_t apiVersion;
    };
    struct VkInstanceCreateInfo {
        int sType;
        const void* pNext;
        uint32_t flags;
        const VkApplicationInfo* pApplicationInfo;
        uint32_t enabledLayerCount;
        const char* const* ppEnabledLayerNames;
        uint32_t enabledExtensionCount;
        const char* const* ppEnabledExtensionNames;
    };
    struct VkPhysicalDeviceProperties {
        uint32_t apiVersion;
        uint32_t driverVersion;
        uint32_t vendorID;
        uint32_t deviceID;
        int deviceType;
        char deviceName[256];
        uint8_t pipelineCacheUUID[16];
        uint8_t _rest[1024];
    };
    struct VkExtensionProperties {
        char extensionName[256];
        uint32_t specVersion;
    };

    using PFN_vkCreateInstance = int (*)(const VkInstanceCreateInfo*, const void*, void**);
    using PFN_vkDestroyInstance = void (*)(void*, const void*);
    using PFN_vkEnumeratePhysicalDevices = int (*)(void*, uint32_t*, void**);
    using PFN_vkGetPhysicalDeviceProperties = void (*)(void*, VkPhysicalDeviceProperties*);
    using PFN_vkEnumerateDeviceExtensionProperties = int (*)(void*, const char*, uint32_t*, VkExtensionProperties*);

    auto vk_create_instance = reinterpret_cast<PFN_vkCreateInstance>(get_proc(nullptr, "vkCreateInstance"));
    if (!vk_create_instance) {
        dlclose(vk);
        out_caps->vulkan_supported = false;
        return;
    }

    VkApplicationInfo app_info{};
    app_info.sType = 0; // VK_STRUCTURE_TYPE_APPLICATION_INFO
    app_info.pApplicationName = "NexoraLauncher";
    app_info.apiVersion = (1u << 22) | (1u << 12); // Vulkan 1.1 request

    VkInstanceCreateInfo ci{};
    ci.sType = 1; // VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO
    ci.pApplicationInfo = &app_info;

    void* instance = nullptr;
    if (vk_create_instance(&ci, nullptr, &instance) != 0 || !instance) {
        app_info.apiVersion = (1u << 22); // Fallback to Vulkan 1.0
        if (vk_create_instance(&ci, nullptr, &instance) != 0 || !instance) {
            dlclose(vk);
            out_caps->vulkan_supported = false;
            copy_cstr(out_caps->vulkan_driver, sizeof(out_caps->vulkan_driver), "vkCreateInstance failed");
            return;
        }
    }

    auto vk_enum_devices = reinterpret_cast<PFN_vkEnumeratePhysicalDevices>(get_proc(instance, "vkEnumeratePhysicalDevices"));
    auto vk_get_props = reinterpret_cast<PFN_vkGetPhysicalDeviceProperties>(get_proc(instance, "vkGetPhysicalDeviceProperties"));
    auto vk_enum_exts = reinterpret_cast<PFN_vkEnumerateDeviceExtensionProperties>(get_proc(instance, "vkEnumerateDeviceExtensionProperties"));
    auto vk_destroy_instance = reinterpret_cast<PFN_vkDestroyInstance>(get_proc(instance, "vkDestroyInstance"));

    uint32_t count = 0;
    if (vk_enum_devices && vk_enum_devices(instance, &count, nullptr) == 0 && count > 0) {
        void* phys = nullptr;
        uint32_t one = 1;
        if (vk_enum_devices(instance, &one, &phys) == 0 && phys && vk_get_props) {
            VkPhysicalDeviceProperties props{};
            vk_get_props(phys, &props);
            out_caps->vulkan_supported = true;
            out_caps->vulkan_api_major = static_cast<int32_t>((props.apiVersion >> 22) & 0x7fu);
            out_caps->vulkan_api_minor = static_cast<int32_t>((props.apiVersion >> 12) & 0x3ffu);
            out_caps->vulkan_api_patch = static_cast<int32_t>(props.apiVersion & 0xfffu);
            copy_cstr(out_caps->vulkan_driver, sizeof(out_caps->vulkan_driver), props.deviceName);

            if (vk_enum_exts) {
                uint32_t ext_count = 0;
                if (vk_enum_exts(phys, nullptr, &ext_count, nullptr) == 0 && ext_count > 0) {
                    out_caps->vulkan_extension_count = static_cast<int32_t>(ext_count);
                    uint32_t cap = ext_count > 24 ? 24 : ext_count;
                    auto* exts = static_cast<VkExtensionProperties*>(
                        std::calloc(cap, sizeof(VkExtensionProperties)));
                    if (exts && vk_enum_exts(phys, nullptr, &cap, exts) == 0) {
                        size_t offset = 0;
                        for (uint32_t i = 0; i < cap; ++i) {
                            int written = std::snprintf(
                                out_caps->vulkan_extensions + offset,
                                sizeof(out_caps->vulkan_extensions) - offset,
                                "%s%s",
                                i == 0 ? "" : ",",
                                exts[i].extensionName);
                            if (written <= 0 || static_cast<size_t>(written) >= sizeof(out_caps->vulkan_extensions) - offset) {
                                break;
                            }
                            offset += static_cast<size_t>(written);
                        }
                    }
                    std::free(exts);
                }
            }
        }
    }

    if (vk_destroy_instance) {
        vk_destroy_instance(instance, nullptr);
    }
    dlclose(vk);
}
#else
void unload_backend_locked() {
    g_state.backend_handle = nullptr;
    g_state.backend_loaded = false;
    g_state.backend_id[0] = '\0';
    g_state.backend_lib[0] = '\0';
}

void detach_window_locked() {
    g_state.window = nullptr;
    g_state.surface_attached = false;
    g_state.context_active = false;
    g_state.width = 0;
    g_state.height = 0;
    g_state.frames_presented = 0;
    g_state.gl_vendor[0] = '\0';
    g_state.gl_renderer[0] = '\0';
    g_state.gl_version[0] = '\0';
}
#endif

} // namespace

extern "C" bool nexora_renderer_get_status(NexoraRendererStatus* out_status) {
    if (!out_status) {
        return false;
    }
    std::memset(out_status, 0, sizeof(NexoraRendererStatus));
    std::lock_guard<std::mutex> lock(g_mu);
    copy_cstr(out_status->abi, sizeof(out_status->abi), NEXORA_ABI_NAME);
    out_status->backend_loaded = g_state.backend_loaded;
    copy_cstr(out_status->loaded_backend_id, sizeof(out_status->loaded_backend_id), g_state.backend_id);
    copy_cstr(out_status->loaded_backend_lib, sizeof(out_status->loaded_backend_lib), g_state.backend_lib);
    out_status->surface_attached = g_state.surface_attached;
    out_status->context_active = g_state.context_active;
    out_status->renderer_active = g_state.context_active && g_state.surface_attached && g_state.frames_presented > 0;
    out_status->surface_width = g_state.width;
    out_status->surface_height = g_state.height;
    out_status->frames_presented = g_state.frames_presented;
    copy_cstr(out_status->gl_vendor, sizeof(out_status->gl_vendor), g_state.gl_vendor);
    copy_cstr(out_status->gl_renderer, sizeof(out_status->gl_renderer), g_state.gl_renderer);
    copy_cstr(out_status->gl_version, sizeof(out_status->gl_version), g_state.gl_version);
    copy_cstr(out_status->last_error, sizeof(out_status->last_error), g_state.last_error);
    return true;
}

extern "C" void nexora_renderer_get_last_error(char* out_buf, size_t out_len) {
    if (!out_buf || out_len == 0) {
        return;
    }
    std::lock_guard<std::mutex> lock(g_mu);
    copy_cstr(out_buf, out_len, g_state.last_error);
}

extern "C" bool nexora_renderer_probe_caps(NexoraGraphicsCaps* out_caps) {
    if (!out_caps) {
        return false;
    }
    std::memset(out_caps, 0, sizeof(NexoraGraphicsCaps));
    copy_cstr(out_caps->abi, sizeof(out_caps->abi), NEXORA_ABI_NAME);
    out_caps->pointer_bits = NEXORA_POINTER_BITS;

    {
        std::lock_guard<std::mutex> lock(g_mu);
        out_caps->backend_loaded = g_state.backend_loaded;
        copy_cstr(out_caps->loaded_backend_id, sizeof(out_caps->loaded_backend_id), g_state.backend_id);
        copy_cstr(out_caps->loaded_backend_lib, sizeof(out_caps->loaded_backend_lib), g_state.backend_lib);
        out_caps->surface_attached = g_state.surface_attached;
        out_caps->context_active = g_state.context_active;
        out_caps->renderer_active = g_state.context_active && g_state.surface_attached && g_state.frames_presented > 0;
        out_caps->surface_width = g_state.width;
        out_caps->surface_height = g_state.height;
        out_caps->frames_presented = g_state.frames_presented;
    }

#ifndef __ANDROID__
    out_caps->egl_available = false;
    out_caps->vulkan_supported = false;
    copy_cstr(out_caps->error, sizeof(out_caps->error),
              "EGL/Vulkan hardware probe is only available on Android runtime.");
    return false;
#else
    const char* virgl_socket = std::getenv("VTEST_SOCKET_NAME");
    out_caps->has_virgl_socket = (virgl_socket && path_exists(virgl_socket)) ||
                                 path_exists("/tmp/.virgl_test") ||
                                 path_exists("/dev/dri/renderD128");
    out_caps->has_turnip_icd = path_exists("/data/local/tmp/turnip_icd.json") ||
                               std::getenv("VK_ICD_FILENAMES") != nullptr;

    EGLDisplay display = eglGetDisplay(EGL_DEFAULT_DISPLAY);
    if (display == EGL_NO_DISPLAY) {
        EGLint err = eglGetError();
        std::snprintf(out_caps->error, sizeof(out_caps->error),
                      "eglGetDisplay returned EGL_NO_DISPLAY: %s (0x%04x)",
                      egl_error_name(err), static_cast<unsigned int>(err));
        std::lock_guard<std::mutex> lock(g_mu);
        set_error_locked(out_caps->error);
        return false;
    }

    EGLint major = 0;
    EGLint minor = 0;
    if (!eglInitialize(display, &major, &minor)) {
        EGLint err = eglGetError();
        std::snprintf(out_caps->error, sizeof(out_caps->error),
                      "eglInitialize failed: %s (0x%04x)",
                      egl_error_name(err), static_cast<unsigned int>(err));
        std::lock_guard<std::mutex> lock(g_mu);
        set_error_locked(out_caps->error);
        return false;
    }

    out_caps->egl_available = true;
    out_caps->egl_major = major;
    out_caps->egl_minor = minor;
    copy_cstr(out_caps->egl_vendor, sizeof(out_caps->egl_vendor), eglQueryString(display, EGL_VENDOR));
    copy_cstr(out_caps->egl_extensions, sizeof(out_caps->egl_extensions), eglQueryString(display, EGL_EXTENSIONS));

    const EGLint config_attribs[] = {
        EGL_RENDERABLE_TYPE, EGL_OPENGL_ES2_BIT,
        EGL_SURFACE_TYPE, EGL_PBUFFER_BIT,
        EGL_RED_SIZE, 8,
        EGL_GREEN_SIZE, 8,
        EGL_BLUE_SIZE, 8,
        EGL_NONE
    };

    EGLConfig config = nullptr;
    EGLint num_configs = 0;
    if (!eglChooseConfig(display, config_attribs, &config, 1, &num_configs) || num_configs < 1) {
        EGLint err = eglGetError();
        std::snprintf(out_caps->error, sizeof(out_caps->error),
                      "eglChooseConfig found no ES2 Pbuffer config: %s (0x%04x)",
                      egl_error_name(err), static_cast<unsigned int>(err));
        eglTerminate(display);
        std::lock_guard<std::mutex> lock(g_mu);
        set_error_locked(out_caps->error);
        return false;
    }

    const EGLint pbuffer_attribs[] = { EGL_WIDTH, 16, EGL_HEIGHT, 16, EGL_NONE };
    EGLSurface surface = eglCreatePbufferSurface(display, config, pbuffer_attribs);
    if (surface == EGL_NO_SURFACE) {
        EGLint err = eglGetError();
        std::snprintf(out_caps->error, sizeof(out_caps->error),
                      "eglCreatePbufferSurface failed: %s (0x%04x)",
                      egl_error_name(err), static_cast<unsigned int>(err));
        eglTerminate(display);
        std::lock_guard<std::mutex> lock(g_mu);
        set_error_locked(out_caps->error);
        return false;
    }

    EGLint ctx_attribs_es3[] = { EGL_CONTEXT_CLIENT_VERSION, 3, EGL_NONE };
    EGLint ctx_attribs_es2[] = { EGL_CONTEXT_CLIENT_VERSION, 2, EGL_NONE };
    EGLContext context = eglCreateContext(display, config, EGL_NO_CONTEXT, ctx_attribs_es3);
    if (context == EGL_NO_CONTEXT) {
        context = eglCreateContext(display, config, EGL_NO_CONTEXT, ctx_attribs_es2);
    }
    if (context == EGL_NO_CONTEXT) {
        EGLint err = eglGetError();
        std::snprintf(out_caps->error, sizeof(out_caps->error),
                      "eglCreateContext failed: %s (0x%04x)",
                      egl_error_name(err), static_cast<unsigned int>(err));
        eglDestroySurface(display, surface);
        eglTerminate(display);
        std::lock_guard<std::mutex> lock(g_mu);
        set_error_locked(out_caps->error);
        return false;
    }

    // Save current thread context so probing never breaks an active window binding on the same thread.
    EGLDisplay prev_display = eglGetCurrentDisplay();
    EGLSurface prev_draw = eglGetCurrentSurface(EGL_DRAW);
    EGLSurface prev_read = eglGetCurrentSurface(EGL_READ);
    EGLContext prev_ctx = eglGetCurrentContext();

    if (eglMakeCurrent(display, surface, surface, context)) {
        copy_cstr(out_caps->gl_vendor, sizeof(out_caps->gl_vendor),
                  reinterpret_cast<const char*>(glGetString(GL_VENDOR)));
        copy_cstr(out_caps->gl_renderer, sizeof(out_caps->gl_renderer),
                  reinterpret_cast<const char*>(glGetString(GL_RENDERER)));
        const char* ver_str = reinterpret_cast<const char*>(glGetString(GL_VERSION));
        copy_cstr(out_caps->gl_version, sizeof(out_caps->gl_version), ver_str);
        parse_gles_version(ver_str, &out_caps->gles_major, &out_caps->gles_minor);
        copy_cstr(out_caps->gl_extensions_summary, sizeof(out_caps->gl_extensions_summary),
                  reinterpret_cast<const char*>(glGetString(GL_EXTENSIONS)));
        eglMakeCurrent(display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
    } else {
        EGLint err = eglGetError();
        std::snprintf(out_caps->error, sizeof(out_caps->error),
                      "eglMakeCurrent failed during probe: %s (0x%04x)",
                      egl_error_name(err), static_cast<unsigned int>(err));
    }

    eglDestroyContext(display, context);
    eglDestroySurface(display, surface);
    // Avoid terminating the shared default display if a live window context is bound to it.
    bool has_live_window = false;
    {
        std::lock_guard<std::mutex> lock(g_mu);
        has_live_window = (g_state.display == display && g_state.surface_attached);
    }
    if (!has_live_window) {
        eglTerminate(display);
    } else if (prev_display != EGL_NO_DISPLAY && prev_ctx != EGL_NO_CONTEXT) {
        eglMakeCurrent(prev_display, prev_draw, prev_read, prev_ctx);
    }

    probe_vulkan_runtime(out_caps);

    LOGI("Probed GPU: %s (%s) Vulkan=%d(%d.%d) ABI=%s",
         out_caps->gl_renderer,
         out_caps->gl_version,
         out_caps->vulkan_supported ? 1 : 0,
         out_caps->vulkan_api_major,
         out_caps->vulkan_api_minor,
         out_caps->abi);
    return out_caps->gl_version[0] != '\0';
#endif
}

extern "C" bool nexora_renderer_load_backend(
    const char* backend_id,
    const char* so_path,
    char* out_error,
    size_t out_error_len
) {
    if (!backend_id || backend_id[0] == '\0' || !so_path || so_path[0] == '\0') {
        copy_cstr(out_error, out_error_len, "Invalid backend id or shared library path");
        std::lock_guard<std::mutex> lock(g_mu);
        set_error_locked("Invalid backend id or shared library path");
        return false;
    }
#ifndef __ANDROID__
    copy_cstr(out_error, out_error_len,
              "Dynamic Android renderer loading (dlopen) is only available on Android runtime.");
    std::lock_guard<std::mutex> lock(g_mu);
    set_error_locked("Dynamic Android renderer loading (dlopen) is only available on Android runtime.");
    return false;
#else
    char elf_err[256] = {0};
    if (!verify_so_elf_abi(so_path, elf_err, sizeof(elf_err))) {
        copy_cstr(out_error, out_error_len, elf_err);
        std::lock_guard<std::mutex> lock(g_mu);
        set_error_locked(elf_err);
        return false;
    }

    std::lock_guard<std::mutex> lock(g_mu);
    unload_backend_locked();
    dlerror(); // Clear previous error
    void* handle = dlopen(so_path, RTLD_NOW | RTLD_LOCAL);
    if (!handle) {
        const char* dl_err = dlerror();
        const char* msg = dl_err ? dl_err : "dlopen failed with null error";
        copy_cstr(out_error, out_error_len, msg);
        set_error_locked(msg);
        return false;
    }
    g_state.backend_handle = handle;
    g_state.backend_loaded = true;
    copy_cstr(g_state.backend_id, sizeof(g_state.backend_id), backend_id);
    copy_cstr(g_state.backend_lib, sizeof(g_state.backend_lib), so_path);
    g_state.last_error[0] = '\0';
    LOGI("Loaded renderer backend '%s' from %s (context/frame still required before active)", backend_id, so_path);
    return true;
#endif
}

extern "C" void nexora_renderer_unload_backend(void) {
    std::lock_guard<std::mutex> lock(g_mu);
    unload_backend_locked();
}

extern "C" bool nexora_renderer_attach_window(void* native_window, int32_t width, int32_t height) {
    std::lock_guard<std::mutex> lock(g_mu);
    if (!native_window || width <= 0 || height <= 0) {
        set_error_locked("Invalid ANativeWindow or non-positive surface dimensions.");
        return false;
    }

    detach_window_locked();

#ifndef __ANDROID__
    set_error_locked("EGL window attachment is only available on Android runtime.");
    return false;
#else
    EGLDisplay display = eglGetDisplay(EGL_DEFAULT_DISPLAY);
    if (display == EGL_NO_DISPLAY) {
        set_egl_error_locked("eglGetDisplay", eglGetError());
        return false;
    }
    EGLint egl_maj = 0;
    EGLint egl_min = 0;
    if (!eglInitialize(display, &egl_maj, &egl_min)) {
        set_egl_error_locked("eglInitialize", eglGetError());
        return false;
    }

    const EGLint cfg_preferred_full[] = {
        EGL_RENDERABLE_TYPE, EGL_OPENGL_ES2_BIT,
        EGL_SURFACE_TYPE, EGL_WINDOW_BIT,
        EGL_RED_SIZE, 8, EGL_GREEN_SIZE, 8, EGL_BLUE_SIZE, 8,
        EGL_DEPTH_SIZE, 24, EGL_STENCIL_SIZE, 8,
        EGL_NONE
    };
    const EGLint cfg_fallbacks[3][13] = {
        // Fallback 1: RGBA8 + D24 (no stencil requirement)
        {
            EGL_RENDERABLE_TYPE, EGL_OPENGL_ES2_BIT,
            EGL_SURFACE_TYPE, EGL_WINDOW_BIT,
            EGL_RED_SIZE, 8, EGL_GREEN_SIZE, 8, EGL_BLUE_SIZE, 8,
            EGL_DEPTH_SIZE, 24, EGL_NONE
        },
        // Fallback 2: RGBA8 + D16
        {
            EGL_RENDERABLE_TYPE, EGL_OPENGL_ES2_BIT,
            EGL_SURFACE_TYPE, EGL_WINDOW_BIT,
            EGL_RED_SIZE, 8, EGL_GREEN_SIZE, 8, EGL_BLUE_SIZE, 8,
            EGL_DEPTH_SIZE, 16, EGL_NONE
        },
        // Fallback 3: RGB565 + D16 (older GPUs)
        {
            EGL_RENDERABLE_TYPE, EGL_OPENGL_ES2_BIT,
            EGL_SURFACE_TYPE, EGL_WINDOW_BIT,
            EGL_RED_SIZE, 5, EGL_GREEN_SIZE, 6, EGL_BLUE_SIZE, 5,
            EGL_DEPTH_SIZE, 16, EGL_NONE
        }
    };

    EGLConfig config = nullptr;
    EGLint num_configs = 0;
    bool got_cfg = eglChooseConfig(display, cfg_preferred_full, &config, 1, &num_configs) && num_configs >= 1;
    if (!got_cfg) {
        for (int i = 0; i < 3; ++i) {
            if (eglChooseConfig(display, cfg_fallbacks[i], &config, 1, &num_configs) && num_configs >= 1) {
                got_cfg = true;
                LOGW("Using fallback EGL config candidate #%d", i + 1);
                break;
            }
        }
    }
    if (!got_cfg) {
        set_egl_error_locked("eglChooseConfig(window)", eglGetError());
        eglTerminate(display);
        return false;
    }

    EGLSurface surface = eglCreateWindowSurface(
        display, config, reinterpret_cast<EGLNativeWindowType>(native_window), nullptr);
    if (surface == EGL_NO_SURFACE) {
        set_egl_error_locked("eglCreateWindowSurface", eglGetError());
        eglTerminate(display);
        return false;
    }

    EGLint ctx_es3[] = { EGL_CONTEXT_CLIENT_VERSION, 3, EGL_NONE };
    EGLint ctx_es2[] = { EGL_CONTEXT_CLIENT_VERSION, 2, EGL_NONE };
    EGLContext context = eglCreateContext(display, config, EGL_NO_CONTEXT, ctx_es3);
    if (context == EGL_NO_CONTEXT) {
        LOGW("OpenGL ES 3 context unavailable (0x%04x), falling back to ES 2", static_cast<unsigned int>(eglGetError()));
        context = eglCreateContext(display, config, EGL_NO_CONTEXT, ctx_es2);
    }
    if (context == EGL_NO_CONTEXT) {
        set_egl_error_locked("eglCreateContext", eglGetError());
        eglDestroySurface(display, surface);
        eglTerminate(display);
        return false;
    }

    if (!eglMakeCurrent(display, surface, surface, context)) {
        set_egl_error_locked("eglMakeCurrent", eglGetError());
        eglDestroyContext(display, context);
        eglDestroySurface(display, surface);
        eglTerminate(display);
        return false;
    }

    EGLint actual_w = width;
    EGLint actual_h = height;
    eglQuerySurface(display, surface, EGL_WIDTH, &actual_w);
    eglQuerySurface(display, surface, EGL_HEIGHT, &actual_h);
    if (actual_w <= 0) actual_w = width;
    if (actual_h <= 0) actual_h = height;

    glViewport(0, 0, actual_w, actual_h);

    // Ownership of native_window is now transferred to g_state (released in detach_window_locked).
    g_state.window = native_window;
    g_state.display = display;
    g_state.surface = surface;
    g_state.context = context;
    g_state.width = actual_w;
    g_state.height = actual_h;
    g_state.surface_attached = true;
    g_state.context_active = true;
    g_state.frames_presented = 0;
    g_state.last_error[0] = '\0';
    copy_cstr(g_state.gl_vendor, sizeof(g_state.gl_vendor), reinterpret_cast<const char*>(glGetString(GL_VENDOR)));
    copy_cstr(g_state.gl_renderer, sizeof(g_state.gl_renderer), reinterpret_cast<const char*>(glGetString(GL_RENDERER)));
    copy_cstr(g_state.gl_version, sizeof(g_state.gl_version), reinterpret_cast<const char*>(glGetString(GL_VERSION)));

    // Release binding from the Android UI thread so the JVM/LWJGL render thread can claim the
    // EGLSurface/EGLContext cleanly without hitting EGL_BAD_ACCESS.
    eglMakeCurrent(display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);

    LOGI("Attached native window %dx%d (EGL %d.%d, vendor=%s, renderer=%s, GL=%s, abi=%s) and released UI-thread binding",
         actual_w, actual_h, egl_maj, egl_min, g_state.gl_vendor, g_state.gl_renderer, g_state.gl_version, NEXORA_ABI_NAME);
    return true;
#endif
}

extern "C" bool nexora_renderer_resize(int32_t width, int32_t height) {
    std::lock_guard<std::mutex> lock(g_mu);
    if (width <= 0 || height <= 0) {
        set_error_locked("Resize ignored: non-positive surface dimensions.");
        return false;
    }
#ifdef __ANDROID__
    if (!g_state.surface_attached || g_state.display == EGL_NO_DISPLAY || g_state.surface == EGL_NO_SURFACE) {
        set_error_locked("Resize failed: no EGL window surface attached.");
        return false;
    }

    EGLint actual_w = width;
    EGLint actual_h = height;
    if (!eglQuerySurface(g_state.display, g_state.surface, EGL_WIDTH, &actual_w) ||
        !eglQuerySurface(g_state.display, g_state.surface, EGL_HEIGHT, &actual_h)) {
        EGLint err = eglGetError();
        set_egl_error_locked("eglQuerySurface(resize)", err);
        if (err == EGL_BAD_SURFACE || err == EGL_CONTEXT_LOST) {
            g_state.surface_attached = false;
            g_state.context_active = false;
        }
        return false;
    }

    if (actual_w <= 0) actual_w = width;
    if (actual_h <= 0) actual_h = height;
    g_state.width = actual_w;
    g_state.height = actual_h;

    if (g_state.context != EGL_NO_CONTEXT && eglGetCurrentContext() == g_state.context) {
        glViewport(0, 0, actual_w, actual_h);
    }
    LOGI("Resized EGL surface to %dx%d", actual_w, actual_h);
    return true;
#else
    g_state.width = width;
    g_state.height = height;
    return false;
#endif
}

extern "C" bool nexora_renderer_swap_buffers(void) {
    std::lock_guard<std::mutex> lock(g_mu);
#ifdef __ANDROID__
    if (!g_state.surface_attached || g_state.display == EGL_NO_DISPLAY || g_state.surface == EGL_NO_SURFACE ||
        g_state.context == EGL_NO_CONTEXT) {
        set_error_locked("swapBuffers failed: no active EGL window surface/context.");
        return false;
    }
    if (eglSwapBuffers(g_state.display, g_state.surface) == EGL_TRUE) {
        g_state.frames_presented += 1;
        return true;
    }
    EGLint err = eglGetError();
    set_egl_error_locked("eglSwapBuffers", err);
    if (err == EGL_CONTEXT_LOST || err == EGL_BAD_SURFACE || err == EGL_BAD_NATIVE_WINDOW) {
        g_state.context_active = false;
        if (err == EGL_BAD_SURFACE || err == EGL_BAD_NATIVE_WINDOW) {
            g_state.surface_attached = false;
        }
    }
    return false;
#else
    set_error_locked("eglSwapBuffers is only available on Android runtime.");
    return false;
#endif
}

extern "C" uint32_t nexora_renderer_create_texture(int32_t width, int32_t height) {
    std::lock_guard<std::mutex> lock(g_mu);
#ifdef __ANDROID__
    if (!g_state.context_active || g_state.context == EGL_NO_CONTEXT || width <= 0 || height <= 0) {
        return 0;
    }
    GLuint tex = 0;
    glGenTextures(1, &tex);
    glBindTexture(GL_TEXTURE_2D, tex);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, width, height, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
    GLenum gl_err = glGetError();
    glBindTexture(GL_TEXTURE_2D, 0);
    if (tex == 0 || gl_err != GL_NO_ERROR) {
        if (tex != 0) glDeleteTextures(1, &tex);
        char buf[128];
        std::snprintf(buf, sizeof(buf), "create_texture failed: GL error 0x%04x", static_cast<unsigned int>(gl_err));
        set_error_locked(buf);
        return 0;
    }
    return static_cast<uint32_t>(tex);
#else
    (void)width;
    (void)height;
    return 0;
#endif
}

extern "C" void nexora_renderer_destroy_texture(uint32_t texture_id) {
    std::lock_guard<std::mutex> lock(g_mu);
#ifdef __ANDROID__
    if (texture_id != 0 && g_state.context_active && g_state.context != EGL_NO_CONTEXT) {
        GLuint tex = static_cast<GLuint>(texture_id);
        glDeleteTextures(1, &tex);
    }
#else
    (void)texture_id;
#endif
}

extern "C" uint32_t nexora_renderer_create_fbo(uint32_t color_texture_id) {
    std::lock_guard<std::mutex> lock(g_mu);
#ifdef __ANDROID__
    if (!g_state.context_active || g_state.context == EGL_NO_CONTEXT || color_texture_id == 0) {
        return 0;
    }
    GLuint fbo = 0;
    glGenFramebuffers(1, &fbo);
    glBindFramebuffer(GL_FRAMEBUFFER, fbo);
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, color_texture_id, 0);
    GLenum status = glCheckFramebufferStatus(GL_FRAMEBUFFER);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    if (status != GL_FRAMEBUFFER_COMPLETE) {
        glDeleteFramebuffers(1, &fbo);
        char buf[128];
        std::snprintf(buf, sizeof(buf), "create_fbo incomplete: status 0x%04x", static_cast<unsigned int>(status));
        set_error_locked(buf);
        return 0;
    }
    return static_cast<uint32_t>(fbo);
#else
    (void)color_texture_id;
    return 0;
#endif
}

extern "C" void nexora_renderer_destroy_fbo(uint32_t fbo_id) {
    std::lock_guard<std::mutex> lock(g_mu);
#ifdef __ANDROID__
    if (fbo_id != 0 && g_state.context_active && g_state.context != EGL_NO_CONTEXT) {
        GLuint fbo = static_cast<GLuint>(fbo_id);
        glDeleteFramebuffers(1, &fbo);
    }
#else
    (void)fbo_id;
#endif
}

extern "C" bool nexora_renderer_check_shader_compat(
    const char* vertex_src,
    const char* fragment_src,
    char* out_log,
    size_t out_log_len
) {
    if (!vertex_src || !fragment_src) {
        copy_cstr(out_log, out_log_len, "Shader sources must not be null");
        return false;
    }
#ifndef __ANDROID__
    copy_cstr(out_log, out_log_len, "Shader compilation check requires active Android GLES context.");
    return false;
#else
    std::lock_guard<std::mutex> lock(g_mu);
    if (!g_state.context_active || g_state.context == EGL_NO_CONTEXT) {
        copy_cstr(out_log, out_log_len, "No active EGL/GLES context");
        return false;
    }
    return compile_and_link_shader(vertex_src, fragment_src, out_log, out_log_len);
#endif
}

extern "C" bool nexora_renderer_render_test_frame(NexoraRenderTestResult* out_result) {
    if (!out_result) {
        return false;
    }
    std::memset(out_result, 0, sizeof(NexoraRenderTestResult));

    std::lock_guard<std::mutex> lock(g_mu);
    out_result->frames_presented = g_state.frames_presented;

#ifndef __ANDROID__
    copy_cstr(out_result->message, sizeof(out_result->message),
              "Frame presentation test requires an Android device with EGL/OpenGL ES surface.");
    set_error_locked(out_result->message);
    return false;
#else
    static const char* kTestVert =
        "attribute vec2 aPos;\n"
        "void main() { gl_Position = vec4(aPos, 0.0, 1.0); }\n";
    static const char* kTestFrag =
        "precision mediump float;\n"
        "void main() { gl_FragColor = vec4(0.043, 0.059, 0.090, 1.0); }\n";

    bool created_temp = false;
    EGLDisplay display = g_state.display;
    EGLSurface surface = g_state.surface;
    EGLContext context = g_state.context;

    if (!g_state.surface_attached || display == EGL_NO_DISPLAY || context == EGL_NO_CONTEXT || surface == EGL_NO_SURFACE) {
        display = eglGetDisplay(EGL_DEFAULT_DISPLAY);
        if (display == EGL_NO_DISPLAY || !eglInitialize(display, nullptr, nullptr)) {
            EGLint err = eglGetError();
            set_egl_error_locked("eglInitialize(test_frame)", err);
            copy_cstr(out_result->message, sizeof(out_result->message), g_state.last_error);
            return false;
        }
        const EGLint cfg_attribs[] = {
            EGL_RENDERABLE_TYPE, EGL_OPENGL_ES2_BIT,
            EGL_SURFACE_TYPE, EGL_PBUFFER_BIT,
            EGL_RED_SIZE, 8, EGL_GREEN_SIZE, 8, EGL_BLUE_SIZE, 8, EGL_NONE
        };
        EGLConfig cfg = nullptr;
        EGLint num = 0;
        if (!eglChooseConfig(display, cfg_attribs, &cfg, 1, &num) || num < 1) {
            EGLint err = eglGetError();
            set_egl_error_locked("eglChooseConfig(pbuffer)", err);
            copy_cstr(out_result->message, sizeof(out_result->message), g_state.last_error);
            eglTerminate(display);
            return false;
        }
        const EGLint pb_attribs[] = { EGL_WIDTH, 64, EGL_HEIGHT, 64, EGL_NONE };
        surface = eglCreatePbufferSurface(display, cfg, pb_attribs);
        const EGLint ctx_attribs[] = { EGL_CONTEXT_CLIENT_VERSION, 2, EGL_NONE };
        context = eglCreateContext(display, cfg, EGL_NO_CONTEXT, ctx_attribs);
        if (surface == EGL_NO_SURFACE || context == EGL_NO_CONTEXT) {
            EGLint err = eglGetError();
            set_egl_error_locked("createContext/Pbuffer(test_frame)", err);
            copy_cstr(out_result->message, sizeof(out_result->message), g_state.last_error);
            if (surface != EGL_NO_SURFACE) eglDestroySurface(display, surface);
            if (context != EGL_NO_CONTEXT) eglDestroyContext(display, context);
            eglTerminate(display);
            return false;
        }
        created_temp = true;
    }

    out_result->used_window_surface = !created_temp;
    out_result->context_created = true;
    if (!eglMakeCurrent(display, surface, surface, context)) {
        EGLint err = eglGetError();
        set_egl_error_locked("eglMakeCurrent(test_frame)", err);
        copy_cstr(out_result->message, sizeof(out_result->message), g_state.last_error);
        if (created_temp) {
            eglDestroyContext(display, context);
            eglDestroySurface(display, surface);
            eglTerminate(display);
        }
        return false;
    }
    out_result->surface_bound = true;

    // Verify texture + FBO pipeline
    GLuint tex = 0;
    glGenTextures(1, &tex);
    glBindTexture(GL_TEXTURE_2D, tex);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, 32, 32, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
    GLenum tex_err = glGetError();
    out_result->texture_ready = (tex != 0 && tex_err == GL_NO_ERROR);

    GLuint fbo = 0;
    glGenFramebuffers(1, &fbo);
    glBindFramebuffer(GL_FRAMEBUFFER, fbo);
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, tex, 0);
    out_result->fbo_ready = (glCheckFramebufferStatus(GL_FRAMEBUFFER) == GL_FRAMEBUFFER_COMPLETE);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);

    // Real GLSL shader compilation & linking check (never faked)
    char shader_log[192] = {0};
    out_result->shader_ok = compile_and_link_shader(kTestVert, kTestFrag, shader_log, sizeof(shader_log));

    GLint prev_viewport[4] = {0, 0, 0, 0};
    glGetIntegerv(GL_VIEWPORT, prev_viewport);
    if (!created_temp && g_state.width > 0 && g_state.height > 0) {
        glViewport(0, 0, g_state.width, g_state.height);
    }
    glClearColor(0.043f, 0.059f, 0.090f, 1.0f);
    glClear(GL_COLOR_BUFFER_BIT);
    out_result->frame_swapped = (eglSwapBuffers(display, surface) == EGL_TRUE);
    if (!out_result->frame_swapped) {
        EGLint err = eglGetError();
        set_egl_error_locked("eglSwapBuffers(test_frame)", err);
    } else if (!created_temp) {
        // Only count real attached window swaps toward renderer_active status.
        g_state.frames_presented += 1;
    }
    out_result->frames_presented = g_state.frames_presented;

    if (!created_temp && prev_viewport[2] > 0 && prev_viewport[3] > 0) {
        glViewport(prev_viewport[0], prev_viewport[1], prev_viewport[2], prev_viewport[3]);
    }

    glDeleteFramebuffers(1, &fbo);
    glDeleteTextures(1, &tex);

    eglMakeCurrent(display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
    if (created_temp) {
        eglDestroyContext(display, context);
        eglDestroySurface(display, surface);
        eglTerminate(display);
    }

    out_result->ok = out_result->context_created &&
                     out_result->surface_bound &&
                     out_result->texture_ready &&
                     out_result->fbo_ready &&
                     out_result->shader_ok &&
                     out_result->frame_swapped;

    if (out_result->ok) {
        copy_cstr(out_result->message, sizeof(out_result->message),
                  out_result->used_window_surface
                      ? "Window surface context, shader, FBO, and swapBuffers verified."
                      : "Offscreen Pbuffer test passed (attach a SurfaceView window before marking renderer active).");
    } else if (!out_result->shader_ok) {
        std::snprintf(out_result->message, sizeof(out_result->message),
                      "Shader compile/link failed: %s", shader_log[0] ? shader_log : "unknown GLSL error");
        set_error_locked(out_result->message);
    } else if (!out_result->frame_swapped) {
        copy_cstr(out_result->message, sizeof(out_result->message), g_state.last_error);
    } else {
        copy_cstr(out_result->message, sizeof(out_result->message), "Partial frame pipeline test failure.");
        set_error_locked(out_result->message);
    }
    return out_result->ok;
#endif
}

extern "C" void nexora_renderer_detach_window(void) {
    std::lock_guard<std::mutex> lock(g_mu);
    detach_window_locked();
}
