package app.kanso.reader

import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch

/** Why a download ended without a file. The code reaches the TypeScript adapters. */
class DownloadException(val code: String, message: String, cause: Throwable? = null) :
    IOException(message, cause) {
    companion object {
        const val UNAUTHORIZED = "UNAUTHORIZED"
        const val FORBIDDEN = "FORBIDDEN"
        const val MOVED = "MOVED"
        const val NOT_FOUND = "NOT_FOUND"
        const val TIMEOUT = "TIMEOUT"
        const val CANCELLED = "CANCELLED"
    }
}

/**
 * What to ask a server for. Android sends the same headers to the next address after a redirect, so a
 * request with a token must not follow any.
 */
class DownloadRequest(
    val url: URL,
    val headers: Map<String, String> = emptyMap(),
    val followRedirects: Boolean = true,
)

/**
 * Files from the web. Unlike the downloads of Capacitor's own plugin, these can be cancelled, and then
 * they really end. A file only appears at its destination once it is complete.
 */
class Downloads {
    /** Every destination has at most one. */
    private val running = ConcurrentHashMap<File, Download>()

    /**
     * Blocks until the file is there. `onProgress` gets the number of bytes that have arrived, and the
     * size of the file or -1. An older download to the same place is cancelled.
     */
    fun run(request: DownloadRequest, target: File, onProgress: (received: Long, total: Long) -> Unit) {
        val download = Download(request, target)
        val previous = running.put(target, download)
        try {
            previous?.cancel()
            // Both would write to the same file.
            previous?.ended?.await()
            download.run(onProgress)
        } finally {
            download.ended.countDown()
            running.remove(target, download)
        }
    }

    fun cancel(target: File) {
        running[target]?.cancel()
    }

    fun cancelAll() {
        running.values.forEach { it.cancel() }
    }
}

private class Download(private val request: DownloadRequest, private val target: File) {
    val ended = CountDownLatch(1)

    @Volatile private var isCancelled = false

    @Volatile private var connection: HttpURLConnection? = null

    /** Closing the connection also ends a read that is waiting for the server. */
    fun cancel() {
        isCancelled = true
        connection?.disconnect()
    }

    fun run(onProgress: (received: Long, total: Long) -> Unit) {
        val unfinished = File(target.path + ".partial")
        try {
            target.parentFile?.mkdirs()
            save(unfinished, onProgress)
            if (isCancelled) throw cancelled()
            if (!unfinished.renameTo(target)) throw IOException("The file cannot be moved")
        } catch (error: Exception) {
            unfinished.delete()
            throw when {
                isCancelled -> cancelled(error)
                error is SocketTimeoutException ->
                    DownloadException(DownloadException.TIMEOUT, "The server does not answer", error)
                else -> error
            }
        } finally {
            connection?.disconnect()
        }
    }

    private fun save(file: File, onProgress: (received: Long, total: Long) -> Unit) {
        val open = request.url.openConnection() as HttpURLConnection
        connection = open
        open.connectTimeout = CONNECT_TIMEOUT_MS
        open.readTimeout = READ_TIMEOUT_MS
        // Otherwise Android asks for a packed answer, and nobody knows its size.
        open.setRequestProperty("Accept-Encoding", "identity")
        // The default contains the model of the phone.
        open.setRequestProperty("User-Agent", "Kanso")
        for ((name, value) in request.headers) open.setRequestProperty(name, value)
        open.instanceFollowRedirects = request.followRedirects
        if (isCancelled) throw cancelled()
        val status = open.responseCode
        if (status !in 200..299) throw DownloadException(codeOf(status), "The server answers with $status")

        val total = open.contentLengthLong
        var received = 0L
        var reportedAt = 0L
        open.inputStream.use { input ->
            file.outputStream().use { output ->
                val buffer = ByteArray(BUFFER_BYTES)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (isCancelled) throw cancelled()
                    output.write(buffer, 0, count)
                    received += count
                    val now = System.nanoTime()
                    if (now - reportedAt >= REPORT_INTERVAL_NS) {
                        reportedAt = now
                        onProgress(received, total)
                    }
                }
            }
        }
        if (total >= 0 && received != total) throw IOException("The connection ended too early")
        onProgress(received, total)
    }

    private fun codeOf(status: Int) = when (status) {
        401 -> DownloadException.UNAUTHORIZED
        403 -> DownloadException.FORBIDDEN
        in 300..399 -> DownloadException.MOVED
        else -> DownloadException.NOT_FOUND
    }

    private fun cancelled(cause: Throwable? = null) =
        DownloadException(DownloadException.CANCELLED, "The download was cancelled", cause)

    private companion object {
        const val CONNECT_TIMEOUT_MS = 10_000
        const val READ_TIMEOUT_MS = 30_000
        const val BUFFER_BYTES = 64 * 1024
        const val REPORT_INTERVAL_NS = 100_000_000L
    }
}
