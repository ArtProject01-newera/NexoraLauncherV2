#include "nexora_renderer.h"

#include <jni.h>
#include <sstream>
#include <string>

#ifdef __ANDROID__
#include <android/native_window_jni.h>
#endif

namespace {

std::string json_escape(const char* input) {
    if (!input) {
        return "";
    }
    std::string out;
    for (const char* p = input; *p != '\0'; ++p) {
        switch (*p) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default: out.push_back(*p); break;
        }
    }
    return out;
}

} // namespace

extern "C" JNIEXPORT jstring JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeProbeGraphicsCaps(
    JNIEnv* env,
    jclass /* clazz */
) {
    NexoraGraphicsCaps caps{};
    bool ok = nexora_renderer_probe_caps(&caps);

    std::ostringstream ss;
    ss << "{"
       << "\"ok\":" << (ok ? "true" : "false") << ","
       << "\"abi\":\"" << json_escape(caps.abi) << "\","
       << "\"pointerBits\":" << caps.pointer_bits << ","
       << "\"eglAvailable\":" << (caps.egl_available ? "true" : "false") << ","
       << "\"eglVersion\":\"" << caps.egl_major << "." << caps.egl_minor << "\","
       << "\"eglVendor\":\"" << json_escape(caps.egl_vendor) << "\","
       << "\"glVendor\":\"" << json_escape(caps.gl_vendor) << "\","
       << "\"glRenderer\":\"" << json_escape(caps.gl_renderer) << "\","
       << "\"glVersion\":\"" << json_escape(caps.gl_version) << "\","
       << "\"error\":\"" << json_escape(caps.error) << "\""
       << "}";

    return env->NewStringUTF(ss.str().c_str());
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeAttachSurface(
    JNIEnv* env,
    jclass /* clazz */,
    jobject surface,
    jint width,
    jint height
) {
#ifdef __ANDROID__
    if (!surface) {
        return JNI_FALSE;
    }
    ANativeWindow* window = ANativeWindow_fromSurface(env, surface);
    if (!window) {
        return JNI_FALSE;
    }
    bool attached = nexora_renderer_attach_window(window, width, height);
    if (!attached) {
        ANativeWindow_release(window);
    }
    return attached ? JNI_TRUE : JNI_FALSE;
#else
    (void)env;
    (void)surface;
    (void)width;
    (void)height;
    return JNI_FALSE;
#endif
}

extern "C" JNIEXPORT void JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeResizeSurface(
    JNIEnv* /* env */,
    jclass /* clazz */,
    jint width,
    jint height
) {
    nexora_renderer_resize(width, height);
}

extern "C" JNIEXPORT void JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeDetachSurface(
    JNIEnv* /* env */,
    jclass /* clazz */
) {
    nexora_renderer_detach_window();
}
