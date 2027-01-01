#include "nexora_jvm_host.h"
#include "nexora_renderer.h"

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cerrno>
#include <chrono>
#include <csignal>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <mutex>
#include <string>
#include <sys/stat.h>
#include <thread>
#include <unistd.h>
#include <vector>

#ifdef __ANDROID__
#include <android/log.h>
#include <dlfcn.h>
#include <jni.h>
#define JVM_LOGI(...) __android_log_print(ANDROID_LOG_INFO, "NexoraJvmHost", __VA_ARGS__)
#define JVM_LOGE(...) __android_log_print(ANDROID_LOG_ERROR, "NexoraJvmHost", __VA_ARGS__)
#else
#include <dlfcn.h>
#define JVM_LOGI(...) ((void)0)
#define JVM_LOGE(...) ((void)0)
#endif

namespace {

constexpr size_t MAX_LOG_LINES = 2000;
constexpr size_t MAX_INPUT_QUEUE = 512;

void copy_str(char* dst, size_t dst_size, const char* src) {
    if (!dst || dst_size == 0) return;
    if (!src) {
        dst[0] = '\0';
        return;
    }
    std::strncpy(dst, src, dst_size - 1);
    dst[dst_size - 1] = '\0';
}

int64_t now_epoch_ms() {
    auto now = std::chrono::system_clock::now().time_since_epoch();
    return std::chrono::duration_cast<std::chrono::milliseconds>(now).count();
}

bool contains_crash_marker(const std::string& line) {
    return line.find("OutOfMemoryError") != std::string::npos ||
           line.find("UnsatisfiedLinkError") != std::string::npos ||
           line.find("ClassNotFoundException") != std::string::npos ||
           line.find("NoClassDefFoundError") != std::string::npos ||
           line.find("FATAL ERROR") != std::string::npos ||
           line.find("hs_err_pid") != std::string::npos ||
           line.find("GLX/EGL context creation failed") != std::string::npos ||
           line.find("eglMakeCurrent failed") != std::string::npos ||
           line.find("GLFW error") != std::string::npos ||
           line.find("Crash report saved to") != std::string::npos;
}

bool contains_game_init_marker(const std::string& line) {
    return line.find("Setting user:") != std::string::npos ||
           line.find("LWJGL Version:") != std::string::npos ||
           line.find("Backend library:") != std::string::npos ||
           line.find("Reloading ResourceManager") != std::string::npos ||
           line.find("Environment: authHost=") != std::string::npos;
}

bool contains_main_menu_marker(const std::string& line) {
    return line.find("OpenAL initialized") != std::string::npos ||
           line.find("Sound engine started") != std::string::npos ||
           (line.find("Created:") != std::string::npos && line.find("textures-atlas") != std::string::npos) ||
           line.find("Narrator library for") != std::string::npos ||
           line.find("Minecraft main menu detected") != std::string::npos;
}

size_t count_classpath_entries(const std::string& cp) {
    if (cp.empty()) return 0;
    size_t count = 1;
    for (char c : cp) {
        if (c == ':') count += 1;
    }
    return count;
}

bool is_sensitive_env_key(const std::string& key) {
    std::string lower = key;
    std::transform(lower.begin(), lower.end(), lower.begin(),
                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return lower.find("token") != std::string::npos ||
           lower.find("secret") != std::string::npos ||
           lower.find("password") != std::string::npos ||
           lower.find("session") != std::string::npos ||
           lower.find("auth") != std::string::npos ||
           lower.find("key") != std::string::npos;
}

const char* classify_launch_error(const std::string& message) {
    if (message.find("OutOfMemoryError") != std::string::npos ||
        message.find("Java heap space") != std::string::npos) {
        return "OUT_OF_MEMORY";
    }
    if (message.find("EGL") != std::string::npos ||
        message.find("GLX") != std::string::npos ||
        message.find("OpenGL") != std::string::npos ||
        message.find("GLFW") != std::string::npos) {
        return "OPENGL_INIT_ERROR";
    }
    if (message.find("UnsatisfiedLinkError") != std::string::npos ||
        message.find("dlopen") != std::string::npos ||
        message.find("dlsym") != std::string::npos) {
        return "NATIVE_LOADING_ERROR";
    }
    if (message.find("ClassNotFoundException") != std::string::npos ||
        message.find("NoClassDefFoundError") != std::string::npos ||
        message.find("classpath") != std::string::npos) {
        return "MISSING_LIBRARIES";
    }
    if (message.find("JVM_ALREADY_CREATED") != std::string::npos ||
        message.find("sudah pernah dibuat") != std::string::npos) {
        return "JVM_ALREADY_CREATED";
    }
    if (message.find("libjvm") != std::string::npos ||
        message.find("JNI_CreateJavaVM") != std::string::npos) {
        return "JAVA_RUNTIME_ERROR";
    }
    return "MINECRAFT_CRASH";
}

std::string sanitize_modified_utf8(const std::string& input) {
    // JNI NewStringUTF requires Modified UTF-8 and aborts CheckJNI on invalid bytes or NUL.
    std::string out;
    out.reserve(input.size());
    size_t i = 0;
    const size_t n = input.size();
    while (i < n) {
        unsigned char c = static_cast<unsigned char>(input[i]);
        if (c == 0x00) {
            i += 1;
            continue;
        }
        if (c < 0x80) {
            out.push_back(static_cast<char>(c));
            i += 1;
        } else if ((c & 0xE0) == 0xC0 && i + 1 < n) {
            unsigned char c1 = static_cast<unsigned char>(input[i + 1]);
            if ((c1 & 0xC0) == 0x80 && c >= 0xC2) {
                out.push_back(static_cast<char>(c));
                out.push_back(static_cast<char>(c1));
                i += 2;
            } else {
                out.push_back('?');
                i += 1;
            }
        } else if ((c & 0xF0) == 0xE0 && i + 2 < n) {
            unsigned char c1 = static_cast<unsigned char>(input[i + 1]);
            unsigned char c2 = static_cast<unsigned char>(input[i + 2]);
            if ((c1 & 0xC0) == 0x80 && (c2 & 0xC0) == 0x80) {
                out.push_back(static_cast<char>(c));
                out.push_back(static_cast<char>(c1));
                out.push_back(static_cast<char>(c2));
                i += 3;
            } else {
                out.push_back('?');
                i += 1;
            }
        } else {
            // Skip 4-byte supplementary UTF-8 sequences (unsupported by Modified UTF-8 without surrogate encoding)
            // and replace invalid lead/continuation bytes safely.
            if ((c & 0xF8) == 0xF0 && i + 3 < n) {
                out.push_back('?');
                i += 4;
            } else {
                out.push_back('?');
                i += 1;
            }
        }
    }
    return out;
}

std::string json_escape(const char* src) {
    std::string out;
    if (!src) return out;
    for (const char* p = src; *p; ++p) {
        switch (*p) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (static_cast<unsigned char>(*p) >= 0x20) {
                    out.push_back(*p);
                }
                break;
        }
    }
    return sanitize_modified_utf8(out);
}

struct OwnedLaunchSpec {
    std::string instance_id;
    std::string version_id;
    std::string libjvm_path;
    std::string java_home;
    std::string ld_library_path;
    std::string game_dir;
    std::string main_class;
    std::string classpath;
    std::string natives_dir;
    std::string lwjgl_libname;
    std::string openal_libname;
    std::vector<std::string> jvm_args;
    std::vector<std::string> game_args;
    std::vector<std::pair<std::string, std::string>> env_vars;
    int32_t width = 1280;
    int32_t height = 720;
};

struct HostState {
    std::mutex mu;
    std::mutex launch_mu;
    std::mutex vm_op_mu;
    std::mutex jvm_create_mu;
    NexoraProcessSnapshot snapshot{};
    std::deque<std::string> log_ring;
    int64_t log_base_index = 0;
    std::atomic<bool> stop_requested{false};
    std::atomic<bool> pipes_running{false};
    std::atomic<bool> jvm_ever_created{false};
    std::atomic<bool> vm_destroying{false};
    std::thread launch_thread;
    std::thread stdout_thread;
    std::thread stderr_thread;
    int stdout_pipe[2] = {-1, -1};
    int stderr_pipe[2] = {-1, -1};
    int orig_stdout_fd = -1;
    int orig_stderr_fd = -1;
#ifdef __ANDROID__
    JavaVM* active_vm = nullptr;
    void* active_libjvm_handle = nullptr;
#endif
};

HostState& host() {
    static HostState instance;
    return instance;
}

std::mutex& input_mutex() {
    static std::mutex mu;
    return mu;
}

std::deque<NexoraInputEvent>& input_queue() {
    static std::deque<NexoraInputEvent> q;
    return q;
}

void append_log(const char* stream_tag, const std::string& message) {
    auto& st = host();
    std::lock_guard<std::mutex> lock(st.mu);
    std::string entry = std::string("[") + stream_tag + "] " + message;
    if (st.log_ring.size() >= MAX_LOG_LINES) {
        st.log_ring.pop_front();
        st.log_base_index += 1;
    }
    st.log_ring.push_back(entry);
    st.snapshot.log_lines_total = st.log_base_index + static_cast<int64_t>(st.log_ring.size());

    if (contains_game_init_marker(message)) {
        st.snapshot.game_init_detected = true;
    }
    if (contains_main_menu_marker(message)) {
        st.snapshot.game_init_detected = true;
        st.snapshot.main_menu_detected = true;
    }
    if (contains_crash_marker(message) && st.snapshot.crash_reason[0] == '\0') {
        st.snapshot.crash_detected = true;
        copy_str(st.snapshot.crash_reason, sizeof(st.snapshot.crash_reason), message.c_str());
    }
}

void start_pipe_reader(int read_fd, const char* tag, std::thread& out_thread) {
    out_thread = std::thread([read_fd, tag]() {
        char buf[1024];
        std::string carry;
        while (read_fd >= 0) {
            ssize_t n = ::read(read_fd, buf, sizeof(buf));
            if (n <= 0) break;
            carry.append(buf, static_cast<size_t>(n));
            size_t pos = 0;
            while ((pos = carry.find('\n')) != std::string::npos) {
                std::string line = carry.substr(0, pos);
                if (!line.empty() && line.back() == '\r') {
                    line.pop_back();
                }
                if (!line.empty()) {
                    append_log(tag, line);
                }
                carry.erase(0, pos + 1);
            }
            if (carry.size() > 4096) {
                append_log(tag, carry);
                carry.clear();
            }
        }
        if (!carry.empty()) {
            append_log(tag, carry);
        }
        if (read_fd >= 0) {
            ::close(read_fd);
        }
    });
}

void restore_stdio_pipes() {
    auto& st = host();
    if (!st.pipes_running.exchange(false)) return;
    if (st.orig_stdout_fd >= 0) {
        (void)::fflush(stdout);
        (void)::dup2(st.orig_stdout_fd, STDOUT_FILENO);
        ::close(st.orig_stdout_fd);
        st.orig_stdout_fd = -1;
    }
    if (st.orig_stderr_fd >= 0) {
        (void)::fflush(stderr);
        (void)::dup2(st.orig_stderr_fd, STDERR_FILENO);
        ::close(st.orig_stderr_fd);
        st.orig_stderr_fd = -1;
    }
    if (st.stdout_thread.joinable() && st.stdout_thread.get_id() != std::this_thread::get_id()) {
        st.stdout_thread.join();
    }
    if (st.stderr_thread.joinable() && st.stderr_thread.get_id() != std::this_thread::get_id()) {
        st.stderr_thread.join();
    }
    std::lock_guard<std::mutex> lock(st.mu);
    st.snapshot.stdout_pipe_active = false;
    st.snapshot.stderr_pipe_active = false;
}

void apply_launch_env(const OwnedLaunchSpec& spec) {
    if (!spec.java_home.empty()) {
        setenv("JAVA_HOME", spec.java_home.c_str(), 1);
    }
    if (!spec.ld_library_path.empty()) {
        setenv("LD_LIBRARY_PATH", spec.ld_library_path.c_str(), 1);
    }
    if (!spec.game_dir.empty()) {
        setenv("HOME", spec.game_dir.c_str(), 0);
        setenv("NEXORA_GAME_DIR", spec.game_dir.c_str(), 1);
        std::string tmp_dir = spec.game_dir + "/tmp";
        if (::mkdir(tmp_dir.c_str(), 0700) != 0 && errno != EEXIST) {
            std::string warn = "Failed to create TMPDIR '" + tmp_dir + "': " + std::strerror(errno);
            JVM_LOGE("%s", warn.c_str());
            append_log("NEXORA", warn);
        }
        setenv("TMPDIR", tmp_dir.c_str(), 0);
        if (::chdir(spec.game_dir.c_str()) != 0) {
            std::string err = "chdir(game_dir='" + spec.game_dir + "') failed: " + std::strerror(errno);
            JVM_LOGE("%s", err.c_str());
            append_log("NEXORA", err);
        } else {
            append_log("NEXORA", "Working directory set to: " + spec.game_dir);
        }
    }
    if (!spec.lwjgl_libname.empty()) {
        setenv("NEXORA_LWJGL_LIB", spec.lwjgl_libname.c_str(), 1);
    }
    if (!spec.openal_libname.empty()) {
        setenv("ALSOFT_DRIVERS", "opensl,null", 0);
        setenv("NEXORA_OPENAL_LIB", spec.openal_libname.c_str(), 1);
    }
    NexoraRendererStatus ren{};
    if (nexora_renderer_get_status(&ren)) {
        setenv("NEXORA_SURFACE_ATTACHED", ren.surface_attached ? "1" : "0", 1);
        setenv("NEXORA_EGL_CONTEXT_ACTIVE", ren.context_active ? "1" : "0", 1);
        setenv("NEXORA_RENDERER_ACTIVE", ren.renderer_active ? "1" : "0", 1);
        if (ren.surface_width > 0 && ren.surface_height > 0) {
            char dim[32];
            std::snprintf(dim, sizeof(dim), "%d", ren.surface_width);
            setenv("NEXORA_SURFACE_WIDTH", dim, 1);
            std::snprintf(dim, sizeof(dim), "%d", ren.surface_height);
            setenv("NEXORA_SURFACE_HEIGHT", dim, 1);
        }
        if (ren.backend_loaded && ren.loaded_backend_id[0] != '\0') {
            setenv("NEXORA_RENDERER_BACKEND", ren.loaded_backend_id, 1);
        }
        if (ren.backend_loaded && ren.loaded_backend_lib[0] != '\0') {
            setenv("NEXORA_RENDERER_LIB", ren.loaded_backend_lib, 1);
        }
        std::string backend_name = ren.loaded_backend_id[0] ? ren.loaded_backend_id : "system-egl";
        if (!ren.surface_attached || !ren.context_active) {
            std::string ren_err = "Renderer NOT ready for JVM (attached=" +
                std::string(ren.surface_attached ? "1" : "0") +
                ", context=" + std::string(ren.context_active ? "1" : "0") +
                ", lastErr=" + std::string(ren.last_error) + ")";
            JVM_LOGE("%s", ren_err.c_str());
            append_log("NEXORA", ren_err);
        } else {
            std::string ren_ok = "Renderer bridge ready for JVM/LWJGL (" +
                std::to_string(ren.surface_width) + "x" + std::to_string(ren.surface_height) +
                ", backend=" + backend_name +
                ", gl=" + std::string(ren.gl_version[0] ? ren.gl_version : "unknown") +
                ", renderer=" + std::string(ren.gl_renderer[0] ? ren.gl_renderer : "unknown") + ")";
            JVM_LOGI("%s", ren_ok.c_str());
            append_log("NEXORA", ren_ok);
        }
    }
    for (const auto& kv : spec.env_vars) {
        if (!kv.first.empty()) {
            setenv(kv.first.c_str(), kv.second.c_str(), 1);
        }
    }
}

std::string redact_game_args_for_log(const std::vector<std::string>& args) {
    std::string out;
    bool redact_next = false;
    for (size_t i = 0; i < args.size(); ++i) {
        if (i > 0) out += ' ';
        const std::string& a = args[i];
        if (redact_next) {
            out += "<REDACTED>";
            redact_next = false;
            continue;
        }
        std::string lower = a;
        std::transform(lower.begin(), lower.end(), lower.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        if (lower == "--accesstoken" || lower == "--auth_access_token" || lower == "--auth_session" ||
            lower == "--session" || lower == "--clientid" || lower == "--xuid" ||
            lower == "--password" || lower == "--secret") {
            out += a;
            redact_next = true;
            continue;
        }
        size_t eq = lower.find('=');
        if (eq != std::string::npos) {
            std::string flag = lower.substr(0, eq);
            if (flag == "--accesstoken" || flag == "--auth_access_token" || flag == "--auth_session" ||
                flag == "--session" || flag == "--clientid" || flag == "--xuid" ||
                flag == "--password" || flag == "--secret") {
                out += a.substr(0, eq + 1) + "<REDACTED>";
                continue;
            }
        }
        out += a;
    }
    return out;
}

bool has_jvm_prop_prefix(const std::vector<std::string>& opts, const std::string& prefix) {
    for (const auto& o : opts) {
        if (o.rfind(prefix, 0) == 0) return true;
    }
    return false;
}

#ifdef __ANDROID__
bool validate_elf_for_host(const char* file_path, char* out_err, size_t out_err_size) {
    if (!file_path || file_path[0] == '\0') {
        copy_str(out_err, out_err_size, "libjvm.so not found: path is empty");
        return false;
    }
    if (::access(file_path, F_OK) != 0) {
        std::string msg = std::string("libjvm.so not found: ") + file_path;
        copy_str(out_err, out_err_size, msg.c_str());
        return false;
    }
    if (::access(file_path, R_OK) != 0) {
        std::string msg = std::string("Permission denied: cannot read ") + file_path;
        copy_str(out_err, out_err_size, msg.c_str());
        return false;
    }
    FILE* fp = std::fopen(file_path, "rb");
    if (!fp) {
        std::string msg = std::string("Permission denied: fopen failed for ") + file_path;
        copy_str(out_err, out_err_size, msg.c_str());
        return false;
    }
    unsigned char hdr[20] = {};
    size_t n = std::fread(hdr, 1, sizeof(hdr), fp);
    std::fclose(fp);
    if (n < 20 || hdr[0] != 0x7F || hdr[1] != 'E' || hdr[2] != 'L' || hdr[3] != 'F') {
        std::string msg = std::string("wrong ELF class: invalid ELF header in ") + file_path;
        copy_str(out_err, out_err_size, msg.c_str());
        return false;
    }
    unsigned char elf_class = hdr[4]; // 1 = ELF32, 2 = ELF64
    bool le = (hdr[5] == 1);
    uint16_t e_machine = le
        ? static_cast<uint16_t>(hdr[18] | (hdr[19] << 8))
        : static_cast<uint16_t>((hdr[18] << 8) | hdr[19]);
#if defined(__aarch64__)
    if (elf_class != 2) {
        copy_str(out_err, out_err_size, "wrong ELF class: expected ELF64 for arm64-v8a");
        return false;
    }
    if (e_machine != 183) {
        std::string msg = "dlopen failed (ABI mismatch): expected EM_AARCH64 (183), got e_machine=" + std::to_string(e_machine);
        copy_str(out_err, out_err_size, msg.c_str());
        return false;
    }
#elif defined(__arm__)
    if (elf_class != 1) {
        copy_str(out_err, out_err_size, "wrong ELF class: expected ELF32 for armeabi-v7a");
        return false;
    }
    if (e_machine != 40) {
        std::string msg = "dlopen failed (ABI mismatch): expected EM_ARM (40), got e_machine=" + std::to_string(e_machine);
        copy_str(out_err, out_err_size, msg.c_str());
        return false;
    }
#elif defined(__x86_64__)
    if (elf_class != 2 || e_machine != 62) {
        copy_str(out_err, out_err_size, "wrong ELF class / ABI mismatch: expected x86_64 ELF64");
        return false;
    }
#elif defined(__i386__)
    if (elf_class != 1 || e_machine != 3) {
        copy_str(out_err, out_err_size, "wrong ELF class / ABI mismatch: expected i386 ELF32");
        return false;
    }
#endif
    return true;
}

std::string format_dlopen_error(const char* lib_path, const char* raw_err) {
    std::string err = raw_err ? raw_err : "unknown dlopen error";
    std::string path_str = lib_path ? lib_path : "";
    bool on_external = path_str.find("/storage/emulated/") != std::string::npos ||
        path_str.find("/Android/data/") != std::string::npos ||
        err.find("/storage/emulated/") != std::string::npos ||
        err.find("/Android/data/") != std::string::npos;
    if (on_external && (err.find("noexec") != std::string::npos ||
                        err.find("couldn't map") != std::string::npos ||
                        err.find("is not accessible for the namespace") != std::string::npos ||
                        err.find("Permission denied") != std::string::npos)) {
        return std::string("dlopen blocked on Android external storage (noexec / linker namespace) for ") +
            path_str + ": " + err + " — reinstall runtime ke penyimpanan internal aplikasi.";
    }
    if (err.find("not found") != std::string::npos || err.find("No such file") != std::string::npos) {
        return std::string("library dependency missing while loading ") + path_str + ": " + err;
    }
    if (err.find("Permission denied") != std::string::npos) {
        return std::string("Permission denied while loading ") + path_str + ": " + err;
    }
    if (err.find("wrong ELF class") != std::string::npos || err.find("EM_") != std::string::npos || err.find("has unexpected e_machine") != std::string::npos) {
        return std::string("wrong ELF class / ABI mismatch loading ") + path_str + ": " + err;
    }
    if (err.find("cannot locate symbol") != std::string::npos) {
        return std::string("UnsatisfiedLinkError loading ") + path_str + ": " + err;
    }
    if (on_external) {
        return std::string("dlopen failed on external storage for ") + path_str + ": " + err +
            " — pindahkan runtime ke penyimpanan internal aplikasi.";
    }
    return std::string("dlopen failed for ") + path_str + ": " + err;
}

const char* jni_rc_name(jint rc) {
    switch (rc) {
        case JNI_OK: return "JNI_OK";
        case JNI_ERR: return "JNI_ERR";
        case JNI_EDETACHED: return "JNI_EDETACHED";
        case JNI_EVERSION: return "JNI_EVERSION";
        case JNI_ENOMEM: return "JNI_ENOMEM";
        case JNI_EEXIST: return "JNI_EEXIST";
        case JNI_EINVAL: return "JNI_EINVAL";
        default: return "JNI_UNKNOWN";
    }
}

bool validate_java_home_dir(const char* java_home, char* out_err, size_t out_err_size) {
    if (!java_home || java_home[0] == '\0') {
        copy_str(out_err, out_err_size, "JAVA_HOME is empty");
        return false;
    }
    if (::access(java_home, F_OK) != 0) {
        std::string msg = std::string("JAVA_HOME directory not found: ") + java_home;
        copy_str(out_err, out_err_size, msg.c_str());
        return false;
    }
    if (::access(java_home, R_OK | X_OK) != 0) {
        std::string msg = std::string("Permission denied accessing JAVA_HOME: ") + java_home;
        copy_str(out_err, out_err_size, msg.c_str());
        return false;
    }
    return true;
}

std::vector<std::string> collect_jvm_search_dirs(const char* ld_library_path, const char* libjvm_path) {
    std::vector<std::string> dirs;
    if (libjvm_path && libjvm_path[0] != '\0') {
        std::string jpath(libjvm_path);
        auto slash = jpath.find_last_of('/');
        if (slash != std::string::npos) {
            dirs.push_back(jpath.substr(0, slash));
        }
    }
    if (ld_library_path && ld_library_path[0] != '\0') {
        std::string raw(ld_library_path);
        size_t start = 0;
        while (start <= raw.size()) {
            size_t colon = raw.find(':', start);
            std::string dir = (colon == std::string::npos) ? raw.substr(start) : raw.substr(start, colon - start);
            if (!dir.empty() && std::find(dirs.begin(), dirs.end(), dir) == dirs.end()) {
                dirs.push_back(dir);
            }
            if (colon == std::string::npos) break;
            start = colon + 1;
        }
    }
    return dirs;
}

std::string preload_lib_group(
    const std::vector<std::string>& dirs,
    const std::vector<const char*>& order,
    const std::vector<const char*>& critical,
    bool skip_libcpp_if_loaded
) {
    std::string preload_errors;
    for (const char* libname : order) {
        if (skip_libcpp_if_loaded && std::strcmp(libname, "libc++_shared.so") == 0) {
            dlerror();
            if (dlopen("libc++_shared.so", RTLD_NOLOAD) != nullptr) {
                JVM_LOGI("Skipping runtime libc++_shared.so because host libc++_shared.so is already loaded");
                continue;
            }
        }
        for (const auto& dir : dirs) {
            std::string candidate = dir + "/" + libname;
            if (::access(candidate.c_str(), R_OK) == 0) {
                dlerror();
                void* h = dlopen(candidate.c_str(), RTLD_NOW | RTLD_GLOBAL);
                if (!h) {
                    const char* e = dlerror();
                    const char* reason = e ? e : "unknown";
                    JVM_LOGE("Preload error for %s: %s", candidate.c_str(), reason);
                    bool is_critical = false;
                    for (const char* c : critical) {
                        if (std::strcmp(libname, c) == 0) {
                            is_critical = true;
                            break;
                        }
                    }
                    if (is_critical) {
                        if (!preload_errors.empty()) preload_errors += "; ";
                        preload_errors += std::string(libname) + ": " + reason;
                    }
                } else {
                    JVM_LOGI("Preloaded %s", candidate.c_str());
                }
                break;
            }
        }
    }
    return preload_errors;
}

std::string preload_pre_jvm_libs(const char* ld_library_path, const char* libjvm_path) {
    // Load only libraries that libjvm.so itself may depend on before dlopen(libjvm.so).
    // Avoid colliding with the APK's NDK libc++_shared.so if it is already mapped.
    auto dirs = collect_jvm_search_dirs(ld_library_path, libjvm_path);
    return preload_lib_group(
        dirs,
        {"libc++_shared.so", "libjsig.so", "libjli.so"},
        {"libjli.so"},
        true
    );
}

std::string preload_post_jvm_libs(const char* ld_library_path, const char* libjvm_path) {
    // Load OpenJDK companion libraries AFTER libjvm.so is globally mapped so DT_NEEDED: libjvm.so
    // resolves cleanly on Android 8-15 (both ARMv7 and ARM64) without Bionic LD_LIBRARY_PATH hacks.
    auto dirs = collect_jvm_search_dirs(ld_library_path, libjvm_path);
    return preload_lib_group(
        dirs,
        {
            "libverify.so",
            "libjava.so",
            "libzip.so",
            "libnet.so",
            "libnio.so",
            "libmanagement.so",
            "libawt.so",
            "libawt_headless.so",
            "libfreetype.so",
            "libfontmanager.so",
            "liblcms.so"
        },
        {"libverify.so", "libjava.so"},
        false
    );
}
#endif

void finish_process(NexoraProcessState final_state, int32_t exit_code, const char* err_msg) {
    auto& st = host();
    std::lock_guard<std::mutex> lock(st.mu);
    st.snapshot.state = final_state;
    st.snapshot.exit_code = exit_code;
    st.snapshot.jvm_alive = false;
    st.snapshot.ended_at_ms = now_epoch_ms();
    if (final_state == NEXORA_PROC_CRASHED) {
        st.snapshot.crash_detected = true;
        if (err_msg && err_msg[0] != '\0' && st.snapshot.crash_reason[0] == '\0') {
            copy_str(st.snapshot.crash_reason, sizeof(st.snapshot.crash_reason), err_msg);
        }
    }
    if (err_msg && err_msg[0] != '\0') {
        copy_str(st.snapshot.last_error, sizeof(st.snapshot.last_error), err_msg);
    }
}

#ifdef __ANDROID__
using JniCreateJavaVmFn = jint(JNICALL*)(JavaVM**, void**, void*);
using JniGetCreatedJavaVmsFn = jint(JNICALL*)(JavaVM**, jsize, jsize*);

bool detect_existing_created_vm(void* handle, JavaVM** out_vm = nullptr) {
    if (!handle) return false;
    auto get_vms = reinterpret_cast<JniGetCreatedJavaVmsFn>(dlsym(handle, "JNI_GetCreatedJavaVMs"));
    if (!get_vms) return false;
    JavaVM* existing = nullptr;
    jsize count = 0;
    jint rc = get_vms(&existing, 1, &count);
    if (rc == JNI_OK && count > 0) {
        if (out_vm) *out_vm = existing;
        return true;
    }
    return false;
}

std::string read_system_property(JNIEnv* env, const char* key) {
    jclass sys_cls = env->FindClass("java/lang/System");
    if (!sys_cls) {
        env->ExceptionClear();
        return "";
    }
    jmethodID get_prop = env->GetStaticMethodID(
        sys_cls, "getProperty", "(Ljava/lang/String;)Ljava/lang/String;"
    );
    if (!get_prop) {
        env->ExceptionClear();
        env->DeleteLocalRef(sys_cls);
        return "";
    }
    jstring jkey = env->NewStringUTF(key);
    if (!jkey || env->ExceptionCheck()) {
        env->ExceptionClear();
        env->DeleteLocalRef(sys_cls);
        return "";
    }
    auto jval = static_cast<jstring>(env->CallStaticObjectMethod(sys_cls, get_prop, jkey));
    env->DeleteLocalRef(jkey);
    env->DeleteLocalRef(sys_cls);

    if (!jval || env->ExceptionCheck()) {
        env->ExceptionClear();
        if (jval) env->DeleteLocalRef(jval);
        return "";
    }
    const char* chars = env->GetStringUTFChars(jval, nullptr);
    std::string out = chars ? chars : "";
    if (chars) {
        env->ReleaseStringUTFChars(jval, chars);
    }
    env->DeleteLocalRef(jval);
    return out;
}

int64_t read_max_memory(JNIEnv* env) {
    jclass rt_cls = env->FindClass("java/lang/Runtime");
    if (!rt_cls || env->ExceptionCheck()) {
        env->ExceptionClear();
        if (rt_cls) env->DeleteLocalRef(rt_cls);
        return -1;
    }
    jmethodID get_rt = env->GetStaticMethodID(rt_cls, "getRuntime", "()Ljava/lang/Runtime;");
    jmethodID max_mem = env->GetMethodID(rt_cls, "maxMemory", "()J");
    if (!get_rt || !max_mem || env->ExceptionCheck()) {
        env->ExceptionClear();
        env->DeleteLocalRef(rt_cls);
        return -1;
    }
    jobject rt_obj = env->CallStaticObjectMethod(rt_cls, get_rt);
    if (!rt_obj || env->ExceptionCheck()) {
        env->ExceptionClear();
        if (rt_obj) env->DeleteLocalRef(rt_obj);
        env->DeleteLocalRef(rt_cls);
        return -1;
    }
    int64_t bytes = static_cast<int64_t>(env->CallLongMethod(rt_obj, max_mem));
    if (env->ExceptionCheck()) {
        env->ExceptionClear();
        bytes = -1;
    }
    env->DeleteLocalRef(rt_obj);
    env->DeleteLocalRef(rt_cls);
    return bytes;
}

std::string to_jni_class_name(const std::string& dotted) {
    std::string out = dotted;
    std::replace(out.begin(), out.end(), '.', '/');
    return out;
}

std::string extract_pending_exception(JNIEnv* env) {
    jthrowable ex = env->ExceptionOccurred();
    if (!ex) return "";
    env->ExceptionClear();
    std::string msg = "Uncaught Java exception";

    // First try full stack trace via StringWriter + PrintWriter
    jclass sw_cls = env->FindClass("java/io/StringWriter");
    jclass pw_cls = env->FindClass("java/io/PrintWriter");
    if (sw_cls && pw_cls && !env->ExceptionCheck()) {
        jmethodID sw_init = env->GetMethodID(sw_cls, "<init>", "()V");
        jmethodID pw_init = env->GetMethodID(pw_cls, "<init>", "(Ljava/io/Writer;)V");
        jmethodID sw_to_str = env->GetMethodID(sw_cls, "toString", "()Ljava/lang/String;");
        jmethodID pw_flush = env->GetMethodID(pw_cls, "flush", "()V");
        jclass ex_cls = env->GetObjectClass(ex);
        jmethodID print_st = ex_cls ? env->GetMethodID(ex_cls, "printStackTrace", "(Ljava/io/PrintWriter;)V") : nullptr;
        if (sw_init && pw_init && sw_to_str && print_st) {
            jobject sw = env->NewObject(sw_cls, sw_init);
            jobject pw = sw ? env->NewObject(pw_cls, pw_init, sw) : nullptr;
            if (sw && pw && !env->ExceptionCheck()) {
                env->CallVoidMethod(ex, print_st, pw);
                if (pw_flush && !env->ExceptionCheck()) {
                    env->CallVoidMethod(pw, pw_flush);
                }
                if (!env->ExceptionCheck()) {
                    auto jtrace = static_cast<jstring>(env->CallObjectMethod(sw, sw_to_str));
                    if (jtrace && !env->ExceptionCheck()) {
                        const char* chars = env->GetStringUTFChars(jtrace, nullptr);
                        if (chars && chars[0] != '\0') {
                            msg = chars;
                        }
                        if (chars) env->ReleaseStringUTFChars(jtrace, chars);
                        env->DeleteLocalRef(jtrace);
                    }
                }
            }
            if (pw) env->DeleteLocalRef(pw);
            if (sw) env->DeleteLocalRef(sw);
        }
        if (ex_cls) env->DeleteLocalRef(ex_cls);
    }
    if (env->ExceptionCheck()) env->ExceptionClear();
    if (sw_cls) env->DeleteLocalRef(sw_cls);
    if (pw_cls) env->DeleteLocalRef(pw_cls);

    // Fallback to ex.toString() if stack trace capture yielded nothing
    if (msg == "Uncaught Java exception") {
        jclass cls = env->GetObjectClass(ex);
        jmethodID to_str = cls ? env->GetMethodID(cls, "toString", "()Ljava/lang/String;") : nullptr;
        if (to_str) {
            auto jmsg = static_cast<jstring>(env->CallObjectMethod(ex, to_str));
            if (jmsg && !env->ExceptionCheck()) {
                const char* chars = env->GetStringUTFChars(jmsg, nullptr);
                if (chars && chars[0] != '\0') {
                    msg = chars;
                }
                if (chars) env->ReleaseStringUTFChars(jmsg, chars);
                env->DeleteLocalRef(jmsg);
            }
        }
        if (env->ExceptionCheck()) env->ExceptionClear();
        if (cls) env->DeleteLocalRef(cls);
    }

    env->DeleteLocalRef(ex);
    return msg;
}
#endif

void launch_worker_fn(OwnedLaunchSpec spec) {
    // Attach POSIX pipes FIRST so env/chdir/renderer diagnostics go to both live log ring and logcat
    auto& st = host();
    bool out_ok = false;
    bool err_ok = false;
    if (!st.pipes_running.exchange(true)) {
        out_ok = (::pipe(st.stdout_pipe) == 0);
        err_ok = (::pipe(st.stderr_pipe) == 0);
        if (out_ok) {
            st.orig_stdout_fd = ::dup(STDOUT_FILENO);
            ::dup2(st.stdout_pipe[1], STDOUT_FILENO);
            ::close(st.stdout_pipe[1]);
            st.stdout_pipe[1] = -1;
            start_pipe_reader(st.stdout_pipe[0], "STDOUT", st.stdout_thread);
            st.stdout_pipe[0] = -1;
        }
        if (err_ok) {
            st.orig_stderr_fd = ::dup(STDERR_FILENO);
            ::dup2(st.stderr_pipe[1], STDERR_FILENO);
            ::close(st.stderr_pipe[1]);
            st.stderr_pipe[1] = -1;
            start_pipe_reader(st.stderr_pipe[0], "STDERR", st.stderr_thread);
            st.stderr_pipe[0] = -1;
        }
    } else {
        out_ok = true;
        err_ok = true;
    }
    {
        std::lock_guard<std::mutex> lock(st.mu);
        st.snapshot.state = NEXORA_PROC_STARTING_JVM;
        st.snapshot.stdout_pipe_active = out_ok;
        st.snapshot.stderr_pipe_active = err_ok;
    }

    append_log("NEXORA", "=== Launch Pipeline Step 6 Diagnostics ===");
    append_log("NEXORA", "Minecraft version=" + spec.version_id + " instance=" + spec.instance_id + " mainClass=" + spec.main_class);
    append_log("NEXORA", "JAVA_HOME=" + spec.java_home);
    append_log("NEXORA", "libjvm.so=" + spec.libjvm_path);
    append_log("NEXORA", "LD_LIBRARY_PATH=" + spec.ld_library_path);
    append_log("NEXORA", "gameDir=" + spec.game_dir + " nativesDir=" + spec.natives_dir);
    append_log("NEXORA", "classpathEntries=" + std::to_string(count_classpath_entries(spec.classpath)) +
                         " classpathBytes=" + std::to_string(spec.classpath.size()));
    append_log("NEXORA", "lwjglLib=" + spec.lwjgl_libname + " openalLib=" + spec.openal_libname +
                         " resolution=" + std::to_string(spec.width) + "x" + std::to_string(spec.height));
    {
        std::string env_summary;
        for (size_t i = 0; i < spec.env_vars.size(); ++i) {
            if (i > 0) env_summary += ", ";
            const auto& kv = spec.env_vars[i];
            env_summary += kv.first + "=" + (is_sensitive_env_key(kv.first) ? "<REDACTED>" : kv.second);
        }
        append_log("NEXORA", "envVars={" + env_summary + "}");
    }
    if (!spec.natives_dir.empty() && ::access(spec.natives_dir.c_str(), R_OK) != 0) {
        append_log("NEXORA", "WARNING: nativesDir is not readable: " + spec.natives_dir + " (" + std::strerror(errno) + ")");
    }

    apply_launch_env(spec);

#ifndef __ANDROID__
    std::string host_msg = std::string("[") + classify_launch_error("libjvm.so missing") +
        "] Blocked: real Android JVM launch requires Android bionic runtime, libjvm.so, and installed Minecraft JARs.";
    append_log("NEXORA", host_msg);
    restore_stdio_pipes();
    finish_process(
        NEXORA_PROC_CRASHED,
        -100,
        host_msg.c_str()
    );
    return;
#else
    if (st.jvm_ever_created.load()) {
        std::string msg = "[JVM_ALREADY_CREATED] JavaVM sudah pernah dibuat di proses ini (pid=" +
            std::to_string(static_cast<long>(getpid())) +
            "); mulai ulang proses :game.";
        append_log("NEXORA", msg);
        restore_stdio_pipes();
        finish_process(NEXORA_PROC_CRASHED, -14, msg.c_str());
        return;
    }
    if (spec.libjvm_path.empty()) {
        restore_stdio_pipes();
        finish_process(NEXORA_PROC_CRASHED, -2, "libjvm_path is empty");
        return;
    }
    if (spec.classpath.empty()) {
        restore_stdio_pipes();
        finish_process(NEXORA_PROC_CRASHED, -3, "Minecraft classpath is empty");
        return;
    }
    if (spec.main_class.empty()) {
        restore_stdio_pipes();
        finish_process(NEXORA_PROC_CRASHED, -4, "Minecraft mainClass is empty");
        return;
    }

    char elf_err[1024] = {};
    if (!validate_java_home_dir(spec.java_home.c_str(), elf_err, sizeof(elf_err))) {
        append_log("NEXORA", elf_err);
        restore_stdio_pipes();
        finish_process(NEXORA_PROC_CRASHED, -8, elf_err);
        return;
    }
    if (!validate_elf_for_host(spec.libjvm_path.c_str(), elf_err, sizeof(elf_err))) {
        append_log("NEXORA", elf_err);
        restore_stdio_pipes();
        finish_process(NEXORA_PROC_CRASHED, -9, elf_err);
        return;
    }

    std::string pre_errors = preload_pre_jvm_libs(spec.ld_library_path.c_str(), spec.libjvm_path.c_str());
    if (!pre_errors.empty()) {
        append_log("NEXORA", "Pre-JVM companion preload warnings: " + pre_errors);
    }

    append_log("NEXORA", "dlopen(" + spec.libjvm_path + ")...");
    dlerror();
    void* handle = dlopen(spec.libjvm_path.c_str(), RTLD_NOW | RTLD_GLOBAL);
    if (!handle) {
        const char* dl_err = dlerror();
        std::string msg = format_dlopen_error(spec.libjvm_path.c_str(), dl_err);
        if (!pre_errors.empty()) {
            msg += " [pre-jvm errors: " + pre_errors + "]";
        }
        append_log("NEXORA", msg);
        restore_stdio_pipes();
        finish_process(NEXORA_PROC_CRASHED, -10, msg.c_str());
        return;
    }
    append_log("NEXORA", "dlopen(libjvm.so) OK");

    std::string post_errors = preload_post_jvm_libs(spec.ld_library_path.c_str(), spec.libjvm_path.c_str());
    if (!post_errors.empty()) {
        std::string msg = "Critical OpenJDK companion library preload failed: " + post_errors;
        append_log("NEXORA", msg);
        dlclose(handle);
        restore_stdio_pipes();
        finish_process(NEXORA_PROC_CRASHED, -10, msg.c_str());
        return;
    }
    append_log("NEXORA", "OpenJDK companion libraries preloaded OK");

    dlerror();
    auto create_vm = reinterpret_cast<JniCreateJavaVmFn>(dlsym(handle, "JNI_CreateJavaVM"));
    if (!create_vm) {
        const char* sym_err = dlerror();
        std::string msg = std::string("dlsym(JNI_CreateJavaVM) failed: ") + (sym_err ? sym_err : "unknown error");
        append_log("NEXORA", msg);
        dlclose(handle);
        restore_stdio_pipes();
        finish_process(NEXORA_PROC_CRASHED, -11, msg.c_str());
        return;
    }
    append_log("NEXORA", "dlsym(JNI_CreateJavaVM) OK");

    std::vector<std::string> owned_opts;
    owned_opts.reserve(spec.jvm_args.size() + 4);
    for (size_t i = 0; i < spec.jvm_args.size(); ++i) {
        const std::string& arg = spec.jvm_args[i];
        if ((arg == "-cp" || arg == "-classpath") && i + 1 < spec.jvm_args.size()) {
            owned_opts.push_back("-Djava.class.path=" + spec.jvm_args[i + 1]);
            ++i;
            continue;
        }
        owned_opts.push_back(arg);
    }
    if (!has_jvm_prop_prefix(owned_opts, "-Djava.class.path=")) {
        owned_opts.push_back("-Djava.class.path=" + spec.classpath);
    }
    if (!spec.natives_dir.empty() && !has_jvm_prop_prefix(owned_opts, "-Dorg.lwjgl.librarypath=")) {
        owned_opts.push_back("-Dorg.lwjgl.librarypath=" + spec.natives_dir);
    }
    if (!spec.lwjgl_libname.empty() && !has_jvm_prop_prefix(owned_opts, "-Dorg.lwjgl.opengl.libname=")) {
        owned_opts.push_back("-Dorg.lwjgl.opengl.libname=" + spec.lwjgl_libname);
    }
    if (!spec.openal_libname.empty() && !has_jvm_prop_prefix(owned_opts, "-Dorg.lwjgl.openal.libname=")) {
        owned_opts.push_back("-Dorg.lwjgl.openal.libname=" + spec.openal_libname);
    }

    std::vector<JavaVMOption> options;
    options.reserve(owned_opts.size());
    for (auto& s : owned_opts) {
        JavaVMOption opt{};
        opt.optionString = const_cast<char*>(s.c_str());
        opt.extraInfo = nullptr;
        options.push_back(opt);
    }

    {
        std::string jvm_log;
        for (size_t i = 0; i < owned_opts.size(); ++i) {
            if (i > 0) jvm_log += " | ";
            if (owned_opts[i].rfind("-Djava.class.path=", 0) == 0) {
                jvm_log += "-Djava.class.path=<" + std::to_string(count_classpath_entries(spec.classpath)) +
                           " entries, " + std::to_string(spec.classpath.size()) + " bytes>";
            } else {
                jvm_log += owned_opts[i];
            }
        }
        append_log("NEXORA", "JVM options (" + std::to_string(options.size()) + "): " + jvm_log);
    }

    JavaVMInitArgs vm_args{};
    vm_args.version = JNI_VERSION_1_6;
    vm_args.nOptions = static_cast<jint>(options.size());
    vm_args.options = options.empty() ? nullptr : options.data();
    vm_args.ignoreUnrecognized = JNI_TRUE;

    JavaVM* vm = nullptr;
    JNIEnv* jvm_env = nullptr;
    jint rc = JNI_ERR;
    {
        std::lock_guard<std::mutex> create_lock(st.jvm_create_mu);
        if (st.jvm_ever_created.load() || detect_existing_created_vm(handle, nullptr)) {
            st.jvm_ever_created.store(true);
            std::string msg = "[JVM_ALREADY_CREATED] JNI_GetCreatedJavaVMs mendeteksi JavaVM sudah ada di pid=" +
                std::to_string(static_cast<long>(getpid())) +
                "; tidak memanggil JNI_CreateJavaVM ulang.";
            append_log("NEXORA", msg);
            restore_stdio_pipes();
            finish_process(NEXORA_PROC_CRASHED, -14, msg.c_str());
            return;
        }
        append_log("NEXORA", "Calling JNI_CreateJavaVM (pid=" + std::to_string(static_cast<long>(getpid())) + ")...");
        rc = create_vm(&vm, reinterpret_cast<void**>(&jvm_env), &vm_args);
        if (rc != JNI_OK || !vm || !jvm_env) {
            std::string msg = std::string("JNI_CreateJavaVM failed with ") + jni_rc_name(rc) + " (" + std::to_string(rc) + ")";
            append_log("NEXORA", msg);
            dlclose(handle);
            restore_stdio_pipes();
            finish_process(NEXORA_PROC_CRASHED, static_cast<int32_t>(rc), msg.c_str());
            return;
        }
        st.jvm_ever_created.store(true);
    }
    st.vm_destroying.store(false);
    {
        std::lock_guard<std::mutex> op_lock(st.vm_op_mu);
        std::lock_guard<std::mutex> lock(st.mu);
        st.active_vm = vm;
        st.active_libjvm_handle = handle;
        st.snapshot.jvm_alive = true;
        // Keep NEXORA_PROC_STARTING_JVM until mainClass is resolved AND main() is actually invoked!
        st.snapshot.state = NEXORA_PROC_STARTING_JVM;
    }
    append_log("NEXORA", "JNI_CreateJavaVM OK (java.version=" + read_system_property(jvm_env, "java.version") +
                         ", vm=" + read_system_property(jvm_env, "java.vm.name") +
                         ", arch=" + read_system_property(jvm_env, "os.arch") + ")");

    auto destroy_vm_safely = [&]() {
        st.vm_destroying.store(true);
        JavaVM* to_destroy = nullptr;
        {
            std::lock_guard<std::mutex> op_lock(st.vm_op_mu);
            std::lock_guard<std::mutex> lock(st.mu);
            to_destroy = st.active_vm;
            st.active_vm = nullptr;
            st.snapshot.jvm_alive = false;
        }
        if (to_destroy) {
            jint d_rc = to_destroy->DestroyJavaVM();
            if (d_rc != JNI_OK) {
                JVM_LOGE("DestroyJavaVM returned %s (%d)", jni_rc_name(d_rc), static_cast<int>(d_rc));
                append_log("NEXORA", std::string("DestroyJavaVM returned ") + jni_rc_name(d_rc) + " (" + std::to_string(d_rc) + ")");
            } else {
                append_log("NEXORA", "DestroyJavaVM OK");
            }
        }
        // Keep libjvm.so mapped for process lifetime — HotSpot cannot be safely unloaded/reloaded in-process.
    };

    std::string jni_main_name = to_jni_class_name(spec.main_class);
    append_log("NEXORA", "FindClass(" + jni_main_name + ")...");
    jclass main_cls = jvm_env->FindClass(jni_main_name.c_str());
    if (!main_cls || jvm_env->ExceptionCheck()) {
        std::string ex = extract_pending_exception(jvm_env);
        if (main_cls) jvm_env->DeleteLocalRef(main_cls);
        std::string msg = std::string("[") + classify_launch_error(ex) + "] Failed to find main class " + spec.main_class + ": " + ex;
        append_log("NEXORA", msg);
        destroy_vm_safely();
        restore_stdio_pipes();
        finish_process(NEXORA_PROC_CRASHED, -12, msg.c_str());
        return;
    }

    jmethodID main_mid = jvm_env->GetStaticMethodID(main_cls, "main", "([Ljava/lang/String;)V");
    if (!main_mid || jvm_env->ExceptionCheck()) {
        std::string ex = extract_pending_exception(jvm_env);
        jvm_env->DeleteLocalRef(main_cls);
        std::string msg = std::string("[") + classify_launch_error(ex) + "] Failed to resolve static main(String[]) on " + spec.main_class + ": " + ex;
        append_log("NEXORA", msg);
        destroy_vm_safely();
        restore_stdio_pipes();
        finish_process(NEXORA_PROC_CRASHED, -13, msg.c_str());
        return;
    }
    {
        std::lock_guard<std::mutex> lock(st.mu);
        st.snapshot.main_class_found = true;
    }
    append_log("NEXORA", "Resolved " + spec.main_class + ".main(String[]) OK");

    jclass str_cls = jvm_env->FindClass("java/lang/String");
    if (!str_cls || jvm_env->ExceptionCheck()) {
        std::string ex = extract_pending_exception(jvm_env);
        if (str_cls) jvm_env->DeleteLocalRef(str_cls);
        jvm_env->DeleteLocalRef(main_cls);
        std::string msg = "[MISSING_LIBRARIES] Failed to resolve java.lang.String: " + ex;
        append_log("NEXORA", msg);
        destroy_vm_safely();
        restore_stdio_pipes();
        finish_process(NEXORA_PROC_CRASHED, -15, msg.c_str());
        return;
    }

    jobjectArray j_args = jvm_env->NewObjectArray(
        static_cast<jsize>(spec.game_args.size()), str_cls, nullptr
    );
    if (!j_args || jvm_env->ExceptionCheck()) {
        std::string ex = extract_pending_exception(jvm_env);
        if (j_args) jvm_env->DeleteLocalRef(j_args);
        jvm_env->DeleteLocalRef(str_cls);
        jvm_env->DeleteLocalRef(main_cls);
        std::string msg = "[OUT_OF_MEMORY] Failed to allocate game argument String[]: " + ex;
        append_log("NEXORA", msg);
        destroy_vm_safely();
        restore_stdio_pipes();
        finish_process(NEXORA_PROC_CRASHED, -16, msg.c_str());
        return;
    }

    for (size_t i = 0; i < spec.game_args.size(); ++i) {
        std::string clean_arg = sanitize_modified_utf8(spec.game_args[i]);
        jstring item = jvm_env->NewStringUTF(clean_arg.c_str());
        if (!item || jvm_env->ExceptionCheck()) {
            std::string ex = extract_pending_exception(jvm_env);
            if (item) jvm_env->DeleteLocalRef(item);
            jvm_env->DeleteLocalRef(j_args);
            jvm_env->DeleteLocalRef(str_cls);
            jvm_env->DeleteLocalRef(main_cls);
            std::string msg = "[OUT_OF_MEMORY] Failed to allocate game arg #" + std::to_string(i) + ": " + ex;
            append_log("NEXORA", msg);
            destroy_vm_safely();
            restore_stdio_pipes();
            finish_process(NEXORA_PROC_CRASHED, -17, msg.c_str());
            return;
        }
        jvm_env->SetObjectArrayElement(j_args, static_cast<jsize>(i), item);
        jvm_env->DeleteLocalRef(item);
        if (jvm_env->ExceptionCheck()) {
            std::string ex = extract_pending_exception(jvm_env);
            jvm_env->DeleteLocalRef(j_args);
            jvm_env->DeleteLocalRef(str_cls);
            jvm_env->DeleteLocalRef(main_cls);
            std::string msg = "[MINECRAFT_CRASH] Failed to populate game arg #" + std::to_string(i) + ": " + ex;
            append_log("NEXORA", msg);
            destroy_vm_safely();
            restore_stdio_pipes();
            finish_process(NEXORA_PROC_CRASHED, -18, msg.c_str());
            return;
        }
    }

    {
        std::lock_guard<std::mutex> lock(st.mu);
        st.snapshot.main_invoked = true;
        st.snapshot.state = NEXORA_PROC_RUNNING;
    }
    append_log("NEXORA", "Invoking " + spec.main_class + ".main() with args: " + redact_game_args_for_log(spec.game_args));
    jvm_env->CallStaticVoidMethod(main_cls, main_mid, j_args);

    std::string ex_msg;
    if (jvm_env->ExceptionCheck()) {
        ex_msg = extract_pending_exception(jvm_env);
        append_log("STDERR", ex_msg);
    }

    bool saw_game_init = false;
    {
        std::lock_guard<std::mutex> lock(st.mu);
        saw_game_init = st.snapshot.game_init_detected;
    }
    append_log("NEXORA", spec.main_class + ".main() returned (exception=" +
                         std::string(ex_msg.empty() ? "none" : "yes") +
                         ", gameInitDetected=" + std::string(saw_game_init ? "true" : "false") +
                         ", stopRequested=" + std::string(st.stop_requested.load() ? "true" : "false") + ")");

    jvm_env->DeleteLocalRef(j_args);
    jvm_env->DeleteLocalRef(str_cls);
    jvm_env->DeleteLocalRef(main_cls);

    destroy_vm_safely();
    restore_stdio_pipes();

    if (!ex_msg.empty()) {
        std::string tagged = std::string("[") + classify_launch_error(ex_msg) + "] " + ex_msg;
        finish_process(NEXORA_PROC_CRASHED, 1, tagged.c_str());
    } else if (st.stop_requested.load()) {
        finish_process(NEXORA_PROC_EXITED, 0, "");
    } else if (!saw_game_init) {
        std::string early_msg = spec.main_class + ".main() exited before Minecraft finished initializing. Check the live log above for errors.";
        finish_process(NEXORA_PROC_EXITED, 0, early_msg.c_str());
    } else {
        finish_process(NEXORA_PROC_EXITED, 0, "");
    }
#endif
}

} // namespace

extern "C" bool nexora_jvm_host_probe(
    const char* libjvm_path,
    const char* java_home,
    const char* ld_library_path,
    const char* const* jvm_args,
    int32_t jvm_arg_count,
    NexoraJvmBootResult* out_result
) {
    if (!out_result) {
        return false;
    }
    std::memset(out_result, 0, sizeof(NexoraJvmBootResult));

    if (!libjvm_path || libjvm_path[0] == '\0') {
        copy_str(out_result->error, sizeof(out_result->error), "libjvm_path is empty");
        return false;
    }

    if (java_home && java_home[0] != '\0') {
        setenv("JAVA_HOME", java_home, 1);
    }
    if (ld_library_path && ld_library_path[0] != '\0') {
        setenv("LD_LIBRARY_PATH", ld_library_path, 1);
    }

#ifndef __ANDROID__
    (void)jvm_args;
    (void)jvm_arg_count;
    copy_str(
        out_result->error,
        sizeof(out_result->error),
        "In-process Android JNI_CreateJavaVM probe requires Android bionic runtime."
    );
    return false;
#else
    if (!validate_java_home_dir(java_home, out_result->error, sizeof(out_result->error))) {
        JVM_LOGE("Pre-flight JAVA_HOME failed for %s: %s", java_home ? java_home : "", out_result->error);
        return false;
    }
    if (!validate_elf_for_host(libjvm_path, out_result->error, sizeof(out_result->error))) {
        JVM_LOGE("Pre-flight validation failed for %s: %s", libjvm_path, out_result->error);
        return false;
    }
    if (host().jvm_ever_created.load()) {
        copy_str(
            out_result->error,
            sizeof(out_result->error),
            "JavaVM sudah pernah dibuat di proses ini. Gunakan proses :jvmprobe terisolasi untuk setiap uji JVM."
        );
        return false;
    }

    std::string pre_errors = preload_pre_jvm_libs(ld_library_path, libjvm_path);

    dlerror();
    void* handle = dlopen(libjvm_path, RTLD_NOW | RTLD_GLOBAL);
    if (!handle) {
        const char* dl_err = dlerror();
        std::string msg = format_dlopen_error(libjvm_path, dl_err);
        if (!pre_errors.empty()) {
            msg += " [pre-jvm errors: " + pre_errors + "]";
        }
        copy_str(out_result->error, sizeof(out_result->error), msg.c_str());
        JVM_LOGE("dlopen failed for %s: %s", libjvm_path, out_result->error);
        return false;
    }

    std::string post_errors = preload_post_jvm_libs(ld_library_path, libjvm_path);
    if (!post_errors.empty()) {
        std::string msg = "Critical OpenJDK companion library preload failed: " + post_errors;
        copy_str(out_result->error, sizeof(out_result->error), msg.c_str());
        JVM_LOGE("%s", out_result->error);
        dlclose(handle);
        return false;
    }

    dlerror();
    auto create_vm = reinterpret_cast<JniCreateJavaVmFn>(dlsym(handle, "JNI_CreateJavaVM"));
    if (!create_vm) {
        const char* sym_err = dlerror();
        copy_str(
            out_result->error,
            sizeof(out_result->error),
            sym_err ? sym_err : "dlsym(JNI_CreateJavaVM) failed"
        );
        JVM_LOGE("dlsym failed: %s", out_result->error);
        dlclose(handle);
        return false;
    }

    std::vector<std::string> owned_args;
    if (jvm_args && jvm_arg_count > 0) {
        owned_args.reserve(static_cast<size_t>(jvm_arg_count));
        for (int32_t i = 0; i < jvm_arg_count; ++i) {
            if (jvm_args[i]) {
                owned_args.emplace_back(jvm_args[i]);
            }
        }
    }

    std::vector<JavaVMOption> options;
    options.reserve(owned_args.size());
    for (auto& s : owned_args) {
        JavaVMOption opt{};
        opt.optionString = const_cast<char*>(s.c_str());
        opt.extraInfo = nullptr;
        options.push_back(opt);
    }

    JavaVMInitArgs vm_args{};
    // Android NDK <jni.h> defines up to JNI_VERSION_1_6 (JNI_VERSION_1_8 is absent).
    // OpenJDK 8/17/21/25 libjvm.so JNI_CreateJavaVM fully supports JNI_VERSION_1_6.
    vm_args.version = JNI_VERSION_1_6;
    vm_args.nOptions = static_cast<jint>(options.size());
    vm_args.options = options.empty() ? nullptr : options.data();
    vm_args.ignoreUnrecognized = JNI_TRUE;

    JavaVM* vm = nullptr;
    JNIEnv* jvm_env = nullptr;
    {
        std::lock_guard<std::mutex> create_lock(host().jvm_create_mu);
        if (host().jvm_ever_created.load() || detect_existing_created_vm(handle, nullptr)) {
            host().jvm_ever_created.store(true);
            std::string msg = "[JVM_ALREADY_CREATED] JavaVM sudah ada di pid=" +
                std::to_string(static_cast<long>(getpid())) +
                ". Gunakan proses :jvmprobe terisolasi.";
            copy_str(out_result->error, sizeof(out_result->error), msg.c_str());
            JVM_LOGE("%s", msg.c_str());
            return false;
        }
        jint rc = create_vm(&vm, reinterpret_cast<void**>(&jvm_env), &vm_args);
        if (rc != JNI_OK || !vm || !jvm_env) {
            std::string msg = std::string("JNI_CreateJavaVM failed with ") + jni_rc_name(rc) + " (" + std::to_string(rc) + ")";
            copy_str(out_result->error, sizeof(out_result->error), msg.c_str());
            JVM_LOGE("%s", msg.c_str());
            dlclose(handle);
            return false;
        }
        host().jvm_ever_created.store(true);
    }
    copy_str(out_result->java_version, sizeof(out_result->java_version),
             read_system_property(jvm_env, "java.version").c_str());
    copy_str(out_result->java_vendor, sizeof(out_result->java_vendor),
             read_system_property(jvm_env, "java.vendor").c_str());
    copy_str(out_result->vm_name, sizeof(out_result->vm_name),
             read_system_property(jvm_env, "java.vm.name").c_str());
    copy_str(out_result->os_arch, sizeof(out_result->os_arch),
             read_system_property(jvm_env, "os.arch").c_str());
    out_result->max_memory_bytes = read_max_memory(jvm_env);

    jint destroy_rc = vm->DestroyJavaVM();
    if (destroy_rc != JNI_OK) {
        JVM_LOGE("Probe DestroyJavaVM returned %s (%d)", jni_rc_name(destroy_rc), static_cast<int>(destroy_rc));
    }

    if (out_result->java_version[0] == '\0') {
        copy_str(out_result->error, sizeof(out_result->error),
                 "JVM boot berhasil namun java.version tidak terbaca melalui JNI.");
        return false;
    }
    out_result->success = true;

    JVM_LOGI("Booted JVM %s (%s) on %s, maxMemory=%lld",
             out_result->java_version, out_result->vm_name, out_result->os_arch,
             static_cast<long long>(out_result->max_memory_bytes));
    return true;
#endif
}

extern "C" bool nexora_jvm_launch_minecraft(
    const NexoraLaunchConfig* config,
    char* out_error,
    int32_t out_error_size
) {
    if (!config) {
        copy_str(out_error, static_cast<size_t>(out_error_size > 0 ? out_error_size : 0), "Launch config is null");
        return false;
    }

    auto err_sz = static_cast<size_t>(out_error_size > 0 ? out_error_size : 0);
    if (!config->libjvm_path || config->libjvm_path[0] == '\0') {
        copy_str(out_error, err_sz, "libjvm_path is empty");
        return false;
    }
    if (!config->java_home || config->java_home[0] == '\0') {
        copy_str(out_error, err_sz, "java_home is empty");
        return false;
    }
    if (!config->classpath || config->classpath[0] == '\0') {
        copy_str(out_error, err_sz, "Minecraft classpath is empty");
        return false;
    }
    if (!config->main_class || config->main_class[0] == '\0') {
        copy_str(out_error, err_sz, "Minecraft mainClass is empty");
        return false;
    }
#ifdef __ANDROID__
    if (::access(config->libjvm_path, F_OK) != 0) {
        std::string msg = std::string("libjvm.so not found: ") + config->libjvm_path;
        copy_str(out_error, err_sz, msg.c_str());
        return false;
    }
    if (::access(config->libjvm_path, R_OK) != 0) {
        std::string msg = std::string("Permission denied reading libjvm.so: ") + config->libjvm_path;
        copy_str(out_error, err_sz, msg.c_str());
        return false;
    }
#endif

    auto& st = host();
    std::lock_guard<std::mutex> launch_lock(st.launch_mu);
    if (st.jvm_ever_created.load()) {
        std::string msg = "[JVM_ALREADY_CREATED] JavaVM sudah pernah dibuat di proses ini (pid=" +
            std::to_string(static_cast<long>(getpid())) +
            "); mulai ulang proses :game.";
        copy_str(out_error, err_sz, msg.c_str());
        return false;
    }
    {
        std::lock_guard<std::mutex> lock(st.mu);
        if (st.snapshot.state == NEXORA_PROC_PREPARING ||
            st.snapshot.state == NEXORA_PROC_STARTING_JVM ||
            st.snapshot.state == NEXORA_PROC_RUNNING ||
            st.snapshot.state == NEXORA_PROC_STOPPING) {
            copy_str(out_error, err_sz, "A Minecraft JVM instance is already running.");
            return false;
        }
        std::memset(&st.snapshot, 0, sizeof(NexoraProcessSnapshot));
        st.snapshot.state = NEXORA_PROC_PREPARING;
        st.snapshot.host_pid = static_cast<int32_t>(getpid());
        st.snapshot.jvm_ever_created = st.jvm_ever_created.load();
        st.snapshot.started_at_ms = now_epoch_ms();
        copy_str(st.snapshot.instance_id, sizeof(st.snapshot.instance_id), config->instance_id);
        copy_str(st.snapshot.version_id, sizeof(st.snapshot.version_id), config->version_id);
        copy_str(st.snapshot.main_class, sizeof(st.snapshot.main_class), config->main_class);
        st.log_ring.clear();
        st.log_base_index = 0;
        st.stop_requested.store(false);
    }

    if (st.launch_thread.joinable()) {
        st.launch_thread.join();
    }

    OwnedLaunchSpec spec;
    spec.instance_id = config->instance_id ? config->instance_id : "";
    spec.version_id = config->version_id ? config->version_id : "";
    spec.libjvm_path = config->libjvm_path ? config->libjvm_path : "";
    spec.java_home = config->java_home ? config->java_home : "";
    spec.ld_library_path = config->ld_library_path ? config->ld_library_path : "";
    spec.game_dir = config->game_dir ? config->game_dir : "";
    spec.main_class = config->main_class ? config->main_class : "";
    spec.classpath = config->classpath ? config->classpath : "";
    spec.natives_dir = config->natives_dir ? config->natives_dir : "";
    spec.lwjgl_libname = config->lwjgl_libname ? config->lwjgl_libname : "libGL.so.1";
    spec.openal_libname = config->openal_libname ? config->openal_libname : "libopenal.so";
    spec.width = config->width > 0 ? config->width : 1280;
    spec.height = config->height > 0 ? config->height : 720;

    if (config->jvm_args && config->jvm_arg_count > 0) {
        for (int32_t i = 0; i < config->jvm_arg_count; ++i) {
            if (config->jvm_args[i]) spec.jvm_args.emplace_back(config->jvm_args[i]);
        }
    }
    if (config->game_args && config->game_arg_count > 0) {
        for (int32_t i = 0; i < config->game_arg_count; ++i) {
            if (config->game_args[i]) spec.game_args.emplace_back(config->game_args[i]);
        }
    }
    if (config->env_vars && config->env_var_count > 0) {
        for (int32_t i = 0; i < config->env_var_count; ++i) {
            if (config->env_vars[i].key) {
                spec.env_vars.emplace_back(
                    config->env_vars[i].key,
                    config->env_vars[i].value ? config->env_vars[i].value : ""
                );
            }
        }
    }

    st.launch_thread = std::thread(launch_worker_fn, std::move(spec));
    return true;
}

extern "C" bool nexora_jvm_stop(void) {
    auto& st = host();
    st.stop_requested.store(true);
    {
        std::lock_guard<std::mutex> lock(st.mu);
        if (st.snapshot.state != NEXORA_PROC_RUNNING &&
            st.snapshot.state != NEXORA_PROC_STARTING_JVM) {
            return false;
        }
        st.snapshot.state = NEXORA_PROC_STOPPING;
    }
#ifdef __ANDROID__
    if (st.vm_destroying.load()) {
        return true;
    }
    std::lock_guard<std::mutex> op_lock(st.vm_op_mu);
    JavaVM* vm = st.active_vm;
    if (!vm || st.vm_destroying.load()) {
        return false;
    }
    JNIEnv* env = nullptr;
    jint env_rc = vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6);
    bool attached_here = false;
    if (env_rc == JNI_EDETACHED) {
        if (vm->AttachCurrentThread(&env, nullptr) != JNI_OK || !env) {
            JVM_LOGE("nexora_jvm_stop: AttachCurrentThread failed");
            return false;
        }
        attached_here = true;
    } else if (env_rc != JNI_OK || !env) {
        JVM_LOGE("nexora_jvm_stop: GetEnv failed (%d)", static_cast<int>(env_rc));
        return false;
    }

    jclass sys_cls = env->FindClass("java/lang/System");
    if (sys_cls && !env->ExceptionCheck()) {
        jmethodID exit_mid = env->GetStaticMethodID(sys_cls, "exit", "(I)V");
        if (exit_mid && !env->ExceptionCheck()) {
            env->CallStaticVoidMethod(sys_cls, exit_mid, static_cast<jint>(0));
            if (env->ExceptionCheck()) {
                JVM_LOGE("nexora_jvm_stop: System.exit threw exception: %s", extract_pending_exception(env).c_str());
            }
        } else {
            env->ExceptionClear();
        }
        env->DeleteLocalRef(sys_cls);
    } else {
        env->ExceptionClear();
        if (sys_cls) env->DeleteLocalRef(sys_cls);
    }

    if (attached_here) {
        vm->DetachCurrentThread();
    }
#endif
    return true;
}

extern "C" bool nexora_jvm_force_stop(void) {
    auto& st = host();
    st.stop_requested.store(true);
    {
        std::lock_guard<std::mutex> lock(st.mu);
        if (st.snapshot.state == NEXORA_PROC_IDLE ||
            st.snapshot.state == NEXORA_PROC_EXITED ||
            st.snapshot.state == NEXORA_PROC_CRASHED) {
            return false;
        }
        st.snapshot.state = NEXORA_PROC_EXITED;
        st.snapshot.exit_code = -9;
        st.snapshot.jvm_alive = false;
        st.snapshot.ended_at_ms = now_epoch_ms();
        copy_str(st.snapshot.last_error, sizeof(st.snapshot.last_error), "Force-stopped by user");
    }
    append_log("NEXORA", "Force-stop requested; terminating isolated game host.");
#ifdef __ANDROID__
    // Terminates the dedicated :game process cleanly without affecting the launcher UI process.
    kill(getpid(), SIGTERM);
#endif
    return true;
}

extern "C" void nexora_jvm_get_status(NexoraProcessSnapshot* out_snapshot) {
    if (!out_snapshot) return;
    auto& st = host();
    std::lock_guard<std::mutex> lock(st.mu);
    *out_snapshot = st.snapshot;
    out_snapshot->host_pid = static_cast<int32_t>(getpid());
    out_snapshot->jvm_ever_created = st.jvm_ever_created.load();
}

extern "C" int32_t nexora_jvm_read_logs(
    int64_t since_line,
    char* out_buf,
    int32_t out_buf_size,
    int64_t* out_next_line
) {
    if (!out_buf || out_buf_size <= 1) {
        if (out_next_line) *out_next_line = since_line;
        return 0;
    }
    auto& st = host();
    std::lock_guard<std::mutex> lock(st.mu);
    int64_t start_idx = std::max<int64_t>(0, since_line - st.log_base_index);
    int32_t written = 0;
    int64_t next_line = st.log_base_index + start_idx;
    for (size_t i = static_cast<size_t>(start_idx); i < st.log_ring.size(); ++i) {
        const std::string& line = st.log_ring[i];
        int32_t needed = static_cast<int32_t>(line.size()) + 1;
        if (written + needed >= out_buf_size) {
            break;
        }
        std::memcpy(out_buf + written, line.data(), line.size());
        written += static_cast<int32_t>(line.size());
        out_buf[written++] = '\n';
        next_line = st.log_base_index + static_cast<int64_t>(i) + 1;
    }
    out_buf[written] = '\0';
    if (out_next_line) *out_next_line = next_line;
    return written;
}

extern "C" bool nexora_input_enqueue(const NexoraInputEvent* event) {
    if (!event) return false;
    std::lock_guard<std::mutex> lock(input_mutex());
    auto& q = input_queue();
    if (q.size() >= MAX_INPUT_QUEUE) {
        q.pop_front();
    }
    NexoraInputEvent copy = *event;
    if (copy.timestamp_ms == 0) {
        copy.timestamp_ms = now_epoch_ms();
    }
    q.push_back(copy);
    return true;
}

extern "C" bool nexora_input_poll(NexoraInputEvent* out_event) {
    if (!out_event) return false;
    std::lock_guard<std::mutex> lock(input_mutex());
    auto& q = input_queue();
    if (q.empty()) return false;
    *out_event = q.front();
    q.pop_front();
    return true;
}

extern "C" int32_t nexora_input_pending_count(void) {
    std::lock_guard<std::mutex> lock(input_mutex());
    return static_cast<int32_t>(input_queue().size());
}

extern "C" void nexora_input_clear(void) {
    std::lock_guard<std::mutex> lock(input_mutex());
    input_queue().clear();
}

#ifdef __ANDROID__
namespace {
jstring safe_new_jstring(JNIEnv* env, const std::string& utf8) {
    std::string clean = sanitize_modified_utf8(utf8);
    jstring res = env->NewStringUTF(clean.c_str());
    if (!res || env->ExceptionCheck()) {
        env->ExceptionClear();
        return env->NewStringUTF("");
    }
    return res;
}

std::vector<std::string> jarray_to_vec(JNIEnv* env, jobjectArray arr) {
    std::vector<std::string> out;
    if (!arr) return out;
    jsize count = env->GetArrayLength(arr);
    if (count <= 0 || env->ExceptionCheck()) {
        env->ExceptionClear();
        return out;
    }
    out.reserve(static_cast<size_t>(count));
    for (jsize i = 0; i < count; ++i) {
        auto item = static_cast<jstring>(env->GetObjectArrayElement(arr, i));
        if (env->ExceptionCheck()) {
            env->ExceptionClear();
            if (item) env->DeleteLocalRef(item);
            continue;
        }
        if (item) {
            const char* chars = env->GetStringUTFChars(item, nullptr);
            if (chars && !env->ExceptionCheck()) {
                out.emplace_back(chars);
            } else {
                env->ExceptionClear();
            }
            if (chars) {
                env->ReleaseStringUTFChars(item, chars);
            }
            env->DeleteLocalRef(item);
        }
    }
    return out;
}

std::string get_jstr(JNIEnv* env, jstring s) {
    if (!s) return "";
    const char* chars = env->GetStringUTFChars(s, nullptr);
    if (!chars || env->ExceptionCheck()) {
        env->ExceptionClear();
        if (chars) env->ReleaseStringUTFChars(s, chars);
        return "";
    }
    std::string out(chars);
    env->ReleaseStringUTFChars(s, chars);
    return out;
}

const char* state_name(NexoraProcessState s) {
    switch (s) {
        case NEXORA_PROC_IDLE: return "idle";
        case NEXORA_PROC_PREPARING: return "preparing";
        case NEXORA_PROC_STARTING_JVM: return "starting_jvm";
        case NEXORA_PROC_RUNNING: return "running";
        case NEXORA_PROC_STOPPING: return "stopping";
        case NEXORA_PROC_EXITED: return "exited";
        case NEXORA_PROC_CRASHED: return "crashed";
        default: return "unknown";
    }
}
} // namespace

extern "C" JNIEXPORT jstring JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeTestJvmBoot(
    JNIEnv* env,
    jclass /* clazz */,
    jstring j_libjvm_path,
    jstring j_java_home,
    jstring j_ld_library_path,
    jobjectArray j_args
) {
    std::string libjvm = get_jstr(env, j_libjvm_path);
    std::string jhome = get_jstr(env, j_java_home);
    std::string ldpath = get_jstr(env, j_ld_library_path);
    auto arg_strings = jarray_to_vec(env, j_args);
    std::vector<const char*> arg_ptrs;
    arg_ptrs.reserve(arg_strings.size());
    for (const auto& s : arg_strings) arg_ptrs.push_back(s.c_str());

    NexoraJvmBootResult result{};
    bool ok = nexora_jvm_host_probe(
        libjvm.c_str(),
        jhome.c_str(),
        ldpath.c_str(),
        arg_ptrs.empty() ? nullptr : arg_ptrs.data(),
        static_cast<int32_t>(arg_ptrs.size()),
        &result
    );

    std::string json = std::string("{")
        + "\"ok\":" + (ok ? "true" : "false")
        + ",\"javaVersion\":\"" + json_escape(result.java_version) + "\""
        + ",\"javaVendor\":\"" + json_escape(result.java_vendor) + "\""
        + ",\"vmName\":\"" + json_escape(result.vm_name) + "\""
        + ",\"osArch\":\"" + json_escape(result.os_arch) + "\""
        + ",\"maxMemoryBytes\":" + std::to_string(result.max_memory_bytes)
        + ",\"error\":\"" + json_escape(result.error) + "\""
        + "}";

    return safe_new_jstring(env, json);
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeLaunchMinecraft(
    JNIEnv* env,
    jclass /* clazz */,
    jstring j_instance_id,
    jstring j_version_id,
    jstring j_libjvm_path,
    jstring j_java_home,
    jstring j_ld_library_path,
    jstring j_game_dir,
    jstring j_main_class,
    jstring j_classpath,
    jstring j_natives_dir,
    jstring j_lwjgl_libname,
    jstring j_openal_libname,
    jobjectArray j_jvm_args,
    jobjectArray j_game_args,
    jobjectArray j_env_keys,
    jobjectArray j_env_vals,
    jint j_width,
    jint j_height
) {
    std::string instance_id = get_jstr(env, j_instance_id);
    std::string version_id = get_jstr(env, j_version_id);
    std::string libjvm_path = get_jstr(env, j_libjvm_path);
    std::string java_home = get_jstr(env, j_java_home);
    std::string ld_library_path = get_jstr(env, j_ld_library_path);
    std::string game_dir = get_jstr(env, j_game_dir);
    std::string main_class = get_jstr(env, j_main_class);
    std::string classpath = get_jstr(env, j_classpath);
    std::string natives_dir = get_jstr(env, j_natives_dir);
    std::string lwjgl_lib = get_jstr(env, j_lwjgl_libname);
    std::string openal_lib = get_jstr(env, j_openal_libname);

    auto jvm_args = jarray_to_vec(env, j_jvm_args);
    auto game_args = jarray_to_vec(env, j_game_args);
    auto env_keys = jarray_to_vec(env, j_env_keys);
    auto env_vals = jarray_to_vec(env, j_env_vals);

    std::vector<const char*> jvm_ptrs, game_ptrs;
    for (const auto& s : jvm_args) jvm_ptrs.push_back(s.c_str());
    for (const auto& s : game_args) game_ptrs.push_back(s.c_str());

    std::vector<NexoraEnvPair> env_pairs;
    if (env_keys.size() != env_vals.size()) {
        JVM_LOGE("nativeLaunchMinecraft: env_keys (%zu) != env_vals (%zu), truncating to min",
                 env_keys.size(), env_vals.size());
    }
    size_t env_count = std::min(env_keys.size(), env_vals.size());
    for (size_t i = 0; i < env_count; ++i) {
        env_pairs.push_back({env_keys[i].c_str(), env_vals[i].c_str()});
    }

    NexoraLaunchConfig cfg{};
    cfg.instance_id = instance_id.c_str();
    cfg.version_id = version_id.c_str();
    cfg.libjvm_path = libjvm_path.c_str();
    cfg.java_home = java_home.c_str();
    cfg.ld_library_path = ld_library_path.c_str();
    cfg.game_dir = game_dir.c_str();
    cfg.main_class = main_class.c_str();
    cfg.classpath = classpath.c_str();
    cfg.natives_dir = natives_dir.c_str();
    cfg.lwjgl_libname = lwjgl_lib.c_str();
    cfg.openal_libname = openal_lib.c_str();
    cfg.jvm_args = jvm_ptrs.empty() ? nullptr : jvm_ptrs.data();
    cfg.jvm_arg_count = static_cast<int32_t>(jvm_ptrs.size());
    cfg.game_args = game_ptrs.empty() ? nullptr : game_ptrs.data();
    cfg.game_arg_count = static_cast<int32_t>(game_ptrs.size());
    cfg.env_vars = env_pairs.empty() ? nullptr : env_pairs.data();
    cfg.env_var_count = static_cast<int32_t>(env_pairs.size());
    cfg.width = j_width;
    cfg.height = j_height;

    char err[1024] = {};
    bool started = nexora_jvm_launch_minecraft(&cfg, err, sizeof(err));
    std::string json = std::string("{\"ok\":") + (started ? "true" : "false")
        + ",\"started\":" + (started ? "true" : "false")
        + ",\"error\":\"" + json_escape(err) + "\"}";
    return safe_new_jstring(env, json);
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeStopMinecraft(JNIEnv*, jclass) {
    return nexora_jvm_stop() ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeForceStopMinecraft(JNIEnv*, jclass) {
    return nexora_jvm_force_stop() ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeGetProcessStatus(JNIEnv* env, jclass) {
    NexoraProcessSnapshot snap{};
    nexora_jvm_get_status(&snap);
    std::string json = std::string("{")
        + "\"state\":\"" + state_name(snap.state) + "\""
        + ",\"pid\":" + std::to_string(snap.host_pid)
        + ",\"exitCode\":" + std::to_string(snap.exit_code)
        + ",\"crashDetected\":" + (snap.crash_detected ? "true" : "false")
        + ",\"jvmAlive\":" + (snap.jvm_alive ? "true" : "false")
        + ",\"jvmEverCreated\":" + (snap.jvm_ever_created ? "true" : "false")
        + ",\"mainClassFound\":" + (snap.main_class_found ? "true" : "false")
        + ",\"mainInvoked\":" + (snap.main_invoked ? "true" : "false")
        + ",\"gameInitDetected\":" + (snap.game_init_detected ? "true" : "false")
        + ",\"mainMenuDetected\":" + (snap.main_menu_detected ? "true" : "false")
        + ",\"stdoutPipeActive\":" + (snap.stdout_pipe_active ? "true" : "false")
        + ",\"stderrPipeActive\":" + (snap.stderr_pipe_active ? "true" : "false")
        + ",\"startedAtMs\":" + std::to_string(snap.started_at_ms)
        + ",\"endedAtMs\":" + std::to_string(snap.ended_at_ms)
        + ",\"logLinesTotal\":" + std::to_string(snap.log_lines_total)
        + ",\"instanceId\":\"" + json_escape(snap.instance_id) + "\""
        + ",\"versionId\":\"" + json_escape(snap.version_id) + "\""
        + ",\"mainClass\":\"" + json_escape(snap.main_class) + "\""
        + ",\"crashReason\":\"" + json_escape(snap.crash_reason) + "\""
        + ",\"lastError\":\"" + json_escape(snap.last_error) + "\""
        + "}";
    return safe_new_jstring(env, json);
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeReadProcessLogs(
    JNIEnv* env,
    jclass,
    jlong j_since_line
) {
    std::vector<char> buf(64 * 1024, '\0');
    int64_t next_line = j_since_line;
    nexora_jvm_read_logs(j_since_line, buf.data(), static_cast<int32_t>(buf.size()), &next_line);
    std::string json = std::string("{\"nextLine\":") + std::to_string(next_line)
        + ",\"logs\":\"" + json_escape(buf.data()) + "\"}";
    return safe_new_jstring(env, json);
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeSendInputKey(
    JNIEnv*,
    jclass,
    jint glfw_keycode,
    jint action,
    jint mods
) {
    NexoraInputEvent ev{};
    ev.type = NEXORA_INPUT_KEY;
    ev.code = glfw_keycode;
    ev.action = action;
    ev.mods = mods;
    return nexora_input_enqueue(&ev) ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeSendInputPointer(
    JNIEnv*,
    jclass,
    jint event_type,
    jint code,
    jint action,
    jdouble x,
    jdouble y
) {
    NexoraInputEvent ev{};
    ev.type = static_cast<NexoraInputEventType>(event_type);
    ev.code = code;
    ev.action = action;
    ev.x = x;
    ev.y = y;
    return nexora_input_enqueue(&ev) ? JNI_TRUE : JNI_FALSE;
}
#endif
