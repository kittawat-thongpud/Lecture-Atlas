import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("org.jetbrains.kotlin.jvm")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.compose")
}

kotlin {
    jvmToolchain(17)
    compilerOptions.jvmTarget.set(JvmTarget.JVM_17)
}

val hostResources = layout.buildDirectory.dir("workspaceResources")
val prepareWeb = tasks.register<Sync>("prepareWebWorkspace") {
    from(rootProject.layout.projectDirectory.dir("web"))
    into(hostResources.map { it.dir("common/web") })
    doLast {
        check(destinationDir.resolve("index.html").isFile) { "The shared web workspace is missing index.html." }
    }
}
val compileHost = tasks.register<Exec>("compileWindowsWorkspaceHost") {
    val source = layout.projectDirectory.dir("src/windows")
    val destination = hostResources.map { it.dir("common/windows") }.get()
    inputs.dir(source)
    outputs.dir(destination)
    commandLine("powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
        "-File", source.file("build-host.ps1").asFile.absolutePath,
        "-OutputDirectory", destination.asFile.absolutePath,
        "-PackageCache", gradle.gradleUserHomeDir.resolve("caches/lecture-board-webview2").absolutePath)
}

dependencies {
    implementation(project(":shared"))
    implementation(compose.desktop.currentOs)
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-swing:1.10.2")
    implementation("org.apache.pdfbox:pdfbox:3.0.6")
    implementation("org.jsoup:jsoup:1.21.2")
    implementation("org.json:json:20251224")
    testImplementation(compose.desktop.uiTestJUnit4)
    testImplementation(kotlin("test"))
}

compose.desktop {
    application {
        mainClass = "com.lectureboard.workspace.DesktopMainKt"
        nativeDistributions {
            packageName = "LectureAtlas"
            packageVersion = providers.gradleProperty("lectureAtlasVersion").get()
            appResourcesRootDir.set(hostResources)
            windows { iconFile.set(project.file("src/windows/LectureBoard.ico")) }
            modules("java.desktop", "java.logging", "java.sql", "java.xml", "jdk.unsupported")
        }
    }
}

tasks.matching { it.name == "prepareAppResources" }.configureEach { dependsOn(prepareWeb, compileHost) }
tasks.matching { it.name == "createDistributable" || it.name == "createReleaseDistributable" }.configureEach {
    inputs.dir(hostResources)
}

tasks.register<Zip>("packagePortable") {
    group = "distribution"
    description = "Packages the runnable desktop application and its Java runtime in a ZIP."
    dependsOn("createDistributable")
    from(layout.buildDirectory.dir("compose/binaries/main/app/LectureAtlas")) { into("LectureAtlas") }
    destinationDirectory.set(layout.buildDirectory.dir("distributions"))
    val os = System.getProperty("os.name").substringBefore(' ').lowercase()
    val arch = System.getProperty("os.arch")
    archiveFileName.set("LectureAtlas-$os-$arch-portable.zip")
    isPreserveFileTimestamps = false
    isReproducibleFileOrder = true
}
