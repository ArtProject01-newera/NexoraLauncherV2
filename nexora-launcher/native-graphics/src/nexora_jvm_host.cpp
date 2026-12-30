#include "nexora_jvm_host.h"

#include <cstdlib>
#include <cstring>
#include <string>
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

void copy_str(char* dst, size_t dst_size, const char* src) {
    if (!dst || dst_size == 0) return;
    if (!src) {
        dst[0] = '\0';
        return;
    }
    std::strncpy(dst, src, dst_size - 1);
    dst[dst_size - 1] = '\0';
}

#ifdef __ANDROID__
using JniCreateJavaVmFn = jint(JNICALL*)(JavaVM**, void**, void*);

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
    auto jval = static_cast<jstring>(env->CallStaticObjectMethod(sys_cls, get_prop, jkey));
    env->DeleteLocalRef(jkey);
    env->DeleteLocalRef(sys_cls);

    if (!jval) {
        env->ExceptionClear();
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
    if (!rt_cls) {
        env->ExceptionClear();
        return -1;
    }
    jmethodID get_rt = env->GetStaticMethodID(rt_cls, "getRuntime", "()Ljava/lang/Runtime;");
    jmethodID max_mem = env->GetMethodID(rt_cls, "maxMemory", "()J");
    if (!get_rt || !max_mem) {
        env->ExceptionClear();
        env->DeleteLocalRef(rt_cls);
        return -1;
    }
    jobject rt_obj = env->CallStaticObjectMethod(rt_cls, get_rt);
    int64_t bytes = rt_obj ? static_cast<int64_t>(env->CallLongMethod(rt_obj, max_mem)) : -1;
    if (rt_obj) env->DeleteLocalRef(rt_obj);
    env->DeleteLocalRef(rt_cls);
    return bytes;
}
#endif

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
    // Pre-open libjvm.so with RTLD_NOW | RTLD_GLOBAL so dependent OpenJDK libraries resolve cleanly.
    void* handle = dlopen(libjvm_path, RTLD_NOW | RTLD_GLOBAL);
    if (!handle) {
        const char* dl_err = dlerror();
        copy_str(
            out_result->error,
            sizeof(out_result->error),
            dl_err ? dl_err : "dlopen(libjvm.so) failed"
        );
        JVM_LOGE("dlopen failed for %s: %s", libjvm_path, out_result->error);
        return false;
    }

    dlerror(); // Clear stale error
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
    vm_args.version = JNI_VERSION_1_8;
    vm_args.nOptions = static_cast<jint>(options.size());
    vm_args.options = options.empty() ? nullptr : options.data();
    vm_args.ignoreUnrecognized = JNI_TRUE;

    JavaVM* vm = nullptr;
    JNIEnv* jvm_env = nullptr;
    jint rc = create_vm(&vm, reinterpret_cast<void**>(&jvm_env), &vm_args);
    if (rc != JNI_OK || !vm || !jvm_env) {
        std::string msg = "JNI_CreateJavaVM returned error code " + std::to_string(rc);
        copy_str(out_result->error, sizeof(out_result->error), msg.c_str());
        JVM_LOGE("%s", msg.c_str());
        return false;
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
    out_result->success = true;

    JVM_LOGI("Booted JVM %s (%s) on %s, maxMemory=%lld",
             out_result->java_version, out_result->vm_name, out_result->os_arch,
             static_cast<long long>(out_result->max_memory_bytes));

    // Note: In a real game launch, the JVM stays alive on its dedicated thread;
    // for isolated verification probes, destroy cleanly when supported.
    vm->DestroyJavaVM();
    return true;
#endif
}

#ifdef __ANDROID__
extern "C" JNIEXPORT jstring JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeTestJvmBoot(
    JNIEnv* env,
    jclass /* clazz */,
    jstring j_libjvm_path,
    jstring j_java_home,
    jstring j_ld_library_path,
    jobjectArray j_args
) {
    const char* libjvm = j_libjvm_path ? env->GetStringUTFChars(j_libjvm_path, nullptr) : "";
    const char* jhome = j_java_home ? env->GetStringUTFChars(j_java_home, nullptr) : "";
    const char* ldpath = j_ld_library_path ? env->GetStringUTFChars(j_ld_library_path, nullptr) : "";

    std::vector<std::string> arg_strings;
    std::vector<const char*> arg_ptrs;
    if (j_args) {
        jsize count = env->GetArrayLength(j_args);
        arg_strings.reserve(static_cast<size_t>(count));
        for (jsize i = 0; i < count; ++i) {
            auto item = static_cast<jstring>(env->GetObjectArrayElement(j_args, i));
            if (item) {
                const char* chars = env->GetStringUTFChars(item, nullptr);
                if (chars) {
                    arg_strings.emplace_back(chars);
                    env->ReleaseStringUTFChars(item, chars);
                }
                env->DeleteLocalRef(item);
            }
        }
        for (const auto& s : arg_strings) {
            arg_ptrs.push_back(s.c_str());
        }
    }

    NexoraJvmBootResult result{};
    bool ok = nexora_jvm_host_probe(
        libjvm,
        jhome,
        ldpath,
        arg_ptrs.empty() ? nullptr : arg_ptrs.data(),
        static_cast<int32_t>(arg_ptrs.size()),
        &result
    );

    if (j_libjvm_path) env->ReleaseStringUTFChars(j_libjvm_path, libjvm);
    if (j_java_home) env->ReleaseStringUTFChars(j_java_home, jhome);
    if (j_ld_library_path) env->ReleaseStringUTFChars(j_ld_library_path, ldpath);

    auto esc = [](const char* src) {
        std::string out;
        if (!src) return out;
        for (const char* p = src; *p; ++p) {
            if (*p == '"') out += "\\\"";
            else if (*p == '\\') out += "\\\\";
            else if (*p == '\n') out += "\\n";
            else out.push_back(*p);
        }
        return out;
    };

    std::string json = std::string("{")
        + "\"ok\":" + (ok ? "true" : "false")
        + ",\"javaVersion\":\"" + esc(result.java_version) + "\""
        + ",\"javaVendor\":\"" + esc(result.java_vendor) + "\""
        + ",\"vmName\":\"" + esc(result.vm_name) + "\""
        + ",\"osArch\":\"" + esc(result.os_arch) + "\""
        + ",\"maxMemoryBytes\":" + std::to_string(result.max_memory_bytes)
        + ",\"error\":\"" + esc(result.error) + "\""
        + "}";

    return env->NewStringUTF(json.c_str());
}
#endif
