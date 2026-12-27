import java.io.File
import kotlin.system.exitProcess

fun main(args: Array<String>) {
    val home = File(object {}.javaClass.protectionDomain.codeSource.location.toURI()).canonicalFile.parentFile
    val exe = home.resolve("Atlas.exe")
    require(exe.canonicalFile == exe && exe.isFile)
    val child = ProcessBuilder(listOf(exe.path) + args).directory(home).inheritIO().start()
    exitProcess(child.waitFor())
}
