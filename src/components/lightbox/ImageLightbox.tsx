import { Download, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { IconButton } from '@/components/common/IconButton';
import { Modal } from '@/components/common/Modal';
import { themeVariables } from '@/components/common/theme-variables';
import { Toast } from '@/components/common/Toast';
import { formatFileSize, formatName, type ImageFile } from '@/core/image-file';
import { DEFAULT_CUSTOM_THEME, resolveTheme } from '@/core/themes';
import { exportImage } from '@/services/media-service';
import { useUiStore } from '@/store/ui-store';
import { attachLightboxGestures } from './lightbox-gestures';

/** Black in every theme, so that nothing competes with the image. */
const COLORS = themeVariables(resolveTheme('oled', DEFAULT_CUSTOM_THEME));

/**
 * One image on the whole screen, and nothing else until the reader taps it. Knows nothing about
 * where the image comes from. It is always shown as it is, without any dimming.
 */
export function ImageLightbox({ image, onClose }: { image: ImageFile; onClose: () => void }) {
  const surface = useRef<HTMLButtonElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const [showsToolbar, setShowsToolbar] = useState(false);
  const [size, setSize] = useState({ width: image.width, height: image.height });

  useEffect(() => {
    if (!picture.current) return;
    const blob = new Blob([image.bytes as Uint8Array<ArrayBuffer>], { type: image.mimeType });
    const url = URL.createObjectURL(blob);
    picture.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [image]);

  useEffect(() => {
    if (!surface.current || !picture.current || !backdrop.current) return;
    return attachLightboxGestures({
      surface: surface.current,
      image: picture.current,
      backdrop: backdrop.current,
      animated: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      onTap: () => setShowsToolbar((shown) => !shown),
      onDismiss: onClose,
    });
  }, [onClose]);

  return (
    <Modal label="Image viewer" placement="fullscreen" onClose={onClose}>
      <div style={COLORS} className="relative size-full overflow-hidden text-ink">
        <div ref={backdrop} className="absolute inset-0 bg-black" />
        {/* Being a button makes the controls available to keyboards and screen readers, too. */}
        <button
          ref={surface}
          type="button"
          aria-label="Image controls"
          aria-expanded={showsToolbar}
          className="absolute inset-0 block size-full touch-none outline-none select-none pt-safe-0 pb-safe-0 px-safe-0"
        >
          <img
            ref={picture}
            alt=""
            draggable={false}
            onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) =>
              setSize({ width, height })
            }
            className="pointer-events-none size-full object-contain"
          />
        </button>
        <Toolbar image={{ ...image, ...size }} isShown={showsToolbar} onClose={onClose} />
        {/* The one of the app is covered by this dialog. */}
        <Toast />
      </div>
    </Modal>
  );
}

function Toolbar(props: { image: ImageFile; isShown: boolean; onClose: () => void }) {
  const { image, isShown, onClose } = props;
  const [isExporting, setIsExporting] = useState(false);
  const showToast = useUiStore((state) => state.showToast);

  const onExport = async () => {
    setIsExporting(true);
    try {
      showToast(`Saved as ${await exportImage(image)}`);
    } catch (error) {
      console.error('Could not export the image', error);
      showToast('Couldn’t save the image.');
    } finally {
      setIsExporting(false);
    }
  };

  const details = [
    ...(image.width && image.height ? [`${image.width} × ${image.height}`] : []),
    formatName(image.mimeType),
    formatFileSize(image.bytes.length),
  ];
  return (
    <div
      className={`absolute inset-x-0 top-0 bg-bg/65 backdrop-blur-md transition-[opacity,visibility] duration-150 pt-safe-2 px-safe-4 motion-reduce:transition-none ${isShown ? 'visible opacity-100' : 'invisible opacity-0'}`}
    >
      <div className="mx-auto flex h-14 max-w-3xl items-center gap-1">
        <span className="-ml-3">
          <IconButton icon={X} label="Close" onClick={onClose} />
        </span>
        <p className="grow truncate text-center text-sm tabular-nums">{details.join(' · ')}</p>
        <span className="-mr-3">
          <IconButton
            icon={Download}
            label="Lossless Export"
            onClick={() => void onExport()}
            disabled={isExporting}
          />
        </span>
      </div>
    </div>
  );
}
