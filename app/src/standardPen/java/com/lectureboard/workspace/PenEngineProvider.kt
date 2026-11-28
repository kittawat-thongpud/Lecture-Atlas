package com.lectureboard.workspace

import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.Build

internal fun createPenEngine(context: Context, emit: (String) -> Unit): PenEngine? {
    if (Build.MANUFACTURER.lowercase() !in setOf("xiaomi", "redmi", "poco")) return null
    val info = context.packageManager.resolveService(FocusPenGestures.serviceIntent(), 0)?.serviceInfo
    val hasSystemService = info != null && info.exported && info.applicationInfo.flags and ApplicationInfo.FLAG_SYSTEM != 0
    return FocusPenGestures(context, emit, hasSystemService)
}
