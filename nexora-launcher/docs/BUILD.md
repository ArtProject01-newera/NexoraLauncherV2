# Panduan Build — NEXORA Launcher V2 (Android)

Dokumen ini menjelaskan cara membangun APK Debug dan Release yang terpisah untuk `armeabi-v7a` dan `arm64-v8a` (Pure Java Engine + C++ `libnexora_renderer.so`).

## 1. Prasyarat

- **JDK 17** (Eclipse Temurin / OpenJDK 17)
- **Android SDK** (`platforms;android-35`, `build-tools;35.0.0`, `platform-tools`)
- **Android NDK r27** (`ndk;27.2.12479018`)
- **CMake 3.22.1** (`cmake;3.22.1`)
- **Gradle 8.11.1** (atau generate wrapper dengan `gradle wrapper --gradle-version 8.11.1`)

## 2. Target Konfigurasi

- `applicationId`: `com.nexora.launcher` (Debug: `com.nexora.launcher.debug`)
- `minSdk`: `26` (Android 8.0+)
- `compileSdk` / `targetSdk`: `35` (Android 15)
- `AGP`: `8.7.3` · `Kotlin`: `2.0.21` · `NDK`: `27.2.12479018` · `CMake`: `3.22.1`
- `ABI`: `arm64-v8a` (`versionCode` offset `+2000`) & `armeabi-v7a` (`versionCode` offset `+1000`), APK terpisah (`isUniversalApk = false`)
- `Native library`: `libnexora_renderer.so` + `libc++_shared.so` (16 KB ELF alignment pada `arm64-v8a`)

## 3. Environment Variables

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/27.2.12479018"

# Opsional: untuk menandatangani APK Release produksi
export NEXORA_KEYSTORE_PATH="/path/to/nexora-release.jks"
export NEXORA_KEYSTORE_PASSWORD="..."
export NEXORA_KEY_ALIAS="..."
export NEXORA_KEY_PASSWORD="..."
```

## 4. Build ARM64 (`arm64-v8a`)

```bash
cd nexora-launcher
gradle assembleDebug -PnexoraTargetAbis=arm64-v8a --no-daemon --stacktrace
gradle assembleRelease -PnexoraTargetAbis=arm64-v8a --no-daemon --stacktrace
bash scripts/verify-abi.sh app/build/outputs/apk/debug
bash scripts/verify-abi.sh app/build/outputs/apk/release
```

Output:
- `app/build/outputs/apk/debug/Nexora-debug-arm64-v8a.apk`
- `app/build/outputs/apk/release/Nexora-arm64-v8a.apk`

## 5. Build ARMv7 (`armeabi-v7a`)

```bash
cd nexora-launcher
gradle assembleDebug -PnexoraTargetAbis=armeabi-v7a --no-daemon --stacktrace
gradle assembleRelease -PnexoraTargetAbis=armeabi-v7a --no-daemon --stacktrace
bash scripts/verify-abi.sh app/build/outputs/apk/debug
bash scripts/verify-abi.sh app/build/outputs/apk/release
```

Output:
- `app/build/outputs/apk/debug/Nexora-debug-armeabi-v7a.apk`
- `app/build/outputs/apk/release/Nexora-armeabi-v7a.apk`

> Catatan pengujian lokal: Jika belum memiliki release keystore, APK release akan **unsigned** (tidak dapat diinstal Android). Khusus untuk uji coba lokal, Anda dapat menambahkan `-PnexoraSignReleaseWithDebugKey=true`. Jangan gunakan debug key untuk distribusi produksi.

## 6. Build Otomatis via GitHub Actions

Workflow root `.github/workflows/android-build.yml` otomatis membangun Debug & Release terpisah untuk `armeabi-v7a` dan `arm64-v8a`, memverifikasi ELF/ABI/signature/SHA-256 melalui `scripts/verify-abi.sh`, dan mengunggah artifact APK.
