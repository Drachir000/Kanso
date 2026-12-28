package app.kanso.reader

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.storage.StorageManager
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream

/** Why a file of the device cannot be used. The code reaches the TypeScript adapters. */
class DeviceFileException(val code: String, message: String, cause: Throwable? = null) :
    IOException(message, cause) {
    companion object {
        const val NOT_FOUND = "NOT_FOUND"
        const val NO_ACCESS = "NO_ACCESS"
    }
}

/**
 * Files that belong to the reader. An address is either a real path, or a `content://` address that
 * Android gave out for a picked file or folder.
 *
 * Nothing in here can change or delete one of them.
 */
class DeviceFiles(private val context: Context) {
    private val resolver: ContentResolver get() = context.contentResolver

    /** Folders, and files that may be books. Hidden ones are left out. */
    fun list(address: String): JSArray = guarded(address) {
        if (isContent(address)) listDocuments(Uri.parse(address)) else listFiles(sharedFile(address))
    }

    /** Size and date, or null if the file is gone. The size is -1 if nobody knows it. */
    fun stat(address: String): JSObject? = try {
        guarded(address) {
            if (isContent(address)) statDocument(Uri.parse(address)) else statFile(sharedFile(address))
        }
    } catch (error: DeviceFileException) {
        if (error.code == DeviceFileException.NOT_FOUND) null else throw error
    }

    /** Fewer bytes than asked for mean that the file ends there. */
    fun read(address: String, offset: Long, length: Int): ByteArray = guarded(address) {
        open(address).use { input ->
            skipFully(input, offset)
            val buffer = ByteArray(length)
            var filled = 0
            while (filled < length) {
                val count = input.read(buffer, filled, length - filled)
                if (count < 0) break
                filled += count
            }
            if (filled == length) buffer else buffer.copyOf(filled)
        }
    }

    /** Leaves nothing behind if it fails. */
    fun copy(address: String, target: File) = guarded(address) {
        target.parentFile?.mkdirs()
        try {
            open(address).use { input -> target.outputStream().use { input.copyTo(it, COPY_BUFFER) } }
        } catch (error: Exception) {
            target.delete()
            throw error
        }
    }

    /** What a file is called. The address of a picked file does not have to contain its name. */
    fun nameOf(uri: Uri): String {
        val name = try {
            query(uri) { if (it.moveToFirst()) it.text(OpenableColumns.DISPLAY_NAME) else null }
        } catch (_: Exception) {
            // The other app did not share access, or is gone. Opening the file will tell.
            null
        }
        return name ?: uri.lastPathSegment?.substringAfterLast('/').orEmpty()
    }

    /** True for files that other apps can see, too. Private files of Kanso are never a book. */
    fun isShared(file: File): Boolean {
        val path = file.canonicalPath
        return volumes().any { (_, root) -> path == root.path || path.startsWith("${root.path}/") }
    }

    /** Where browsing can start. */
    fun roots(hasAllFilesAccess: Boolean): JSArray {
        val roots = JSArray()
        fun add(label: String, path: String, isPicked: Boolean = false) {
            roots.put(JSObject().put("label", label).put("path", path).put("isPicked", isPicked))
        }
        if (hasAllFilesAccess) {
            for ((label, root) in volumes()) add(label, root.path)
            for (name in COMMON_FOLDERS) {
                val folder = File(Environment.getExternalStorageDirectory(), name)
                if (folder.isDirectory) add(name, folder.path)
            }
        }
        for (permission in resolver.persistedUriPermissions) {
            val uri = permission.uri
            if (!permission.isReadPermission || !DocumentsContract.isTreeUri(uri)) continue
            add(folderName(uri), uri.toString(), isPicked = true)
        }
        return roots
    }

    /** Keeps the access to a folder after the app was closed. */
    fun keepFolder(uri: Uri): JSObject {
        resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        return JSObject().put("label", folderName(uri)).put("path", uri.toString())
    }

    fun releaseFolder(uri: Uri) {
        val isKept = resolver.persistedUriPermissions.any { it.uri == uri && it.isReadPermission }
        if (isKept) resolver.releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }

    private fun listFiles(folder: File): JSArray {
        val files = folder.listFiles() ?: throw unavailable(folder)
        val entries = JSArray()
        for (file in files) {
            entries.putEntry(file.name, file.path, file.isDirectory, file.length(), file.lastModified())
        }
        return entries
    }

    private fun statFile(file: File): JSObject {
        if (!file.isFile || !file.canRead()) throw unavailable(file)
        return JSObject().put("size", file.length()).put("modifiedAt", file.lastModified())
    }

    /** Without access, Android pretends that files of other apps do not exist. */
    private fun unavailable(file: File): DeviceFileException {
        val hasAccess = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager()
        val code = if (hasAccess && !file.exists()) DeviceFileException.NOT_FOUND else DeviceFileException.NO_ACCESS
        return DeviceFileException(code, "Cannot read ${file.path}")
    }

    private fun listDocuments(folder: Uri): JSArray {
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(folder, documentId(folder))
        val entries = JSArray()
        query(children) { cursor ->
            while (cursor.moveToNext()) {
                val id = cursor.text(DocumentsContract.Document.COLUMN_DOCUMENT_ID) ?: continue
                val name = cursor.text(DocumentsContract.Document.COLUMN_DISPLAY_NAME) ?: continue
                val type = cursor.text(DocumentsContract.Document.COLUMN_MIME_TYPE)
                entries.putEntry(
                    name,
                    DocumentsContract.buildDocumentUriUsingTree(folder, id).toString(),
                    type == DocumentsContract.Document.MIME_TYPE_DIR,
                    cursor.number(DocumentsContract.Document.COLUMN_SIZE) ?: 0,
                    cursor.number(DocumentsContract.Document.COLUMN_LAST_MODIFIED) ?: 0,
                )
            }
        }
        return entries
    }

    private fun statDocument(uri: Uri): JSObject = query(uri) { cursor ->
        if (!cursor.moveToFirst()) throw FileNotFoundException("No such document")
        JSObject()
            .put("size", cursor.number(OpenableColumns.SIZE) ?: -1L)
            .put("modifiedAt", cursor.number(DocumentsContract.Document.COLUMN_LAST_MODIFIED) ?: 0L)
    }

    private fun folderName(tree: Uri): String =
        nameOf(DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree)))

    /** A picked folder has the address `…/tree/<id>`, and everything in it `…/tree/<id>/document/<id>`. */
    private fun documentId(uri: Uri): String {
        val isInside = uri.pathSegments.run { size >= 4 && get(2) == "document" }
        return if (isInside) DocumentsContract.getDocumentId(uri) else DocumentsContract.getTreeDocumentId(uri)
    }

    private fun open(address: String): InputStream {
        if (isContent(address)) {
            return resolver.openInputStream(Uri.parse(address)) ?: throw FileNotFoundException("No content")
        }
        val file = sharedFile(address)
        if (!file.isFile || !file.canRead()) throw unavailable(file)
        return FileInputStream(file)
    }

    private fun skipFully(input: InputStream, offset: Long) {
        var left = offset
        while (left > 0) {
            val skipped = input.skip(left)
            if (skipped <= 0) {
                if (input.read() < 0) return
                left -= 1
            } else {
                left -= skipped
            }
        }
    }

    private fun sharedFile(path: String): File {
        val file = File(path)
        if (!isShared(file)) throw DeviceFileException(DeviceFileException.NO_ACCESS, "Not a shared file: $path")
        return file
    }

    /** The internal storage and all memory cards, by their names. */
    private fun volumes(): List<Pair<String, File>> {
        val primary = Environment.getExternalStorageDirectory().canonicalFile
        val others = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            context.getSystemService(StorageManager::class.java).storageVolumes
                .filter { !it.isPrimary && it.state == Environment.MEDIA_MOUNTED }
                .mapNotNull { volume ->
                    volume.directory?.let { volume.getDescription(context) to it.canonicalFile }
                }
        } else {
            emptyList()
        }
        return listOf("Internal storage" to primary) + others
    }

    private fun <T> query(uri: Uri, read: (Cursor) -> T): T {
        val cursor = resolver.query(uri, null, null, null, null) ?: throw FileNotFoundException("No answer")
        return cursor.use(read)
    }

    /** Every storage app has its own way to say that a file is gone. */
    private fun <T> guarded(address: String, action: () -> T): T = try {
        action()
    } catch (error: DeviceFileException) {
        throw error
    } catch (error: SecurityException) {
        throw DeviceFileException(DeviceFileException.NO_ACCESS, "No access to $address", error)
    } catch (error: FileNotFoundException) {
        throw DeviceFileException(DeviceFileException.NOT_FOUND, "Not found: $address", error)
    } catch (error: IllegalArgumentException) {
        throw DeviceFileException(DeviceFileException.NOT_FOUND, "Not found: $address", error)
    }

    private fun JSArray.putEntry(name: String, path: String, isDirectory: Boolean, size: Long, modifiedAt: Long) {
        val extension = name.substringAfterLast('.', "").lowercase()
        if (name.startsWith('.') || (!isDirectory && extension !in BOOK_EXTENSIONS)) return
        put(
            JSObject()
                .put("name", name)
                .put("path", path)
                .put("isDirectory", isDirectory)
                .put("size", if (isDirectory) 0 else size)
                .put("modifiedAt", modifiedAt)
        )
    }

    private fun Cursor.text(column: String): String? =
        getColumnIndex(column).takeIf { it >= 0 && !isNull(it) }?.let(::getString)

    private fun Cursor.number(column: String): Long? =
        getColumnIndex(column).takeIf { it >= 0 && !isNull(it) }?.let(::getLong)

    companion object {
        /** The same as in src/core/device-path.ts. */
        private val BOOK_EXTENSIONS = setOf("epub", "cbz", "cbr", "cb7", "mobi", "azw3", "fb2")
        private val COMMON_FOLDERS = listOf(Environment.DIRECTORY_DOWNLOADS, "Books", "Manga", "Comics", "Documents")
        private const val COPY_BUFFER = 256 * 1024

        fun isContent(address: String) = address.startsWith("${ContentResolver.SCHEME_CONTENT}:")
    }
}
