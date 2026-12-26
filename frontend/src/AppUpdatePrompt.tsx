import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import './app-update.css';

const LATEST_RELEASE_URL = 'https://api.github.com/repos/Archit0720/bluff-royale/releases/latest';
const RELEASE_CACHE_KEY = 'playadda_latest_android_release';
const DISMISSED_UPDATE_KEY = 'playadda_dismissed_android_update';
const RELEASE_CACHE_MS = 6 * 60 * 60 * 1000;
const DISMISSED_UPDATE_MS = 24 * 60 * 60 * 1000;

type AndroidRelease = {
  build: number;
  tag: string;
  title: string;
  downloadUrl: string;
  checkedAt: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function releaseFromResponse(value: unknown): Omit<AndroidRelease, 'checkedAt'> {
  if (!isRecord(value) || typeof value.tag_name !== 'string') {
    throw new Error('The latest GitHub release has no valid tag.');
  }
  const tag = value.tag_name;
  const versionMatch = /(?:^|[-_])v(\d+)$/i.exec(tag);
  const build = versionMatch ? Number(versionMatch[1]) : NaN;
  if (!Number.isSafeInteger(build) || build < 1) {
    throw new Error(`Release tag "${tag}" must end with v<versionCode>.`);
  }

  const assets = Array.isArray(value.assets) ? value.assets : [];
  const apk = assets.find((asset): asset is Record<string, unknown> =>
    isRecord(asset) && asset.name === 'PlayAdda.apk'
    && typeof asset.browser_download_url === 'string'
    && asset.browser_download_url.startsWith('https://'),
  );
  if (!apk || typeof apk.browser_download_url !== 'string') {
    throw new Error('The latest release does not contain a public PlayAdda.apk asset.');
  }

  return {
    build,
    tag,
    title: typeof value.name === 'string' && value.name.trim() ? value.name : tag,
    downloadUrl: apk.browser_download_url,
  };
}

function readCachedRelease(): AndroidRelease | null {
  try {
    const raw = localStorage.getItem(RELEASE_CACHE_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (
      !isRecord(value)
      || !Number.isSafeInteger(value.build)
      || typeof value.tag !== 'string'
      || typeof value.title !== 'string'
      || typeof value.downloadUrl !== 'string'
      || !value.downloadUrl.startsWith('https://')
      || typeof value.checkedAt !== 'number'
    ) return null;
    return value as AndroidRelease;
  } catch (error) {
    console.warn('Could not read the cached Android release version.', error);
    return null;
  }
}

function wasDismissedRecently(build: number, now: number): boolean {
  try {
    const raw = localStorage.getItem(DISMISSED_UPDATE_KEY);
    if (!raw) return false;
    const value: unknown = JSON.parse(raw);
    return isRecord(value)
      && value.build === build
      && typeof value.dismissedAt === 'number'
      && now - value.dismissedAt < DISMISSED_UPDATE_MS;
  } catch (error) {
    console.warn('Could not read the Android update dismissal setting.', error);
    return false;
  }
}

export default function AppUpdatePrompt() {
  const [available, setAvailable] = useState<AndroidRelease | null>(null);
  const [openError, setOpenError] = useState('');
  const [announcementVisible, setAnnouncementVisible] = useState(
    () => document.documentElement.dataset.announcementPopup === 'open',
  );
  const checking = useRef(false);

  const checkForUpdate = useCallback(async () => {
    if (Capacitor.getPlatform() !== 'android' || checking.current) return;
    checking.current = true;
    try {
      const installedApp = await App.getInfo();
      const installedBuild = Number.parseInt(installedApp.build, 10);
      if (!Number.isSafeInteger(installedBuild) || installedBuild < 1) {
        throw new Error(`Installed app has an invalid versionCode: "${installedApp.build}".`);
      }

      const now = Date.now();
      let latest = readCachedRelease();
      if (!latest || now - latest.checkedAt >= RELEASE_CACHE_MS) {
        const response = await fetch(LATEST_RELEASE_URL, {
          headers: { Accept: 'application/vnd.github+json' },
        });
        if (!response.ok) {
          throw new Error(`GitHub release check failed with HTTP ${response.status}.`);
        }
        latest = { ...releaseFromResponse(await response.json()), checkedAt: now };
        try {
          localStorage.setItem(RELEASE_CACHE_KEY, JSON.stringify(latest));
        } catch (error) {
          console.warn('Could not cache the latest Android release version.', error);
        }
      }

      if (latest.build <= installedBuild || wasDismissedRecently(latest.build, now)) {
        setAvailable(null);
        return;
      }
      setAvailable(latest);
    } catch (error) {
      console.warn('Could not check for PlayAdda updates.', error);
    } finally {
      checking.current = false;
    }
  }, []);

  useEffect(() => {
    const handleAnnouncement = (event: Event) => {
      setAnnouncementVisible((event as CustomEvent<boolean>).detail === true);
    };
    window.addEventListener('playadda:announcement-popup', handleAnnouncement);
    return () => window.removeEventListener('playadda:announcement-popup', handleAnnouncement);
  }, []);

  useEffect(() => {
    const visible = Boolean(available && !announcementVisible);
    window.dispatchEvent(new CustomEvent('playadda:update-prompt', { detail: visible }));
    return () => {
      if (visible) window.dispatchEvent(new CustomEvent('playadda:update-prompt', { detail: false }));
    };
  }, [available, announcementVisible]);

  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return;
    void checkForUpdate();
    let disposed = false;
    let listener: PluginListenerHandle | undefined;
    App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void checkForUpdate();
    }).then((handle) => {
      if (disposed) void handle.remove();
      else listener = handle;
    }).catch((error: unknown) => {
      console.warn('Could not listen for Android app resume events.', error);
    });
    return () => {
      disposed = true;
      if (listener) void listener.remove();
    };
  }, [checkForUpdate]);

  useEffect(() => {
    if (!available || announcementVisible) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [available, announcementVisible]);

  function dismiss() {
    if (!available) return;
    try {
      localStorage.setItem(
        DISMISSED_UPDATE_KEY,
        JSON.stringify({ build: available.build, dismissedAt: Date.now() }),
      );
    } catch (error) {
      console.warn('Could not save the Android update dismissal setting.', error);
    }
    setAvailable(null);
  }

  async function openUpdate() {
    if (!available) return;
    setOpenError('');
    try {
      await Browser.open({ url: available.downloadUrl });
      dismiss();
    } catch (error) {
      console.error('Could not open the PlayAdda APK download.', error);
      setOpenError('Could not open the download. Please try again or use the Download App menu.');
    }
  }

  if (!available || announcementVisible) return null;
  return createPortal(
    <div className="app-update-backdrop">
      <section className="app-update-dialog" role="dialog" aria-modal="true" aria-labelledby="app-update-title">
        <span className="eyebrow">BLUFF ROYALE · ANDROID UPDATE</span>
        <h2 id="app-update-title">A NEW VERSION IS READY</h2>
        <p>{available.title} is available. Update now to get the latest version.</p>
        {openError && <p className="app-update-error" role="alert">{openError}</p>}
        <button type="button" className="gold app-update-action" onClick={() => void openUpdate()}>UPDATE NOW</button>
        <button type="button" className="dark app-update-later" onClick={dismiss}>LATER</button>
        <small>Android will ask you to confirm installation.</small>
      </section>
    </div>,
    document.body,
  );
}
