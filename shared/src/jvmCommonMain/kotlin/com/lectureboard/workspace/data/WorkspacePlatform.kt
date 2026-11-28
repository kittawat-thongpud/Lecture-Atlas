package com.lectureboard.workspace.data

import java.text.Normalizer
import java.util.UUID

internal actual object WorkspacePlatform {
    actual fun newId(): String = UUID.randomUUID().toString()
    actual fun nowMillis(): Long = System.currentTimeMillis()
    actual fun normalize(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFC)
}
