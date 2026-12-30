#ifndef NEXORA_RENDERER_H
#define NEXORA_RENDERER_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct NexoraGraphicsCaps {
    char abi[32];
    int32_t pointer_bits;
    bool egl_available;
    int32_t egl_major;
    int32_t egl_minor;
    char egl_vendor[128];
    char gl_vendor[128];
    char gl_renderer[256];
    char gl_version[256];
    char error[256];
} NexoraGraphicsCaps;

/**
 * Probes actual Android EGL and OpenGL ES driver capabilities using an offscreen
 * Pbuffer context so hardware details are reported accurately before launching Minecraft.
 */
bool nexora_renderer_probe_caps(NexoraGraphicsCaps* out_caps);

/**
 * Attaches an ANativeWindow pointer for future Stage 2 GL4ES/ANGLE rendering.
 */
bool nexora_renderer_attach_window(void* native_window, int32_t width, int32_t height);

/**
 * Updates surface dimensions after layout or immersive mode inset changes.
 */
void nexora_renderer_resize(int32_t width, int32_t height);

/**
 * Releases any active EGL surface/context bindings.
 */
void nexora_renderer_detach_window(void);

#ifdef __cplusplus
}
#endif

#endif // NEXORA_RENDERER_H
