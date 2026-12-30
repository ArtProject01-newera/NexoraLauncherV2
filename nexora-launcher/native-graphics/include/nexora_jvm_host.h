#ifndef NEXORA_JVM_HOST_H
#define NEXORA_JVM_HOST_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct NexoraJvmBootResult {
    bool success;
    char java_version[64];
    char java_vendor[128];
    char vm_name[128];
    char os_arch[64];
    int64_t max_memory_bytes;
    char error[512];
} NexoraJvmBootResult;

/**
 * Dynamically loads an OpenJDK runtime's libjvm.so using POSIX dlopen/dlsym,
 * creates a real JavaVM instance via JNI_CreateJavaVM, verifies live JNI calls
 * against java.lang.System and java.lang.Runtime, and populates out_result.
 *
 * Designed specifically for Android 10+ W^X compatibility where execve()
 * on app-writable directories is restricted by SELinux.
 */
bool nexora_jvm_host_probe(
    const char* libjvm_path,
    const char* java_home,
    const char* ld_library_path,
    const char* const* jvm_args,
    int32_t jvm_arg_count,
    NexoraJvmBootResult* out_result
);

#ifdef __cplusplus
}
#endif

#endif // NEXORA_JVM_HOST_H
