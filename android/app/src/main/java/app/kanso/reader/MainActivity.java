package app.kanso.reader;

import android.content.Intent;
import android.os.Bundle;
import android.view.KeyEvent;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Plugins inside the app project are not discovered automatically. Must run before super.
        registerPlugin(KansoNativePlugin.class);
        // Android closed the app in the background and now brings it back, with the intent from back
        // then. A book that was opened from another app must not open again.
        if (savedInstanceState != null) setIntent(new Intent(this, MainActivity.class));
        // Also passes the intent on to the plugins, like onNewIntent() does while the app is running.
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    /** Sees every key before the web view does. Volume keys can turn pages. */
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        // There is none yet while the app starts.
        PluginHandle handle = getBridge() == null ? null : getBridge().getPlugin("KansoNative");
        if (handle != null && handle.getInstance() instanceof KansoNativePlugin plugin && plugin.handleKey(event)) {
            return true;
        }
        return super.dispatchKeyEvent(event);
    }
}
