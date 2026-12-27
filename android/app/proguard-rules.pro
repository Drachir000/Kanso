# Release builds run R8. Capacitor finds plugins and their methods through reflection, so R8
# cannot see that they are used.
-keep class app.kanso.reader.KansoNativePlugin { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin public class * { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod public <methods>;
}
-keepattributes *Annotation*

# Readable crash reports.
-keepattributes SourceFile,LineNumberTable
