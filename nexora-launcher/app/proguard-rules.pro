# Keep JNI bridge methods and entry points intact for Rust and C++ native libraries
-keep class com.nexora.launcher.bridge.NativeBridge {
    native <methods>;
    public static <methods>;
}

-keepclasseswithmembernames,includedescriptorclasses class * {
    native <methods>;
}

# Keep kotlinx.serialization serializers
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keep,includedescriptorclasses class com.nexora.launcher.**$$serializer { *; }
-keepclassmembers class com.nexora.launcher.** {
    *** Companion;
}
