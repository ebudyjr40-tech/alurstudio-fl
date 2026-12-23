import { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Loader2, Upload } from 'lucide-react';
import {
  extractWorkspaceImageFilename,
  isVideoMediaUrl,
  uploadSceneImage,
} from '../lib/api';
import { getImageBackupAny, saveImageBackup } from '../lib/imageBackupStore';

interface SceneThumbnailProps {
  src?: string;
  alt: string;
  filename: string;
  mediaType?: 'image' | 'video';
  className?: string;
  onClickEmpty?: () => void;
  /** Optional IndexedDB fallback key (e.g. slot:scene_01_main:primary) when URL changed or was reset */
  backupKey?: string;
  /** Scene/slot slug used when re-uploading a recovered image backup to the server */
  uploadKey?: string;
  /** Called if a broken workspace URL was recovered and re-uploaded to server */
  onRecoveredUrl?: (newUrl: string, previousUrl?: string) => void;
  /** Compact variant for small gallery / reference sheet thumbnails */
  compact?: boolean;
}

const inFlightRestores = new Map<string, Promise<string | null>>();

function restoreFromBackupOnce(
  restoreCacheKey: string,
  uploadKey: string,
  backupDataUrl: string,
  originalUrl?: string,
  backupKey?: string,
): Promise<string | null> {
  const existing = inFlightRestores.get(restoreCacheKey);
  if (existing) return existing;

  const task = (async () => {
    try {
      const restoreFilename = extractWorkspaceImageFilename(originalUrl);
      const uploaded = await uploadSceneImage(uploadKey, backupDataUrl, {
        restoreFilename,
      });
      await saveImageBackup(uploaded.imageUrl, backupDataUrl, [
        backupKey,
        originalUrl,
      ]);
      return uploaded.imageUrl;
    } catch {
      return null;
    } finally {
      inFlightRestores.delete(restoreCacheKey);
    }
  })();

  inFlightRestores.set(restoreCacheKey, task);
  return task;
}

export function SceneThumbnail({
  src,
  alt,
  filename,
  mediaType,
  className = '',
  onClickEmpty,
  backupKey,
  uploadKey = 'recovered_panel',
  onRecoveredUrl,
  compact = false,
}: SceneThumbnailProps) {
  const [failed, setFailed] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [localFallbackDataUrl, setLocalFallbackDataUrl] = useState<string | null>(
    null,
  );
  const [retrySrc, setRetrySrc] = useState<string | null>(null);
  const attemptedRecoveryRef = useRef<string>('');
  const retriedServerRef = useRef<string>('');

  // Reset state whenever src changes (e.g. after uploading a new panel image/video)
  useEffect(() => {
    setFailed(false);
    setRecovering(false);
    setLocalFallbackDataUrl(null);
    setRetrySrc(null);
    attemptedRecoveryRef.current = '';
    retriedServerRef.current = '';
  }, [src, backupKey]);

  const activeSrc = localFallbackDataUrl || retrySrc || src;
  const isVideo = isVideoMediaUrl(activeSrc, mediaType);

  const handleImageError = async () => {
    // If localFallbackDataUrl itself somehow failed, mark failed
    if (localFallbackDataUrl) {
      setLocalFallbackDataUrl(null);
      setFailed(true);
      return;
    }

    if (!src) {
      setFailed(true);
      return;
    }

    const attemptSignature = `${src}|${backupKey || ''}`;
    if (!isVideo && attemptedRecoveryRef.current !== attemptSignature) {
      attemptedRecoveryRef.current = attemptSignature;
      setRecovering(true);
      try {
        const backupDataUrl = await getImageBackupAny(src, backupKey);
        if (backupDataUrl) {
          setLocalFallbackDataUrl(backupDataUrl);
          setFailed(false);
          setRecovering(false);
          const restoredUrl = await restoreFromBackupOnce(
            attemptSignature,
            uploadKey,
            backupDataUrl,
            src,
            backupKey,
          );
          if (restoredUrl && restoredUrl !== src) {
            onRecoveredUrl?.(restoredUrl, src);
          }
          return;
        }
      } catch {
        // Fall through to retry/failure
      } finally {
        setRecovering(false);
      }
    }

    // No IndexedDB backup found — retry once after server health check in case Chrome woke up during cold start / auth refresh
    if (
      retriedServerRef.current !== src &&
      src.startsWith('/api/workspace/') &&
      typeof navigator !== 'undefined' &&
      navigator.onLine !== false
    ) {
      retriedServerRef.current = src;
      setRecovering(true);
      try {
        const health = await fetch('/api/health', {
          cache: 'no-store',
          redirect: 'manual',
        });
        if (health.ok) {
          const sep = src.includes('?') ? '&' : '?';
          setRetrySrc(`${src}${sep}_r=${Date.now()}`);
          setRecovering(false);
          return;
        }
      } catch {
        // Fall through to failed state
      } finally {
        setRecovering(false);
      }
    }

    setFailed(true);
  };

  if (recovering && !localFallbackDataUrl) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-slate-100 text-slate-500 text-center select-none ${
          compact ? 'p-1' : 'px-4'
        } ${className}`}
      >
        <Loader2
          className={`${compact ? 'w-3.5 h-3.5' : 'w-6 h-6 mb-2'} animate-spin text-amber-500`}
        />
        {!compact && (
          <p className="text-xs font-medium text-slate-600">
            Memulihkan gambar dari cadangan...
          </p>
        )}
      </div>
    );
  }

  if (!activeSrc || failed) {
    const isBrokenExisting = Boolean(src && failed);

    if (compact) {
      return (
        <div
          className={`flex flex-col items-center justify-center bg-slate-100 text-slate-500 p-1 text-center select-none ${className}`}
        >
          <ImageIcon
            className={`w-4 h-4 ${isBrokenExisting ? 'text-amber-500' : 'text-slate-400'}`}
          />
          <span className="mt-0.5 text-[9px] font-medium leading-tight">
            {isBrokenExisting ? 'Perlu ulang' : 'Kosong'}
          </span>
        </div>
      );
    }

    const content = (
      <>
        {onClickEmpty ? (
          <Upload className="w-7 h-7 text-slate-400 mb-2" />
        ) : (
          <ImageIcon className="w-7 h-7 text-slate-400 mb-2" />
        )}
        <p className="text-xs font-medium text-slate-700">
          {isBrokenExisting
            ? isVideo
              ? 'Video sesi lama tidak ditemukan di server'
              : 'Gambar sesi lama tidak ditemukan di server'
            : 'Belum ada panel Google Flow'}
        </p>
        <p className="text-[11px] font-mono text-slate-500 mt-0.5 truncate max-w-full">
          {filename}
        </p>
        {onClickEmpty && (
          <span className="mt-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-slate-200 text-[11px] font-medium text-slate-700 shadow-xs">
            {isBrokenExisting
              ? 'Klik untuk unggah ulang media'
              : 'Klik untuk unggah gambar / video'}
          </span>
        )}
      </>
    );

    if (onClickEmpty) {
      return (
        <button
          type="button"
          onClick={onClickEmpty}
          className={`flex flex-col items-center justify-center bg-slate-100 hover:bg-slate-200/70 transition-colors text-slate-500 px-4 text-center cursor-pointer ${className}`}
        >
          {content}
        </button>
      );
    }

    return (
      <div
        className={`flex flex-col items-center justify-center bg-slate-100 text-slate-500 px-4 text-center select-none ${className}`}
      >
        {content}
      </div>
    );
  }

  if (isVideo) {
    return (
      <video
        key={activeSrc}
        src={activeSrc}
        muted
        loop
        autoPlay
        playsInline
        preload="metadata"
        onError={() => {
          void handleImageError();
        }}
        className={`object-cover ${className}`}
      />
    );
  }

  return (
    <img
      key={activeSrc}
      src={activeSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => {
        void handleImageError();
      }}
      className={`object-cover ${className}`}
    />
  );
}
