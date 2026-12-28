# Release builds run R8. Capacitor finds plugins and their methods through reflection, so R8
# cannot see that they are used.
-keep class app.kanso.reader.KansoNativePlugin { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin public class * { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod public <methods>;
}
-keepattributes *Annotation*

# Android calls the first one for every key, and the layout names the other one. R8 knows both cases.
# These rules make sure that it stays so.
-keep class app.kanso.reader.MainActivity {
    public boolean dispatchKeyEvent(android.view.KeyEvent);
}
-keep class app.kanso.reader.KansoWebView {
    public <init>(android.content.Context, android.util.AttributeSet);
}

# Readable crash reports.
-keepattributes SourceFile,LineNumberTable
