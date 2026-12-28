package app.kanso.reader

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentResolver
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.view.KeyEvent
import android.view.WindowManager
import androidx.activity.result.ActivityResult
import androidx.annotation.RequiresApi
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.File
import java.io.IOException
import java.net.InetAddress
import java.net.URL
import java.net.UnknownHostException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.concurrent.thread
import org.json.JSONObject

/**
 * Android features that Capacitor does not cover. The contract is in SPEC.md §5 and its TypeScript
 * side in src/adapters/native/kanso-native.ts.
 */
@CapacitorPlugin(
    name = "KansoNative",
    permissions = [
        Permission(alias = KansoNativePlugin.LOCAL_NETWORK, strings = ["android.permission.ACCESS_LOCAL_NETWORK"]),
    ],
)
class KansoNativePlugin : Plugin() {
    private lateinit var deviceFiles: DeviceFiles

    /**
     * All plugins share one thread. Copying a large comic there would keep everything else waiting,
     * the database included.
     */
    private lateinit var fileThread: ExecutorService

    private val downloads = Downloads()

    private val volumeKeys = VolumeKeys { direction ->
        notifyListeners(VOLUME_EVENT, JSObject().put("direction", direction))
    }

    /** The file of the last "Open with" that the app has not asked for yet. */
    private var launchUri: Uri? = null

    override fun load() {
        deviceFiles = DeviceFiles(context)
        fileThread = Executors.newSingleThreadExecutor()
    }

    override fun handleOnDestroy() {
        fileThread.shutdown()
        // Closing a connection is not allowed on the main thread.
        thread(name = "kanso-cancel") { downloads.cancelAll() }
    }

    @PluginMethod
    fun hasAllFilesAccess(call: PluginCall) {
        call.resolve(JSObject().put("granted", isStorageManager()))
    }

    /** Opens the settings of Android. Resolves when the reader comes back from there. */
    @PluginMethod
    fun requestAllFilesAccess(call: PluginCall) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            call.unavailable("All files access requires Android 11")
            return
        }
        val forThisApp = Intent(
            Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
            Uri.fromParts("package", context.packageName, null),
        )
        try {
            startActivityForResult(call, forThisApp, "onAllFilesAccessDecided")
        } catch (_: ActivityNotFoundException) {
            // Some manufacturers only have the list of all apps.
            startForResult(call, Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION), "onAllFilesAccessDecided")
        }
    }

    /** The settings report no result, so this asks again. */
    @ActivityCallback
    private fun onAllFilesAccessDecided(call: PluginCall?, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
        call?.resolve(JSObject().put("granted", isStorageManager()))
    }

    /** Folders and books in a folder. The adapter sorts them. */
    @PluginMethod
    fun listDirectory(call: PluginCall) = onFileThread(call) {
        call.resolve(JSObject().put("entries", deviceFiles.list(call.require("path"))))
    }

    @PluginMethod
    fun getDefaultStorageRoots(call: PluginCall) = onFileThread(call) {
        call.resolve(JSObject().put("roots", deviceFiles.roots(isStorageManager())))
    }

    @PluginMethod
    fun statFile(call: PluginCall) = onFileThread(call) {
        call.resolve(JSObject().put("file", deviceFiles.stat(call.require("path")) ?: JSONObject.NULL))
    }

    /** For files that cannot be streamed. A message can only carry text, and only a few megabytes. */
    @PluginMethod
    fun readFileChunk(call: PluginCall) = onFileThread(call) {
        val offset = call.data.getLong("offset")
        val length = call.data.getInt("length")
        if (offset < 0 || length !in 1..MAX_CHUNK_BYTES) throw IllegalArgumentException("Invalid range")
        val bytes = deviceFiles.read(call.require("path"), offset, length)
        call.resolve(JSObject().put("data", Base64.encodeToString(bytes, Base64.NO_WRAP)))
    }

    /** Copies a file of the device to a path below the private files of the app. */
    @PluginMethod
    fun copyToAppFiles(call: PluginCall) = onFileThread(call) {
        deviceFiles.copy(call.require("path"), appFile(call.require("destination")))
        call.resolve()
    }

    /**
     * Saves a file from the web to a path below the private files of the app. This takes as long as the
     * server wants, so it has a thread of its own.
     */
    @PluginMethod
    fun downloadFile(call: PluginCall) {
        thread(name = "kanso-download") {
            try {
                val destination = call.require("destination")
                downloads.run(downloadRequest(call), appFile(destination)) { received, total ->
                    val status = JSObject()
                        .put("destination", destination)
                        .put("received", received)
                        .put("total", total)
                    notifyListeners(DOWNLOAD_EVENT, status)
                }
                call.resolve()
            } catch (error: DownloadException) {
                call.reject(error.message, error.code, error)
            } catch (error: Exception) {
                call.reject("The file could not be downloaded", error)
            }
        }
    }

    private fun downloadRequest(call: PluginCall): DownloadRequest {
        val headers = call.getObject("headers") ?: JSObject()
        return DownloadRequest(
            url = URL(call.require("url")),
            headers = headers.keys().asSequence().associateWith { headers.getString(it).orEmpty() },
            followRedirects = call.getBoolean("followRedirects", true) == true,
        )
    }

    @PluginMethod
    fun cancelDownload(call: PluginCall) {
        try {
            downloads.cancel(appFile(call.require("destination")))
            call.resolve()
        } catch (error: Exception) {
            call.reject(error.message, error)
        }
    }

    private fun appFile(path: String): File {
        val root = context.filesDir.canonicalFile
        val file = File(root, path).canonicalFile
        if (!file.path.startsWith("${root.path}/")) throw IllegalArgumentException("Destination is outside of the app")
        return file
    }

    /** Resolves with no files if the reader cancels. */
    @PluginMethod
    fun pickFiles(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            // Android knows no type for most comics and would grey them out.
            .setType("*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        startForResult(call, intent, "onFilesPicked")
    }

    @ActivityCallback
    private fun onFilesPicked(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val data = result.data?.takeIf { result.resultCode == Activity.RESULT_OK }
        val clip = data?.clipData
        val uris = when {
            clip != null -> List(clip.itemCount) { clip.getItemAt(it).uri }
            else -> listOfNotNull(data?.data)
        }
        onFileThread(call) {
            val files = JSArray()
            for (uri in uris) files.put(JSObject().put("path", uri.toString()).put("name", deviceFiles.nameOf(uri)))
            call.resolve(JSObject().put("files", files))
        }
    }

    /** Lets the reader choose one folder. Resolves with null if they cancel. */
    @PluginMethod
    fun pickDirectory(call: PluginCall) {
        startForResult(call, Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "onDirectoryPicked")
    }

    @ActivityCallback
    private fun onDirectoryPicked(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val uri = result.data?.data?.takeIf { result.resultCode == Activity.RESULT_OK }
        onFileThread(call) {
            call.resolve(JSObject().put("folder", uri?.let(deviceFiles::keepFolder) ?: JSONObject.NULL))
        }
    }

    @PluginMethod
    fun releaseDirectory(call: PluginCall) = onFileThread(call) {
        deviceFiles.releaseFolder(Uri.parse(call.require("path")))
        call.resolve()
    }

    /**
     * Resolves with 0..1: the brightness of this window, or else that of the system, which is only
     * roughly right while Android adapts it to the light in the room. -1 if nobody knows.
     */
    @PluginMethod
    fun getBrightness(call: PluginCall) {
        activity.runOnUiThread {
            val own = activity.window.attributes.screenBrightness
            val brightness = if (own >= 0) own.toDouble() else readSystemBrightness()
            call.resolve(JSObject().put("value", brightness))
        }
    }

    private fun readSystemBrightness(): Double {
        val value = Settings.System.getInt(context.contentResolver, Settings.System.SCREEN_BRIGHTNESS, -1)
        return if (value < 0) -1.0 else (value / MAX_SYSTEM_BRIGHTNESS).coerceAtMost(1.0)
    }

    /** Only for this window. A negative value gives the brightness back to the system. */
    @PluginMethod
    fun setBrightness(call: PluginCall) {
        val value = call.getDouble("value")
        if (value == null || value.isNaN()) {
            call.reject("value is required")
            return
        }
        activity.runOnUiThread {
            val window = activity.window
            // Only counts once it is assigned as a whole.
            window.attributes = window.attributes.apply {
                screenBrightness =
                    if (value < 0) WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                    else value.toFloat().coerceIn(MIN_BRIGHTNESS, 1f)
            }
            call.resolve()
        }
    }

    /** From then on, the volume keys are reported as `volumeKeyPressed` and leave the volume alone. */
    @PluginMethod
    fun setVolumeKeyInterception(call: PluginCall) {
        val enabled = call.getBoolean("enabled")
        if (enabled == null) {
            call.reject("enabled is required")
            return
        }
        volumeKeys.isEnabled = enabled
        call.resolve()
    }

    /**
     * Called by `MainActivity` for every key. True if Android must not see it. After a reload of the
     * page, nobody listens any more, and the keys change the volume again.
     */
    fun handleKey(event: KeyEvent): Boolean = volumeKeys.handle(event, hasListeners(VOLUME_EVENT))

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

    /**
     * Lets the reader choose one of the apps that can do something with a text, such as a translator.
     * Resolves with `available: false` if there is none. Without <queries> in the manifest, Android
     * would say that every time.
     */
    @PluginMethod
    fun invokeProcessText(call: PluginCall) {
        val text = call.getString("text")
        if (text == null) {
            call.reject("text is required")
            return
        }
        val intent = Intent(Intent.ACTION_PROCESS_TEXT)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_PROCESS_TEXT, text)
            .putExtra(Intent.EXTRA_PROCESS_TEXT_READONLY, true)
        val isAvailable = try {
            val hasApp = context.packageManager.queryIntentActivities(intent, 0).isNotEmpty()
            if (hasApp) activity.startActivity(Intent.createChooser(intent, null))
            hasApp
        } catch (error: RuntimeException) {
            // The text may be too long to be handed over. The error does not contain it.
            Log.w(TAG, "No app could be opened for a text", error)
            false
        }
        call.resolve(JSObject().put("available", isAvailable))
    }

    /**
     * Since Android 17, other devices in the same network can only be reached with the permission of
     * the reader. Asks for it if `host` is one of them, and resolves at once for everything else.
     */
    @PluginMethod
    fun requestLocalNetworkAccess(call: PluginCall) {
        val host = call.getString("host")
        if (host == null) {
            call.reject("host is required")
            return
        }
        // Looking up a name can take many seconds.
        thread(name = "kanso-host") {
            val isGranted = Build.VERSION.SDK_INT < LOCAL_NETWORK_SDK ||
                getPermissionState(LOCAL_NETWORK) == PermissionState.GRANTED ||
                !isInLocalNetwork(host)
            if (isGranted) {
                call.resolve(JSObject().put("granted", true))
            } else {
                requestPermissionForAlias(LOCAL_NETWORK, call, "onLocalNetworkDecided")
            }
        }
    }

    @PermissionCallback
    private fun onLocalNetworkDecided(call: PluginCall) {
        call.resolve(JSObject().put("granted", getPermissionState(LOCAL_NETWORK) == PermissionState.GRANTED))
    }

    /** An unknown name is none of our business. The request itself will report that. */
    private fun isInLocalNetwork(host: String): Boolean = try {
        InetAddress.getAllByName(host).any { address ->
            val bytes = address.address
            val first = bytes[0].toInt() and 0xff
            val second = bytes[1].toInt() and 0xff
            address.isSiteLocalAddress ||
                address.isLinkLocalAddress ||
                // Private addresses of IPv6, and those that are shared by the customers of a provider.
                (bytes.size == 16 && first and 0xfe == 0xfc) ||
                (bytes.size == 4 && first == 100 && second in 64..127)
        }
    } catch (_: UnknownHostException) {
        false
    }

    /**
     * Called for every launch, also for the first one. Keeps the file until somebody asks for it, or
     * reports it at once if the app is already listening.
     */
    override fun handleOnNewIntent(intent: Intent) {
        super.handleOnNewIntent(intent)
        val uri = intent.data?.takeIf { intent.action == Intent.ACTION_VIEW } ?: return
        // Opening the app from the list of recent apps repeats the last intent.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val isListening = synchronized(this) {
            hasListeners(LAUNCH_EVENT).also { if (!it) launchUri = uri }
        }
        if (isListening) fileThread.execute { describeFile(uri)?.let { notifyListeners(LAUNCH_EVENT, it) } }
    }

    /**
     * Resolves with the file the app was opened with, or null after a normal launch. Only once, or
     * every reload would open it again.
     */
    @PluginMethod
    fun getInitialIntentFile(call: PluginCall) = onFileThread(call) {
        val uri = synchronized(this) { launchUri.also { launchUri = null } }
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
        // Another app must not make Kanso open its own private files.
        ContentResolver.SCHEME_FILE -> uri.path?.takeIf { deviceFiles.isShared(File(it)) }?.let { path ->
            JSObject()
                .put("path", path)
                .put("name", path.substringAfterLast('/'))
                .put("storageKind", "external")
        }
        ContentResolver.SCHEME_CONTENT ->
            JSObject()
                .put("path", uri.toString())
                .put("name", deviceFiles.nameOf(uri))
                .put("storageKind", "saf_uri")
        else -> null
    }

    private fun isStorageManager() =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager()

    /** Every failure reaches the caller. An exception on this thread would close the app. */
    private fun onFileThread(call: PluginCall, action: () -> Unit) {
        fileThread.execute {
            try {
                action()
            } catch (error: DeviceFileException) {
                call.reject(error.message, error.code, error)
            } catch (error: Exception) {
                call.reject(error.message ?: "The file could not be used", error)
            }
        }
    }

    private fun startForResult(call: PluginCall, intent: Intent, callback: String) {
        try {
            startActivityForResult(call, intent, callback)
        } catch (error: ActivityNotFoundException) {
            call.unavailable("This device has no app for that: ${error.message}")
        }
    }

    private fun PluginCall.require(name: String): String =
        getString(name) ?: throw IllegalArgumentException("$name is required")

    internal companion object {
        const val LOCAL_NETWORK = "localNetwork"
        private const val LOCAL_NETWORK_SDK = 37
        private const val TAG = "KansoNative"
        private val GALLERY_FOLDER = "${Environment.DIRECTORY_PICTURES}/Kanso"
        private const val LAUNCH_EVENT = "launchIntentFile"
        private const val DOWNLOAD_EVENT = "downloadProgress"
        private const val VOLUME_EVENT = "volumeKeyPressed"

        /** 0 would switch off the display of some devices. */
        private const val MIN_BRIGHTNESS = 0.01f
        private const val MAX_SYSTEM_BRIGHTNESS = 255.0
        private const val MAX_CHUNK_BYTES = 4 * 1024 * 1024
    }
}
