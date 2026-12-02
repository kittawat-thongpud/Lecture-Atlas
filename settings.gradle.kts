pluginManagement {
    repositories {
        google()
        if (System.getenv("ATLAS_USE_MAVEN_MIRROR") == "true") {
            maven("https://maven-central.storage-download.googleapis.com/maven2/")
        }
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        if (System.getenv("ATLAS_USE_MAVEN_MIRROR") == "true") {
            maven("https://maven-central.storage-download.googleapis.com/maven2/")
        }
        mavenCentral()
    }
}

rootProject.name = "LectureBoard"
include(":shared", ":desktop")
if (!providers.gradleProperty("desktopOnly").map(String::toBoolean).getOrElse(false)) {
    include(":app")
}
