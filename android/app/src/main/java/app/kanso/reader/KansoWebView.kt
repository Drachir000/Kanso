package app.kanso.reader

import android.content.Context
import android.graphics.Rect
import android.util.AttributeSet
import android.view.ActionMode
import android.view.Menu
import android.view.MenuItem
import android.view.View
import android.view.textclassifier.TextClassifier
import com.getcapacitor.CapacitorWebView

/**
 * The web view of the app, set up in `res/layout/capacitor_bridge_layout_main.xml`, which replaces
 * the file of the same name in Capacitor.
 *
 * It can leave out Android's own toolbar above selected text, because books have a bar with
 * Kanso's actions there.
 */
class KansoWebView(context: Context, attrs: AttributeSet?) : CapacitorWebView(context, attrs) {

    private val systemClassifier = textClassifier

    var showsSelectionToolbar = true
        set(value) {
            field = value
            // Android adds suggestions such as "Define" on its own, past the callback below.
            setTextClassifier(if (value) systemClassifier else TextClassifier.NO_OP)
        }

    override fun startActionMode(callback: ActionMode.Callback?, type: Int): ActionMode? {
        val isSelection = callback != null && type == ActionMode.TYPE_FLOATING
        return super.startActionMode(if (isSelection) SelectionToolbar(callback) else callback, type)
    }

    /**
     * Empties the toolbar instead of refusing it: without a toolbar, the web view would drop the
     * selection. Android asks for the entries again whenever the selection changes.
     */
    private inner class SelectionToolbar(private val original: ActionMode.Callback) : ActionMode.Callback2() {

        override fun onCreateActionMode(mode: ActionMode, menu: Menu): Boolean =
            original.onCreateActionMode(mode, menu).also { hideIfUnwanted(menu) }

        override fun onPrepareActionMode(mode: ActionMode, menu: Menu): Boolean =
            original.onPrepareActionMode(mode, menu).also { hideIfUnwanted(menu) }

        override fun onActionItemClicked(mode: ActionMode, item: MenuItem): Boolean =
            original.onActionItemClicked(mode, item)

        override fun onDestroyActionMode(mode: ActionMode) = original.onDestroyActionMode(mode)

        override fun onGetContentRect(mode: ActionMode, view: View, outRect: Rect) {
            if (original is ActionMode.Callback2) original.onGetContentRect(mode, view, outRect)
            else super.onGetContentRect(mode, view, outRect)
        }

        private fun hideIfUnwanted(menu: Menu) {
            if (!showsSelectionToolbar) menu.clear()
        }
    }
}
