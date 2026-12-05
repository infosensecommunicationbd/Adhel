import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

/* Release signing. The keystore is deliberately NOT in this repository: it
   is the identity Android checks before it lets a downloaded APK replace
   the installed app, so a copy in a public repo would let anyone publish an
   "update" onto the shop's phone. Its path and passwords live in
   android/key.properties, which is gitignored; android/SIGNING.md says
   where the file is kept and how to restore it.

   Falling back to the debug key when key.properties is missing keeps a
   fresh clone able to run `flutter run --release`. It is the same key every
   release so far was signed with, so either path still installs over the
   copy already on the phone -- but a published release must go through
   key.properties, because the debug keystore is a machine-local file that
   nothing backs up. */
val signingProperties = Properties().apply {
    val file = rootProject.file("key.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}

android {
    namespace = "com.adhelmart.adhel_scanner"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "com.adhelmart.adhel_scanner"
        // minSdk/targetSdk/versionCode/versionName all come from Flutter, so
        // the only place a release version is set is pubspec.yaml's
        // `version:` line -- versionCode is the number after the `+`, and it
        // MUST rise every release or Android refuses to install the update.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        val storePath = signingProperties.getProperty("storeFile")
        if (storePath != null) {
            create("release") {
                storeFile = file(storePath)
                storePassword = signingProperties.getProperty("storePassword")
                keyAlias = signingProperties.getProperty("keyAlias")
                keyPassword = signingProperties.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            signingConfig =
                signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
