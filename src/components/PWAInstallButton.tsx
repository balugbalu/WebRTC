import { useState } from 'react';
import {
  Download,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  isColoredDarkHeader?: boolean;
  variant?: 'header' | 'banner' | 'dock';
}

export function PWAInstallButton({
  isColoredDarkHeader = false,
  variant = 'header',
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, isMobileBrowser, install } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  if (isInstalled) {
    return null;
  }

  // Show in header/dock when native prompt is ready OR on mobile browsers (iOS / Android)
  const shouldShowButton = isInstallable || isIOS || isMobileBrowser;
  if (!shouldShowButton) {
    return null;
  }

  const handleAction = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  const guideModal = showGuide && (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add WebRTC to Home Screen"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-md"
      style={{ backgroundColor: 'var(--modal-backdrop)' }}
    >
      <div
        className="glass-surface relative w-full max-w-sm rounded-3xl p-6"
        style={{ backgroundColor: 'var(--surface-solid)' }}
      >
        <button
          type="button"
          onClick={() => setShowGuide(false)}
          aria-label="Close"
          className="theme-panel absolute right-4 top-4 inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl hover:opacity-80"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="theme-accent-box flex h-11 w-11 items-center justify-center rounded-2xl">
          <Smartphone className="h-5 w-5" />
        </div>

        <h2 className="mt-4 font-display text-lg font-extrabold theme-text">
          Add WebRTC to Home Screen
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed theme-text-muted">
          Install WebRTC on your phone so it opens full-screen like a real
          app—even offline for Pass &amp; Play boards and Paper Tickets.
        </p>

        {isIOS ? (
          <ol className="mt-4 space-y-2.5 text-xs theme-text-soft">
            <li className="theme-panel flex items-center gap-3 rounded-2xl p-3">
              <Share className="h-4 w-4 theme-accent-text shrink-0" />
              <span>
                1. Tap the <strong>Share</strong> button at the bottom (or top)
                of Safari.
              </span>
            </li>
            <li className="theme-panel flex items-center gap-3 rounded-2xl p-3">
              <PlusSquare className="h-4 w-4 theme-accent-text shrink-0" />
              <span>
                2. Scroll down and tap <strong>Add to Home Screen</strong>, then
                tap <strong>Add</strong>.
              </span>
            </li>
          </ol>
        ) : (
          <ol className="mt-4 space-y-2.5 text-xs theme-text-soft">
            <li className="theme-panel flex items-center gap-3 rounded-2xl p-3">
              <MoreVertical className="h-4 w-4 theme-accent-text shrink-0" />
              <span>
                1. Tap your browser menu (<strong>⋮</strong>) in the corner.
              </span>
            </li>
            <li className="theme-panel flex items-center gap-3 rounded-2xl p-3">
              <PlusSquare className="h-4 w-4 theme-accent-text shrink-0" />
              <span>
                2. Tap <strong>Add to Home screen</strong> or{' '}
                <strong>Install app</strong>.
              </span>
            </li>
          </ol>
        )}

        <button
          type="button"
          onClick={() => setShowGuide(false)}
          className="theme-cta ds-cta mt-5 w-full min-h-[46px] rounded-2xl px-4 text-xs font-bold hover:brightness-105"
        >
          Got It
        </button>
      </div>
    </div>
  );

  if (variant === 'banner') {
    if (!isMobileBrowser || bannerDismissed) return guideModal || null;
    return (
      <>
        <div className="glass-surface flex items-center justify-between gap-3 rounded-2xl px-4 py-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="theme-accent-box flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
              <Smartphone className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold theme-text truncate">
                Get WebRTC as an App
              </div>
              <div className="text-[11px] theme-text-muted truncate">
                Add to your phone&apos;s home screen for quick full-screen play.
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleAction}
              className="theme-cta ds-cta inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold hover:brightness-105"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Add App</span>
            </button>
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              aria-label="Dismiss install banner"
              className="theme-panel inline-flex h-9 w-9 items-center justify-center rounded-xl hover:opacity-80"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        {guideModal}
      </>
    );
  }

  if (variant === 'dock') {
    return (
      <>
        <button
          type="button"
          onClick={handleAction}
          aria-label="Add WebRTC to your home screen"
          className="apple-dock-tab inline-flex min-h-[50px] min-w-[56px] flex-col items-center justify-center gap-0.5 rounded-[20px] px-3 py-1.5 text-[10px] font-semibold whitespace-nowrap shrink-0 hover:bg-white/10"
        >
          <Download className="h-[18px] w-[18px] theme-accent-text shrink-0" />
          <span>Add App</span>
        </button>
        {guideModal}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={handleAction}
        aria-label="Add WebRTC to your home screen"
        className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
          isColoredDarkHeader
            ? 'border-white/25 bg-white/15 text-white hover:bg-white/25'
            : 'theme-accent-box hover:opacity-90'
        }`}
      >
        <Download className="h-4 w-4 shrink-0" />
        <span className="hidden sm:inline">Add App</span>
      </button>
      {guideModal}
    </>
  );
}
