package app.kanso.reader

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.OpenableColumns
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject

/**
 * Android features that Capacitor does not cover. The contract is in SPEC.md §5 and its TypeScript
 * side in src/adapters/native/kanso-native.ts.
 *
 * Contract methods missing here need no stub: Capacitor rejects them with `UNIMPLEMENTED`, and the
 * TypeScript adapters fall back.
 */
@CapacitorPlugin(name = "KansoNative")
class KansoNativePlugin : Plugin() {

    @PluginMethod
    fun hasAllFilesAccess(call: PluginCall) {
        val granted = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager()
        call.resolve(JSObject().put("granted", granted))
    }

    /** Resolves with 0..1, or -1 while the window follows the system brightness. */
    @PluginMethod
    fun getBrightness(call: PluginCall) {
        activity.runOnUiThread {
            val brightness = activity.window.attributes.screenBrightness
            call.resolve(JSObject().put("value", brightness.toDouble()))
        }
    }

    /** Resolves with the file the app was opened with, or null after a normal launch. */
    @PluginMethod
    fun getInitialIntentFile(call: PluginCall) {
        val uri = activity.intent?.takeIf { it.action == Intent.ACTION_VIEW }?.data
        call.resolve(JSObject().put("file", uri?.let(::describeFile) ?: JSONObject.NULL))
    }

    private fun describeFile(uri: Uri): JSObject? = when (uri.scheme) {
        ContentResolver.SCHEME_FILE -> uri.path?.let { path ->
            JSObject()
                .put("path", path)
                .put("name", path.substringAfterLast('/'))
                .put("storageKind", "external")
        }
        ContentResolver.SCHEME_CONTENT ->
            JSObject()
                .put("path", uri.toString())
                .put("name", queryDisplayName(uri) ?: uri.lastPathSegment.orEmpty())
                .put("storageKind", "saf_uri")
        else -> null
    }

    private fun queryDisplayName(uri: Uri): String? = try {
        context.contentResolver
            .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null }
    } catch (_: SecurityException) {
        // The other app did not share read access. The name is only informational here.
        null
    }
}
