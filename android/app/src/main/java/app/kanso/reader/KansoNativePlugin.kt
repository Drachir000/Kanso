package app.kanso.reader

import android.content.ContentResolver
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.annotation.RequiresApi
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.IOException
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

    /** Android's own toolbar for selected text. Books hide it, because Kanso has a bar there. */
    @PluginMethod
    fun setSelectionToolbar(call: PluginCall) {
        val enabled = call.getBoolean("enabled")
        if (enabled == null) {
            call.reject("enabled is required")
            return
        }
        activity.runOnUiThread {
            (bridge.webView as? KansoWebView)?.showsSelectionToolbar = enabled
            call.resolve()
        }
    }

    /** Resolves with the file the app was opened with, or null after a normal launch. */
    @PluginMethod
    fun getInitialIntentFile(call: PluginCall) {
        val uri = activity.intent?.takeIf { it.action == Intent.ACTION_VIEW }?.data
        call.resolve(JSObject().put("file", uri?.let(::describeFile) ?: JSONObject.NULL))
    }

    /**
     * Copies an image from the app's cache folder to `Pictures/Kanso`, byte for byte. Resolves with
     * the path that it got, since the name may already be taken.
     *
     * Plugin methods run on a thread of their own, so copying here does not block the app.
     */
    @PluginMethod
    fun exportImageToGallery(call: PluginCall) {
        val cachePath = call.getString("cachePath")
        val filename = call.getString("filename")
        val mimeType = call.getString("mimeType")
        if (cachePath == null || filename == null || mimeType == null) {
            call.reject("cachePath, filename and mimeType are required")
            return
        }
        // Older versions would need a permission for the whole storage.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            call.unavailable("Saving images requires Android 10")
            return
        }
        try {
            val source = File(context.cacheDir, cachePath)
            val uri = try {
                saveToGallery(source, filename, mimeType)
            } catch (_: IllegalStateException) {
                // Android numbers equal names, but gives up after 32. Many books call their images
                // `image1.jpg`.
                val (name, extension) = File(filename).run { nameWithoutExtension to extension }
                saveToGallery(source, "$name-${System.currentTimeMillis()}.$extension", mimeType)
            }
            call.resolve(JSObject().put("savedPath", describeSavedImage(uri) ?: "$GALLERY_FOLDER/$filename"))
        } catch (error: Exception) {
            call.reject("Could not save the image: ${error.message}", error)
        }
    }

    /**
     * The image stays invisible to other apps until it is complete. If anything fails, nothing is
     * left behind.
     */
    @RequiresApi(Build.VERSION_CODES.Q)
    private fun saveToGallery(source: File, filename: String, mimeType: String): Uri {
        val resolver = context.contentResolver
        val images = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        val entry = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, filename)
            put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
            put(MediaStore.MediaColumns.RELATIVE_PATH, GALLERY_FOLDER)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = resolver.insert(images, entry) ?: throw IOException("The gallery did not accept the image")
        try {
            val output = resolver.openOutputStream(uri) ?: throw IOException("The gallery cannot be written to")
            output.use { target -> source.inputStream().use { it.copyTo(target) } }
            val isComplete = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
            resolver.update(uri, isComplete, null, null)
            return uri
        } catch (error: Exception) {
            resolver.delete(uri, null, null)
            throw error
        }
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private fun describeSavedImage(uri: Uri): String? {
        val columns = arrayOf(MediaStore.MediaColumns.RELATIVE_PATH, MediaStore.MediaColumns.DISPLAY_NAME)
        return context.contentResolver.query(uri, columns, null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0) + cursor.getString(1) else null
        }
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

    private companion object {
        val GALLERY_FOLDER = "${Environment.DIRECTORY_PICTURES}/Kanso"
    }
}
