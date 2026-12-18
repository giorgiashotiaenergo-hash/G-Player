import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  Film,
  FolderOpen,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Share2,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatBytes, formatDuration } from './QueueTable';

export type RepeatMode = 'off' | 'all' | 'one';

export interface PlayableMedia {
  id: string;
  title: string;
  category: 'audio' | 'video';
  format: string;
  qualityLabel: string;
  size: number;
  duration?: number;
  streamUrl: string;
  downloadUrl?: string;
  filename?: string;
  relativePath?: string;
  sourceUrl?: string;
  thumbnail?: string;
  domain?: string;
  isLocal?: boolean;
}

interface MediaPlayerProps {
  item: PlayableMedia;
  hasPrev: boolean;
  hasNext: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onPrev: () => void;
  onNext: () => void;
  onTrackEnded: () => void;
  onShare?: (item: PlayableMedia) => Promise<'shared' | 'copied' | 'failed'>;
  autoPlaySignal?: number;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export const MediaPlayer: React.FC<MediaPlayerProps> = ({
  item,
  hasPrev,
  hasNext,
  shuffle,
  repeatMode,
  onToggleShuffle,
  onCycleRepeat,
  onPrev,
  onNext,
  onTrackEnded,
  onShare,
  autoPlaySignal,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [duration, setDuration] = useState(item.duration || 0);
  const [showRemaining, setShowRemaining] = useState(false);
  const [volume, setVolume] = useState(0.9);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [thumbError, setThumbError] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<'idle' | 'copied' | 'shared'>('idle');

  const isGif = item.format.toLowerCase() === 'gif';
  const isVideo = item.category === 'video' && !isGif;

  const getMediaEl = useCallback((): HTMLMediaElement | null => {
    if (isGif) return null;
    return isVideo ? videoRef.current : audioRef.current;
  }, [isGif, isVideo]);

  useEffect(() => {
    setCurrentTime(0);
    setBufferedEnd(0);
    setDuration(item.duration || 0);
    setIsPlaying(false);
    setMediaError(false);
    setThumbError(false);
  }, [item.id, item.duration]);

  useEffect(() => {
    const el = getMediaEl();
    if (!el) return;
    el.volume = isMuted ? 0 : volume;
    el.muted = isMuted;
    el.playbackRate = playbackRate;
    el.loop = repeatMode === 'one';
  }, [getMediaEl, volume, isMuted, playbackRate, repeatMode, item.id]);

  useEffect(() => {
    if (!autoPlaySignal) return;
    const el = getMediaEl();
    if (el) {
      el.play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    }
  }, [autoPlaySignal, item.id, getMediaEl]);

  // Track fullscreen changes
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePlay = useCallback(() => {
    const el = getMediaEl();
    if (!el) return;
    if (el.paused) {
      el.play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    } else {
      el.pause();
      setIsPlaying(false);
    }
  }, [getMediaEl]);

  const seekBy = useCallback(
    (deltaSeconds: number) => {
      const el = getMediaEl();
      if (!el) return;
      const total = Number.isFinite(el.duration) ? el.duration : duration;
      const next = Math.max(0, Math.min(total || 0, el.currentTime + deltaSeconds));
      el.currentTime = next;
      setCurrentTime(next);
    },
    [duration, getMediaEl]
  );

  const toggleFullscreen = useCallback(async () => {
    if (!isVideo) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (containerRef.current?.requestFullscreen) {
        await containerRef.current.requestFullscreen();
      } else if (videoRef.current?.requestFullscreen) {
        await videoRef.current.requestFullscreen();
      }
    } catch {
      // ignore fullscreen denial
    }
  }, [isVideo]);

  const togglePiP = useCallback(async () => {
    if (!isVideo || !videoRef.current) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled && videoRef.current.requestPictureInPicture) {
        await videoRef.current.requestPictureInPicture();
      }
    } catch {
      // ignore PiP denial
    }
  }, [isVideo]);

  // Keyboard shortcuts for standard player ergonomics
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        if (target.getAttribute('type') !== 'range') return;
      }

      if (e.code === 'Space' || e.key.toLowerCase() === 'k') {
        if (!isGif) {
          e.preventDefault();
          togglePlay();
        }
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
        e.preventDefault();
        seekBy(-10);
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
        e.preventDefault();
        seekBy(10);
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setIsMuted((m) => !m);
      } else if (e.key.toLowerCase() === 'f' && isVideo) {
        e.preventDefault();
        void toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isGif, isVideo, seekBy, toggleFullscreen, togglePlay]);

  // OS / Lockscreen / Bluetooth Media Session integration
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const artworkUrl = item.thumbnail
      ? `${window.location.origin}/api/thumbnail?url=${encodeURIComponent(item.thumbnail)}`
      : `${window.location.origin}/assets/favicon.png`;

    try {
      ms.metadata = new MediaMetadata({
        title: item.title,
        artist: item.domain || 'G player',
        album: item.isLocal ? 'ლოკალური მედია' : `G player · ${item.format.toUpperCase()}`,
        artwork: [{ src: artworkUrl, sizes: '192x192', type: 'image/png' }],
      });
    } catch {
      // ignore metadata errors on unsupported browsers
    }

    const safeSetHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // unsupported action
      }
    };

    safeSetHandler('play', () => {
      const el = getMediaEl();
      el?.play().then(() => setIsPlaying(true)).catch(() => {});
    });
    safeSetHandler('pause', () => {
      const el = getMediaEl();
      el?.pause();
      setIsPlaying(false);
    });
    safeSetHandler('previoustrack', hasPrev ? onPrev : null);
    safeSetHandler('nexttrack', hasNext ? onNext : null);
    safeSetHandler('seekbackward', (details) => seekBy(-(details.seekOffset || 10)));
    safeSetHandler('seekforward', (details) => seekBy(details.seekOffset || 10));
    safeSetHandler('seekto', (details) => {
      const el = getMediaEl();
      if (el && typeof details.seekTime === 'number') {
        el.currentTime = details.seekTime;
        setCurrentTime(details.seekTime);
      }
    });

    return () => {
      safeSetHandler('play', null);
      safeSetHandler('pause', null);
      safeSetHandler('previoustrack', null);
      safeSetHandler('nexttrack', null);
      safeSetHandler('seekbackward', null);
      safeSetHandler('seekforward', null);
      safeSetHandler('seekto', null);
    };
  }, [getMediaEl, hasNext, hasPrev, item.domain, item.format, item.isLocal, item.thumbnail, item.title, onNext, onPrev, seekBy]);

  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      if (duration > 0 && Number.isFinite(currentTime) && typeof navigator.mediaSession.setPositionState === 'function') {
        navigator.mediaSession.setPositionState({
          duration,
          playbackRate,
          position: Math.min(duration, Math.max(0, currentTime)),
        });
      }
    } catch {
      // ignore position state errors
    }
  }, [currentTime, duration, isPlaying, playbackRate]);

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    setCurrentTime(val);
    const el = getMediaEl();
    if (el) {
      el.currentTime = val;
    }
  };

  const handleTimeUpdate = (el: HTMLMediaElement) => {
    setCurrentTime(el.currentTime);
    if (el.buffered.length > 0) {
      setBufferedEnd(el.buffered.end(el.buffered.length - 1));
    }
  };

  const handleShareClick = async () => {
    if (!onShare) return;
    const outcome = await onShare(item);
    if (outcome === 'copied' || outcome === 'shared') {
      setShareFeedback(outcome);
      setTimeout(() => setShareFeedback('idle'), 2400);
    }
  };

  const progressPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPercent = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;
  const pipSupported = isVideo && typeof document !== 'undefined' && document.pictureInPictureEnabled;

  return (
    <div
      ref={containerRef}
      className="bg-slate-900 text-slate-100 rounded-xl border border-slate-800 overflow-hidden flex flex-col justify-between"
    >
      {/* Visual Stage: Video, GIF, or Audio Cover Stage */}
      {isVideo ? (
        <div className="bg-black aspect-video max-h-[460px] w-full flex items-center justify-center relative">
          {mediaError ? (
            <div className="text-center p-6 space-y-3 max-w-md">
              <AlertCircle className="w-8 h-8 text-amber-400 mx-auto" />
              <p className="text-sm text-slate-200">
                ბრაუზერს არ შეუძლია <span className="font-mono font-semibold">{item.format.toUpperCase()}</span> კონტეინერის პირდაპირი დაკვრა. ჩამოტვირთეთ ფაილი ან გადაიყვანეთ MP4/WEBM ფორმატში.
              </p>
              {item.downloadUrl && (
                <a
                  href={item.downloadUrl}
                  download={item.filename}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>ფაილის ჩამოტვირთვა</span>
                </a>
              )}
            </div>
          ) : (
            <video
              key={item.id}
              ref={videoRef}
              src={item.streamUrl}
              controls
              playsInline
              onLoadedMetadata={(e) => {
                const dur = e.currentTarget.duration;
                if (Number.isFinite(dur) && dur > 0) setDuration(dur);
              }}
              onTimeUpdate={(e) => handleTimeUpdate(e.currentTarget)}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onEnded={() => {
                setIsPlaying(false);
                onTrackEnded();
              }}
              onError={() => setMediaError(true)}
              className="w-full h-full max-h-[460px] object-contain"
            />
          )}
        </div>
      ) : isGif ? (
        <div className="bg-black max-h-[420px] w-full flex items-center justify-center p-4">
          <img
            src={item.streamUrl}
            alt={item.title}
            className="max-h-[380px] rounded-lg object-contain"
          />
        </div>
      ) : (
        <audio
          key={item.id}
          ref={audioRef}
          src={item.streamUrl}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const dur = e.currentTarget.duration;
            if (Number.isFinite(dur) && dur > 0) setDuration(dur);
          }}
          onTimeUpdate={(e) => handleTimeUpdate(e.currentTarget)}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => {
            setIsPlaying(false);
            onTrackEnded();
          }}
          onError={() => setMediaError(true)}
        />
      )}

      {/* Track Metadata & Standard Transport Deck */}
      <div className="p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-16 h-16 rounded-lg bg-slate-800 border border-slate-700 overflow-hidden shrink-0 flex items-center justify-center">
              {item.thumbnail && !thumbError ? (
                <img
                  src={`/api/thumbnail?url=${encodeURIComponent(item.thumbnail)}`}
                  alt={item.title}
                  referrerPolicy="no-referrer"
                  onError={() => setThumbError(true)}
                  className="w-full h-full object-cover"
                />
              ) : item.category === 'audio' ? (
                <Music className="w-7 h-7 text-blue-400" />
              ) : (
                <Film className="w-7 h-7 text-blue-400" />
              )}
            </div>

            <div className="min-w-0 space-y-1">
              <h3 className="text-base sm:text-lg font-semibold text-white truncate" title={item.title}>
                {item.title}
              </h3>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
                <span className="text-slate-200 font-semibold">{item.format.toUpperCase()}</span>
                <span aria-hidden="true">·</span>
                <span>{item.qualityLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{formatBytes(item.size)}</span>
                {item.relativePath && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-slate-400 truncate max-w-[240px]">
                      <FolderOpen className="w-3 h-3 shrink-0" />
                      <span className="truncate">{item.relativePath}</span>
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!item.isLocal && onShare && (
              <button
                type="button"
                onClick={() => void handleShareClick()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {shareFeedback !== 'idle' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Share2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {shareFeedback === 'copied'
                    ? 'ბმული დაკოპირდა'
                    : shareFeedback === 'shared'
                      ? 'გაზიარდა'
                      : 'გაზიარება'}
                </span>
              </button>
            )}

            {item.downloadUrl && (
              <a
                href={item.downloadUrl}
                download={item.filename}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-600 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>შენახვა</span>
              </a>
            )}
          </div>
        </div>

        {/* Full Standard Controls (Audio + Video) */}
        {!isGif && (
          <>
            {mediaError && item.category === 'audio' ? (
              <div className="text-xs text-amber-300 bg-slate-800/80 border border-slate-700 rounded-lg p-3 flex items-center justify-between gap-3">
                <span>ამ აუდიო ფორმატის ბრაუზერში მოსმენა შეზღუდულია — შეგიძლიათ ჩამოტვირთოთ ფაილი.</span>
                {item.downloadUrl && (
                  <a
                    href={item.downloadUrl}
                    download={item.filename}
                    className="text-white underline whitespace-nowrap shrink-0"
                  >
                    ჩამოტვირთვა
                  </a>
                )}
              </div>
            ) : (
              <div className="space-y-4 pt-3 border-t border-slate-800">
                {/* Timeline Scrub Bar with Buffered Indicator */}
                <div className="flex items-center gap-3">
                  <span className="text-xs font-mono tabular-nums text-slate-300 w-12">
                    {formatDuration(currentTime)}
                  </span>
                  <div className="relative flex-1 flex items-center h-5">
                    <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden pointer-events-none relative">
                      <div
                        className="absolute inset-y-0 left-0 bg-slate-600/70 transition-all duration-150"
                        style={{ width: `${bufferedPercent}%` }}
                      />
                      <div
                        className="absolute inset-y-0 left-0 bg-blue-500 transition-all duration-75"
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={duration || 100}
                      step={0.1}
                      value={currentTime}
                      onChange={handleSeek}
                      aria-label="დროის პოზიცია"
                      className="absolute inset-0 w-full opacity-0 cursor-pointer"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowRemaining((v) => !v)}
                    title="დაჭერით გადართეთ დარჩენილ დროზე"
                    className="text-xs font-mono tabular-nums text-slate-400 hover:text-slate-200 w-14 text-right cursor-pointer"
                  >
                    {showRemaining && duration > 0
                      ? `-${formatDuration(Math.max(0, duration - currentTime))}`
                      : formatDuration(duration)}
                  </button>
                </div>

                {/* Standard Transport, Speed, Volume & Video Actions */}
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <button
                      type="button"
                      onClick={onToggleShuffle}
                      title="შემთხვევითი დაკვრა"
                      aria-label="შემთხვევითი დაკვრა"
                      className={`p-2 rounded-lg transition-colors cursor-pointer ${
                        shuffle
                          ? 'text-blue-400 bg-slate-800'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800'
                      }`}
                    >
                      <Shuffle className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={onPrev}
                      disabled={!hasPrev}
                      title="წინა"
                      aria-label="წინა ფაილი"
                      className="p-2 text-slate-300 hover:text-white disabled:opacity-35 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer disabled:cursor-not-allowed"
                    >
                      <SkipBack className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => seekBy(-10)}
                      title="10 წამით უკან"
                      aria-label="10 წამით უკან"
                      className="p-2 text-slate-300 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={togglePlay}
                      aria-label={isPlaying ? 'პაუზა' : 'დაკვრა'}
                      className="w-11 h-11 rounded-full bg-white text-slate-950 hover:bg-slate-200 flex items-center justify-center transition-colors cursor-pointer shrink-0 mx-0.5"
                    >
                      {isPlaying ? (
                        <Pause className="w-5 h-5 fill-current" />
                      ) : (
                        <Play className="w-5 h-5 fill-current ml-0.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => seekBy(10)}
                      title="10 წამით წინ"
                      aria-label="10 წამით წინ"
                      className="p-2 text-slate-300 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <RotateCw className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={onNext}
                      disabled={!hasNext}
                      title="შემდეგი"
                      aria-label="შემდეგი ფაილი"
                      className="p-2 text-slate-300 hover:text-white disabled:opacity-35 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer disabled:cursor-not-allowed"
                    >
                      <SkipForward className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={onCycleRepeat}
                      title={
                        repeatMode === 'one'
                          ? 'განმეორება: ერთი ფაილი'
                          : repeatMode === 'all'
                            ? 'განმეორება: მთელი სია'
                            : 'განმეორება: გამორთული'
                      }
                      aria-label="განმეორების რეჟიმი"
                      className={`p-2 rounded-lg transition-colors cursor-pointer ${
                        repeatMode !== 'off'
                          ? 'text-blue-400 bg-slate-800'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800'
                      }`}
                    >
                      {repeatMode === 'one' ? (
                        <Repeat1 className="w-4 h-4" />
                      ) : (
                        <Repeat className="w-4 h-4" />
                      )}
                    </button>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <select
                      value={playbackRate}
                      onChange={(e) => setPlaybackRate(Number(e.target.value))}
                      aria-label="დაკვრის სიჩქარე"
                      className="px-2 py-1.5 text-xs font-mono bg-slate-800 border border-slate-700 rounded-md text-slate-200 focus:outline-none cursor-pointer"
                    >
                      {SPEED_OPTIONS.map((rate) => (
                        <option key={rate} value={rate}>
                          {rate}×
                        </option>
                      ))}
                    </select>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setIsMuted((m) => !m)}
                        aria-label={isMuted ? 'ხმის ჩართვა' : 'ხმის გათიშვა'}
                        className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
                      >
                        {isMuted || volume === 0 ? (
                          <VolumeX className="w-4 h-4" />
                        ) : (
                          <Volume2 className="w-4 h-4" />
                        )}
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.02}
                        value={isMuted ? 0 : volume}
                        onChange={(e) => {
                          setIsMuted(false);
                          setVolume(Number(e.target.value));
                        }}
                        aria-label="ხმის დონე"
                        className="w-20 accent-blue-500 cursor-pointer"
                      />
                    </div>

                    {pipSupported && (
                      <button
                        type="button"
                        onClick={() => void togglePiP()}
                        title="Picture-in-Picture"
                        aria-label="Picture-in-Picture"
                        className="p-2 text-slate-300 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        <PictureInPicture2 className="w-4 h-4" />
                      </button>
                    )}

                    {isVideo && (
                      <button
                        type="button"
                        onClick={() => void toggleFullscreen()}
                        title={isFullscreen ? 'მთელი ეკრანიდან გამოსვლა' : 'მთელი ეკრანი'}
                        aria-label="მთელი ეკრანი"
                        className="p-2 text-slate-300 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        {isFullscreen ? (
                          <Minimize2 className="w-4 h-4" />
                        ) : (
                          <Maximize2 className="w-4 h-4" />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/70 text-[11px] text-slate-400 font-mono">
                  <span>
                    მალსახმობები: Space/K დაკვრა · ←/→ ±10წმ · M ხმა{isVideo ? ' · F ეკრანი' : ''}
                  </span>
                  <span>
                    {repeatMode === 'one'
                      ? 'რეჟიმი: ერთი ტრეკი'
                      : repeatMode === 'all'
                        ? 'რეჟიმი: პლეილისტის ციკლი'
                        : shuffle
                          ? 'რეჟიმი: შემთხვევითი'
                          : 'რეჟიმი: თანმიმდევრული'}
                  </span>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
