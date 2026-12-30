#include "nexora_renderer.h"

#include <cstdio>
#include <cstring>

#ifdef __ANDROID__
#include <EGL/egl.h>
#include <GLES2/gl2.h>
#include <android/log.h>
#include <android/native_window.h>

#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, "NexoraRenderer", __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, "NexoraRenderer", __VA_ARGS__)
#else
#define LOGI(...) ((void)0)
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
#ifdef __ANDROID__
    EGLDisplay display = EGL_NO_DISPLAY;
    EGLSurface surface = EGL_NO_SURFACE;
    EGLContext context = EGL_NO_CONTEXT;
#endif
};

RendererState g_state;

} // namespace

extern "C" bool nexora_renderer_probe_caps(NexoraGraphicsCaps* out_caps) {
    if (!out_caps) {
        return false;
    }
    std::memset(out_caps, 0, sizeof(NexoraGraphicsCaps));
    copy_cstr(out_caps->abi, sizeof(out_caps->abi), NEXORA_ABI_NAME);
    out_caps->pointer_bits = NEXORA_POINTER_BITS;

#ifndef __ANDROID__
    out_caps->egl_available = false;
    copy_cstr(out_caps->error, sizeof(out_caps->error),
              "EGL hardware probe is only available on Android runtime.");
    return false;
#else
    EGLDisplay display = eglGetDisplay(EGL_DEFAULT_DISPLAY);
    if (display == EGL_NO_DISPLAY) {
        copy_cstr(out_caps->error, sizeof(out_caps->error), "eglGetDisplay returned EGL_NO_DISPLAY");
        return false;
    }

    EGLint major = 0;
    EGLint minor = 0;
    if (!eglInitialize(display, &major, &minor)) {
        copy_cstr(out_caps->error, sizeof(out_caps->error), "eglInitialize failed");
        return false;
    }

    out_caps->egl_available = true;
    out_caps->egl_major = major;
    out_caps->egl_minor = minor;
    copy_cstr(out_caps->egl_vendor, sizeof(out_caps->egl_vendor), eglQueryString(display, EGL_VENDOR));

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
        copy_cstr(out_caps->error, sizeof(out_caps->error), "eglChooseConfig found no ES2 Pbuffer config");
        eglTerminate(display);
        return false;
    }

    const EGLint pbuffer_attribs[] = {
        EGL_WIDTH, 16,
        EGL_HEIGHT, 16,
        EGL_NONE
    };
    EGLSurface surface = eglCreatePbufferSurface(display, config, pbuffer_attribs);
    if (surface == EGL_NO_SURFACE) {
        copy_cstr(out_caps->error, sizeof(out_caps->error), "eglCreatePbufferSurface failed");
        eglTerminate(display);
        return false;
    }

    const EGLint ctx_attribs[] = {
        EGL_CONTEXT_CLIENT_VERSION, 2,
        EGL_NONE
    };
    EGLContext context = eglCreateContext(display, config, EGL_NO_CONTEXT, ctx_attribs);
    if (context == EGL_NO_CONTEXT) {
        copy_cstr(out_caps->error, sizeof(out_caps->error), "eglCreateContext failed");
        eglDestroySurface(display, surface);
        eglTerminate(display);
        return false;
    }

    if (eglMakeCurrent(display, surface, surface, context)) {
        copy_cstr(out_caps->gl_vendor, sizeof(out_caps->gl_vendor),
                  reinterpret_cast<const char*>(glGetString(GL_VENDOR)));
        copy_cstr(out_caps->gl_renderer, sizeof(out_caps->gl_renderer),
                  reinterpret_cast<const char*>(glGetString(GL_RENDERER)));
        copy_cstr(out_caps->gl_version, sizeof(out_caps->gl_version),
                  reinterpret_cast<const char*>(glGetString(GL_VERSION)));
        eglMakeCurrent(display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
    } else {
        copy_cstr(out_caps->error, sizeof(out_caps->error), "eglMakeCurrent failed");
    }

    eglDestroyContext(display, context);
    eglDestroySurface(display, surface);
    eglTerminate(display);

    LOGI("Probed GPU: %s (%s) on %s", out_caps->gl_renderer, out_caps->gl_version, out_caps->abi);
    return true;
#endif
}

extern "C" bool nexora_renderer_attach_window(void* native_window, int32_t width, int32_t height) {
    if (!native_window || width <= 0 || height <= 0) {
        return false;
    }
    g_state.window = native_window;
    g_state.width = width;
    g_state.height = height;
    LOGI("Attached native window %dx%d (abi=%s)", width, height, NEXORA_ABI_NAME);
    return true;
}

extern "C" void nexora_renderer_resize(int32_t width, int32_t height) {
    g_state.width = width;
    g_state.height = height;
}

extern "C" void nexora_renderer_detach_window(void) {
#ifdef __ANDROID__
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
#endif
    g_state.window = nullptr;
    g_state.width = 0;
    g_state.height = 0;
}
