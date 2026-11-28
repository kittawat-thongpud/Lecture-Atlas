plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

val xiaomiPenSdk = providers.gradleProperty("xiaomiPenSdk").orNull?.let { rootProject.file(it) }
val xiaomiAppId = providers.gradleProperty("xiaomiPenAppId").orNull
if (xiaomiPenSdk != null) {
    require(xiaomiPenSdk.isFile && !xiaomiAppId.isNullOrBlank()) { "Set xiaomiPenSdk to the official Pencil Engine AAR and xiaomiPenAppId to the registered application ID." }
}

android {
    namespace = "com.lectureboard.workspace"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.lectureboard.workspace"
        minSdk = 26
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        targetSdk = 36
        versionCode = 36
        versionName = providers.gradleProperty("lectureAtlasVersion").get()
    }

    buildFeatures {
        compose = true
    }

    sourceSets.getByName("main").apply {
        assets.srcDir(rootProject.file("web"))
        java.srcDir(if (xiaomiPenSdk == null) "src/standardPen/java" else "src/xiaomiPen/java")
    }
    if (xiaomiPenSdk == null) {
        sourceSets.getByName("androidTest").java.srcDir("src/standardPenAndroidTest/java")
    }
    if (xiaomiPenSdk != null) {
        for (variant in listOf("debug", "release")) {
            sourceSets.getByName(variant).manifest.srcFile("src/xiaomiPen/AndroidManifest.xml")
        }
        defaultConfig.manifestPlaceholders["xiaomiPenAppId"] = xiaomiAppId!!
        buildTypes.getByName("debug").manifestPlaceholders["xiaomiPenDebug"] = "true"
        buildTypes.getByName("release").manifestPlaceholders["xiaomiPenDebug"] = "false"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    if (xiaomiPenSdk != null) implementation(files(xiaomiPenSdk))
    implementation(project(":shared"))
    implementation(platform("androidx.compose:compose-bom:2025.12.01"))
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-ktx:2.9.4")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
}
