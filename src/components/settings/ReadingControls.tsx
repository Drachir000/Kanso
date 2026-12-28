import { Switch } from '@/components/common/Switch';
import { isAndroid } from '@/services/system-service';
import { useSettingsStore } from '@/store/settings-store';
import { TapZoneEditor } from './TapZoneEditor';

/** How pages are turned, and what else fingers and keys do in a book. */
export function ReadingControls() {
  const { brightnessGesture, volumeKeys, showFooterClock, change } = useSettingsStore();
  return (
    <div className="space-y-5">
      <TapZoneEditor />
      <div>
        <Switch
          label="Brightness gesture"
          checked={brightnessGesture}
          onChange={(isOn) => void change('brightnessGesture', isOn)}
        />
        <p className="text-xs text-muted">
          Drag up or down near the left edge of the page.{' '}
          {isAndroid()
            ? 'The brightness of your phone comes back when you close the book.'
            : 'The page gets darker, but not your screen.'}
        </p>
      </div>
      {isAndroid() && (
        <div>
          <Switch
            label="Turn pages with the volume keys"
            checked={volumeKeys.enabled}
            onChange={(enabled) => void change('volumeKeys', { ...volumeKeys, enabled })}
          />
          <p className="text-xs text-muted">
            {volumeKeys.inverted ? 'Volume up' : 'Volume down'} is the next page. Outside of books,
            the keys change the volume as usual.
          </p>
          {volumeKeys.enabled && (
            <Switch
              label="Invert volume keys"
              checked={volumeKeys.inverted}
              onChange={(inverted) => void change('volumeKeys', { ...volumeKeys, inverted })}
            />
          )}
        </div>
      )}
      <Switch
        label="Clock below the page"
        checked={showFooterClock}
        onChange={(isOn) => void change('showFooterClock', isOn)}
      />
    </div>
  );
}
