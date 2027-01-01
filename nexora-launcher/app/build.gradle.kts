import com.android.build.api.variant.FilterConfiguration
import org.gradle.api.GradleException

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

val requestedAbis: List<String> = (project.findProperty("nexoraTargetAbis") as String?)
    ?.split(",")
    ?.map { it.trim() }
    ?.filter { it.isNotEmpty() }
    ?: listOf("armeabi-v7a", "arm64-v8a")

val allowedAbis = setOf("armeabi-v7a", "arm64-v8a")
val invalidAbis = requestedAbis.filter { it !in allowedAbis }
if (invalidAbis.isNotEmpty()) {
    throw GradleException("Unsupported ABI requested: $invalidAbis. Allowed: $allowedAbis")
}

// Pure Java Engine (Kotlin/Java + Android APIs + JNI libnexora_renderer.so for OpenGL ES & JVM host).

val rawVersionCode = (project.findProperty("nexoraVersionCode") as String?)?.trim()
    ?: System.getenv("NEXORA_VERSION_CODE")?.trim()
val nexoraVersionCode = rawVersionCode?.toIntOrNull()?.coerceAtLeast(100) ?: 100
if (nexoraVersionCode >= 1000) {
    throw GradleException(
        "nexoraVersionCode ($nexoraVersionCode) must be < 1000 to prevent ARMv7/ARM64 versionCode overlap " +
            "(offsets: armeabi-v7a=+1000, arm64-v8a=+2000). Update abiVersionCodes offsets together if >999 builds are needed."
    )
}
val nexoraVersionName = ((project.findProperty("nexoraVersionName") as String?)?.trim()
    ?.takeIf { it.isNotEmpty() }) ?: "1.0.0"
val useDebugAppIdSuffix = (project.findProperty("nexoraUseDebugSuffix") as String?)
    ?.toBooleanStrictOrNull() ?: true
val signReleaseWithDebugKey = (project.findProperty("nexoraSignReleaseWithDebugKey") as String?)
    ?.toBooleanStrictOrNull() == true
val requireSignedRelease = (project.findProperty("nexoraRequireSignedRelease") as String?)
    ?.toBooleanStrictOrNull() == true
val requirePersistentDebugKey = (project.findProperty("nexoraRequirePersistentDebugKey") as String?)
    ?.toBooleanStrictOrNull() == true

val abiVersionCodes = mapOf(
    "armeabi-v7a" to 1000,
    "arm64-v8a" to 2000,
)

val abiShortNames = mapOf(
    "armeabi-v7a" to "armv7",
    "arm64-v8a" to "arm64",
)

android {
    namespace = "com.nexora.launcher"
    compileSdk = 35
    ndkVersion = "27.2.12479018"

    defaultConfig {
        applicationId = "com.nexora.launcher"
        minSdk = 26
        targetSdk = 35
        versionCode = nexoraVersionCode
        versionName = nexoraVersionName

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        externalNativeBuild {
            cmake {
                cppFlags += listOf("-std=c++17", "-Wall", "-Wextra", "-Werror=return-type")
                arguments += listOf(
                    "-DANDROID_STL=c++_shared",
                    "-DANDROID_TOOLCHAIN=clang"
                )
            }
        }

        // ABI scoping for both APK outputs and native CMake builds is handled by splits.abi below
        // (combining defaultConfig.ndk.abiFilters with splits.abi causes an AGP 8.x conflict error).
    }

    // Separate per-ABI APK outputs; universal APK intentionally disabled so
    // 32-bit (armeabi-v7a) and 64-bit (arm64-v8a) native libraries are never mixed.
    splits {
        abi {
            isEnable = true
            reset()
            include(*requestedAbis.toTypedArray())
            isUniversalApk = false
        }
    }

    applicationVariants.all {
        val variant = this
        variant.outputs.all {
            val output = this as com.android.build.gradle.internal.api.BaseVariantOutputImpl
            val abiFilter = output.getFilter(com.android.build.OutputFile.ABI)
            if (abiFilter != null) {
                val shortAbi = abiShortNames[abiFilter] ?: abiFilter
                output.outputFileName = "Xora-Launcher-${shortAbi}-${variant.buildType.name}.apk"
            }
        }
    }

    signingConfigs {
        getByName("debug") {
            val dbgKsPath = System.getenv("NEXORA_DEBUG_KEYSTORE_PATH")
            val dbgKsPass = System.getenv("NEXORA_DEBUG_KEYSTORE_PASSWORD")
            val dbgKeyAlias = System.getenv("NEXORA_DEBUG_KEY_ALIAS")
            val dbgKeyPass = System.getenv("NEXORA_DEBUG_KEY_PASSWORD")
            val dbgKsFile = if (!dbgKsPath.isNullOrBlank()) file(dbgKsPath) else null
            val missingDebugEnv = buildList {
                if (dbgKsPath.isNullOrBlank()) add("NEXORA_DEBUG_KEYSTORE_PATH")
                else if (dbgKsFile != null && !dbgKsFile.isFile) add("NEXORA_DEBUG_KEYSTORE_PATH (file not found)")
                if (dbgKsPass.isNullOrBlank()) add("NEXORA_DEBUG_KEYSTORE_PASSWORD")
                if (dbgKeyAlias.isNullOrBlank()) add("NEXORA_DEBUG_KEY_ALIAS")
                if (dbgKeyPass.isNullOrBlank()) add("NEXORA_DEBUG_KEY_PASSWORD")
            }
            val anyDebugEnvSet = !dbgKsPath.isNullOrBlank() || !dbgKsPass.isNullOrBlank() ||
                !dbgKeyAlias.isNullOrBlank() || !dbgKeyPass.isNullOrBlank()
            if (dbgKsFile != null && dbgKsFile.isFile && missingDebugEnv.isEmpty()) {
                storeFile = dbgKsFile
                storePassword = dbgKsPass
                keyAlias = dbgKeyAlias
                keyPassword = dbgKeyPass
                logger.lifecycle("NEXORA: Using persistent debug keystore from NEXORA_DEBUG_KEYSTORE_PATH.")
            } else if (requirePersistentDebugKey) {
                throw GradleException(
                    "Persistent debug keystore is required (-PnexoraRequirePersistentDebugKey=true). " +
                        "Missing/invalid: ${missingDebugEnv.joinToString(", ")}."
                )
            } else if (anyDebugEnvSet) {
                logger.warn(
                    "NEXORA: Incomplete persistent debug keystore config (missing/invalid: ${missingDebugEnv.joinToString(", ")}). " +
                        "Falling back to standard Android debug.keystore."
                )
            } else {
                logger.warn(
                    "NEXORA: Persistent debug keystore not configured; using standard Android debug.keystore."
                )
            }
            enableV1Signing = true
            enableV2Signing = true
            enableV3Signing = true
            enableV4Signing = false
        }
        val ksPath = System.getenv("NEXORA_KEYSTORE_PATH")
        val ksPass = System.getenv("NEXORA_KEYSTORE_PASSWORD")
        val keyAliasEnv = System.getenv("NEXORA_KEY_ALIAS")
        val keyPass = System.getenv("NEXORA_KEY_PASSWORD")
        val ksFile = if (!ksPath.isNullOrBlank()) file(ksPath) else null
        val missingSigningEnv = buildList {
            if (ksPath.isNullOrBlank()) add("NEXORA_KEYSTORE_PATH")
            else if (ksFile != null && !ksFile.isFile) add("NEXORA_KEYSTORE_PATH (file not found)")
            if (ksPass.isNullOrBlank()) add("NEXORA_KEYSTORE_PASSWORD")
            if (keyAliasEnv.isNullOrBlank()) add("NEXORA_KEY_ALIAS")
            if (keyPass.isNullOrBlank()) add("NEXORA_KEY_PASSWORD")
        }
        val anyReleaseEnvSet = !ksPath.isNullOrBlank() || !ksPass.isNullOrBlank() ||
            !keyAliasEnv.isNullOrBlank() || !keyPass.isNullOrBlank()
        if (ksFile != null && ksFile.isFile && missingSigningEnv.isEmpty()) {
            create("release") {
                storeFile = ksFile
                storePassword = ksPass
                keyAlias = keyAliasEnv
                keyPassword = keyPass
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
                enableV4Signing = false
            }
        } else if (anyReleaseEnvSet) {
            val detail = "Incomplete/invalid release signing configuration. Missing/invalid: ${missingSigningEnv.joinToString(", ")}."
            if (requireSignedRelease) {
                throw GradleException(detail)
            } else {
                logger.warn("NEXORA: $detail Release APK will remain UNSIGNED (NOT ready for installation).")
            }
        }
    }

    buildTypes {
        debug {
            isDebuggable = true
            isMinifyEnabled = false
            if (useDebugAppIdSuffix) {
                // Preserved by default so existing com.nexora.launcher.debug installs can update in-place.
                // Pass -PnexoraUseDebugSuffix=false to build debug with exact package ID com.nexora.launcher.
                applicationIdSuffix = ".debug"
            }
            signingConfig = signingConfigs.getByName("debug")
            buildConfigField("boolean", "NEXORA_DEBUG", "true")
            buildConfigField("boolean", "NEXORA_FULL_FEATURE", "true")
            buildConfigField("boolean", "NEXORA_FIRST_DOWNLOAD_ONLY", "true")
            buildConfigField("int", "NEXORA_BUILD_NUMBER", "$nexoraVersionCode")
        }
        release {
            isDebuggable = false
            isMinifyEnabled = true
            isShrinkResources = false
            buildConfigField("boolean", "NEXORA_DEBUG", "false")
            buildConfigField("boolean", "NEXORA_FULL_FEATURE", "true")
            buildConfigField("boolean", "NEXORA_FIRST_DOWNLOAD_ONLY", "true")
            buildConfigField("int", "NEXORA_BUILD_NUMBER", "$nexoraVersionCode")
            val releaseSigning = signingConfigs.findByName("release")
            if (releaseSigning != null) {
                signingConfig = releaseSigning
            } else if (signReleaseWithDebugKey && !requireSignedRelease) {
                logger.warn("NEXORA: Signing release APK with debug keystore (-PnexoraSignReleaseWithDebugKey=true). Local testing ONLY — NOT a production release!")
                signingConfig = signingConfigs.getByName("debug")
            } else if (requireSignedRelease) {
                throw GradleException(
                    "Release signing keystore is required (-PnexoraRequireSignedRelease=true) but " +
                        "NEXORA_KEYSTORE_PATH / NEXORA_KEYSTORE_PASSWORD / NEXORA_KEY_ALIAS / NEXORA_KEY_PASSWORD are missing."
                )
            } else {
                logger.warn("NEXORA: Release APK will be UNSIGNED (production release signing not configured).")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        viewBinding = true
        buildConfig = true
    }

    externalNativeBuild {
        cmake {
            path = file("../native-graphics/CMakeLists.txt")
            version = "3.22.1"
        }
    }

    sourceSets {
        getByName("main") {
            assets.srcDirs("src/main/assets")
            jniLibs.srcDirs("src/main/jniLibs")
        }
    }

    androidResources {
        noCompress += listOf("xz", "tar", "jar", "zip")
    }

    packaging {
        jniLibs {
            useLegacyPackaging = true
            pickFirsts += listOf("**/libc++_shared.so")
        }
        resources {
            excludes += listOf(
                "META-INF/LICENSE*",
                "META-INF/NOTICE*",
                "META-INF/DEPENDENCIES",
                "META-INF/AL2.0",
                "META-INF/ASL2.0",
                "META-INF/LGPL2.1",
                "META-INF/INDEX.LIST"
            )
        }
    }
}

// AGP 8.7+ official Variant API for per-ABI version codes (replaces removed versionCodeOverride).
androidComponents {
    onVariants { variant ->
        val baseVersionCode = android.defaultConfig.versionCode ?: 100
        variant.outputs.forEach { output ->
            val abiFilter = output.filters
                .find { it.filterType == FilterConfiguration.FilterType.ABI }
                ?.identifier
            if (abiFilter != null) {
                val abiOffset = abiVersionCodes[abiFilter]
                    ?: throw GradleException("No versionCode offset defined for ABI: $abiFilter")
                output.versionCode.set(abiOffset + baseVersionCode)
            }
        }
    }
}

val verifyAbiIsolation by tasks.registering(Exec::class) {
    group = "verification"
    description = "Verifies packaged debug APKs contain strictly matching ABI native libraries and valid v1+v2 signatures"
    workingDir = file("..")
    commandLine("bash", "scripts/verify-abi.sh", "app/build/outputs/apk/debug", "--require-signed")
}

val verifyReleaseAbiIsolation by tasks.registering(Exec::class) {
    group = "verification"
    description = "Verifies packaged release APKs contain strictly matching ABI native libraries and v1+v2 signatures when signed"
    workingDir = file("..")
    val releaseSigned = android.signingConfigs.findByName("release") != null || signReleaseWithDebugKey || requireSignedRelease
    val cmd = mutableListOf("bash", "scripts/verify-abi.sh", "app/build/outputs/apk/release")
    if (releaseSigned) {
        cmd.add("--require-signed")
    }
    commandLine(cmd)
}

val verifyBundledWebUi by tasks.registering {
    group = "verification"
    description = "Ensures freshly built React UI assets exist in src/main/assets/www/ before packaging APKs"
    doLast {
        val wwwDir = file("src/main/assets/www")
        val indexFile = file("src/main/assets/www/index.html")
        if (!indexFile.isFile || indexFile.length() == 0L) {
            throw GradleException(
                "Missing bundled React UI at ${indexFile.absolutePath}. " +
                    "Run 'npm run build' at repo root and copy dist/* to nexora-launcher/app/src/main/assets/www/ first."
            )
        }
        val assetsDir = File(wwwDir, "assets")
        if (!assetsDir.isDirectory || assetsDir.listFiles().isNullOrEmpty()) {
            throw GradleException(
                "Missing compiled Vite JS/CSS bundles in ${assetsDir.absolutePath}. Rebuild React frontend before building APK."
            )
        }
    }
}

tasks.named("preBuild") {
    dependsOn(verifyBundledWebUi)
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.material)
    implementation(libs.androidx.activity.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.ktx)
    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.commons.compress)
    implementation(libs.tukaani.xz)

    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
}
