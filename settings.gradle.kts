pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "LectureBoard"
include(":shared", ":desktop")
if (!providers.gradleProperty("desktopOnly").map(String::toBoolean).getOrElse(false)) {
    include(":app")
}
