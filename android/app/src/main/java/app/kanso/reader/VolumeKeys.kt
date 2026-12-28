package app.kanso.reader

import android.view.KeyEvent

/**
 * Decides which presses of the volume keys turn pages. Android has to miss all of a press or nothing
 * of it: its volume slider appears after any part that gets through.
 *
 * `report` gets `up` or `down`. Apart from `isEnabled`, everything happens on the main thread.
 */
internal class VolumeKeys(private val report: (direction: String) -> Unit) {

    @Volatile
    var isEnabled = false

    /** Keys that are down and belong to Kanso until they are up again. */
    private val held = mutableSetOf<Int>()
    private var reportedAt = 0L

    /** True if the event is used up. */
    fun handle(event: KeyEvent, hasListener: Boolean): Boolean {
        val direction = when (event.keyCode) {
            KeyEvent.KEYCODE_VOLUME_UP -> "up"
            KeyEvent.KEYCODE_VOLUME_DOWN -> "down"
            else -> return false
        }
        val isActive = isEnabled && hasListener
        return when (event.action) {
            KeyEvent.ACTION_DOWN -> {
                val isFirst = event.repeatCount == 0
                if (isFirst) {
                    if (isActive) held.add(event.keyCode) else held.remove(event.keyCode)
                }
                val isOwn = event.keyCode in held
                if (isOwn && isActive && (isFirst || event.eventTime - reportedAt >= REPEAT_MS)) {
                    reportedAt = event.eventTime
                    report(direction)
                }
                isOwn
            }
            KeyEvent.ACTION_UP -> held.remove(event.keyCode)
            else -> false
        }
    }

    private companion object {
        /** Android repeats a held key every 50 ms, which no page can follow. */
        const val REPEAT_MS = 300L
    }
}
