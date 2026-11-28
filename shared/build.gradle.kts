import com.android.build.api.dsl.KotlinMultiplatformAndroidLibraryTarget
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("org.jetbrains.kotlin.multiplatform")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.compose")
}

val desktopOnly = providers.gradleProperty("desktopOnly").map(String::toBoolean).getOrElse(false)
if (!desktopOnly) apply(plugin = "com.android.kotlin.multiplatform.library")

kotlin {
    jvmToolchain(17)
    jvm("desktop") {
        compilerOptions.jvmTarget.set(JvmTarget.JVM_17)
    }
    if (!desktopOnly) {
        extensions.configure<KotlinMultiplatformAndroidLibraryTarget>("android") {
            namespace = "com.lectureboard.workspace.shared"
            compileSdk = 36
            minSdk = 26
            compilerOptions.jvmTarget.set(JvmTarget.JVM_17)
        }
    }
    sourceSets {
        commonMain.dependencies {
            api("org.jetbrains.compose.runtime:runtime:1.10.3")
            api("org.jetbrains.compose.foundation:foundation:1.10.3")
            api("org.jetbrains.compose.material3:material3:1.10.0-alpha05")
            api("org.jetbrains.compose.ui:ui:1.10.3")
            api("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2")
            implementation("androidx.sqlite:sqlite-bundled:2.6.2")
        }
        commonTest.dependencies {
            implementation(kotlin("test"))
        }
        val jvmCommonMain by creating {
            dependsOn(commonMain.get())
        }
        getByName("desktopMain").dependsOn(jvmCommonMain)
        if (!desktopOnly) getByName("androidMain").dependsOn(jvmCommonMain)
    }
}
