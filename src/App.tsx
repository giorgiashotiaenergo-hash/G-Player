import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  Film,
  KeyRound,
  Link2,
  Loader2,
  Music,
  Play,
  Scissors,
  VolumeX,
} from 'lucide-react';
import { FormatReference } from './components/FormatReference';
import { PlayerPage } from './components/PlayerPage';
import {
  formatBytes,
  formatDuration,
  mergeQueueAndHistory,
  QueueTable,
} from './components/QueueTable';
import type {
  AudioBitrate,
  DiscoveredStream,
  ExtractionJob,
  ExtractionMode,
  LibraryItem,
  LocalHistoryItem,
  MediaAnalysisResult,
  OutputFormat,
  VideoQuality,
} from './types/media';

const HISTORY_STORAGE_KEY = 'mediavault_extraction_history_v1';

const VIDEO_FORMATS: Array<{ id: OutputFormat; label: string; desc: string }> = [
  { id: 'mp4', label: 'MP4', desc: 'H.264 · უნივერსალური' },
  { id: 'mkv', label: 'MKV', desc: 'Matroska · მაღალი ხარისხი' },
  { id: 'webm', label: 'WEBM', desc: 'VP9 · ვებ-ოპტიმიზებული' },
  { id: 'mov', label: 'MOV', desc: 'QuickTime · მონტაჟი' },
  { id: 'avi', label: 'AVI', desc: 'MPEG-4 · კლასიკური' },
  { id: 'gif', label: 'GIF', desc: 'ანიმაციური ციკლი' },
];

const AUDIO_FORMATS: Array<{ id: OutputFormat; label: string; desc: string }> = [
  { id: 'mp3', label: 'MP3', desc: 'LAME · უნივერსალური' },
  { id: 'm4a', label: 'M4A', desc: 'AAC · Apple / მობილური' },
  { id: 'wav', label: 'WAV', desc: 'PCM · შეუკუმშავი სტუდია' },
  { id: 'flac', label: 'FLAC', desc: 'Lossless · უდანაკარგო' },
  { id: 'ogg', label: 'OGG', desc: 'Vorbis · ღია ფორმატი' },
  { id: 'opus', label: 'OPUS', desc: 'მაღალი ეფექტურობა' },
  { id: 'aac', label: 'AAC', desc: 'ADTS სუფთა ნაკადი' },
];

const VIDEO_QUALITIES: Array<{ id: VideoQuality; label: string }> = [
  { id: 'best', label: 'ორიგინალი (მაქს.)' },
  { id: '1080', label: '1080p Full HD' },
  { id: '720', label: '720p HD' },
  { id: '480', label: '480p SD' },
  { id: '360', label: '360p' },
];

const AUDIO_BITRATES: Array<{ id: AudioBitrate; label: string }> = [
  { id: '320k', label: '320 kbps (სტუდიური)' },
  { id: '192k', label: '192 kbps (სტანდარტული)' },
  { id: '128k', label: '128 kbps (კომპაქტური)' },
];

function loadHistory(): LocalHistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveHistory(items: LocalHistoryItem[]) {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items.slice(0, 50)));
  } catch {
    // ignore quota errors
  }
}

export default function App() {
  const urlInputRef = useRef<HTMLInputElement>(null);
  const activeStreamsRef = useRef<Map<string, EventSource>>(new Map());

  const [activePage, setActivePage] = useState<'extractor' | 'player'>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('media') || window.location.hash === '#player') {
      return 'player';
    }
    return 'extractor';
  });

  const [urlInput, setUrlInput] = useState('');
  const [cookiesText, setCookiesText] = useState('');
  const [showCookies, setShowCookies] = useState(false);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<MediaAnalysisResult | null>(null);
  const [thumbFailed, setThumbFailed] = useState(false);

  // Extraction configuration state
  const [mode, setMode] = useState<ExtractionMode>('video_audio');
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('mp4');
  const [videoQuality, setVideoQuality] = useState<VideoQuality>('best');
  const [audioBitrate, setAudioBitrate] = useState<AudioBitrate>('320k');
  const [trimEnabled, setTrimEnabled] = useState(false);
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');

  // Jobs & History
  const [isStartingJob, setIsStartingJob] = useState(false);
  const [jobError, setJobError] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [liveJobs, setLiveJobs] = useState<ExtractionJob[]>([]);
  const [history, setHistory] = useState<LocalHistoryItem[]>(() => loadHistory());

  // Persistent Library Directory & Built-in Player
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [libraryBaseDir, setLibraryBaseDir] = useState('mediavault-library');
  const [libraryStats, setLibraryStats] = useState({
    totalCount: 0,
    audioCount: 0,
    videoCount: 0,
    totalSize: 0,
    formats: [] as string[],
  });
  const [activeLibraryId, setActiveLibraryId] = useState<string | null>(null);
  const [autoPlaySignal, setAutoPlaySignal] = useState(0);

  // Queue filtering
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'completed' | 'failed'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const fetchLibrary = useCallback(async () => {
    try {
      const res = await fetch('/api/library');
      if (!res.ok) return;
      const data = (await res.json()) as {
        baseDirName?: string;
        items?: LibraryItem[];
        stats?: {
          totalCount: number;
          audioCount: number;
          videoCount: number;
          totalSize: number;
          formats: string[];
        };
      };
      setLibraryItems(data.items ?? []);
      if (data.baseDirName) setLibraryBaseDir(data.baseDirName);
      if (data.stats) setLibraryStats(data.stats);
    } catch {
      // ignore network errors
    }
  }, []);

  const persistCompletedJob = useCallback((job: ExtractionJob) => {
    if (job.status !== 'completed' && job.status !== 'failed') return;
    let domain = '';
    try {
      domain = new URL(job.sourceUrl).hostname;
    } catch {
      domain = 'ბმული';
    }
    const item: LocalHistoryItem = {
      id: job.id,
      sourceUrl: job.sourceUrl,
      title: job.title,
      domain,
      mode: job.mode,
      outputFormat: job.outputFormat,
      videoQuality: job.videoQuality,
      audioBitrate: job.audioBitrate,
      outputFilename: job.outputFilename,
      outputSize: job.outputSize,
      duration: job.duration,
      status: job.status,
      createdAt: job.createdAt,
    };
    setHistory((prev) => {
      const next = [item, ...prev.filter((x) => x.id !== item.id)].slice(0, 50);
      saveHistory(next);
      return next;
    });
  }, []);

  const attachJobStream = useCallback(
    (jobId: string) => {
      if (activeStreamsRef.current.has(jobId)) return;
      const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
      activeStreamsRef.current.set(jobId, es);

      es.onmessage = (event) => {
        try {
          const updated = JSON.parse(event.data) as ExtractionJob;
          setLiveJobs((prev) => {
            const exists = prev.some((j) => j.id === updated.id);
            return exists
              ? prev.map((j) => (j.id === updated.id ? updated : j))
              : [updated, ...prev];
          });
          if (updated.status === 'completed' || updated.status === 'failed') {
            persistCompletedJob(updated);
            if (updated.status === 'completed') {
              void fetchLibrary();
              if (updated.libraryItemId) {
                setActiveLibraryId(updated.libraryItemId);
              }
            }
            es.close();
            activeStreamsRef.current.delete(jobId);
          }
        } catch {
          // ignore parse errors
        }
      };

      es.onerror = () => {
        es.close();
        activeStreamsRef.current.delete(jobId);
      };
    },
    [fetchLibrary, persistCompletedJob]
  );

  // Sync existing server jobs and persistent library on mount (+ handle ?media= share links & hash navigation)
  useEffect(() => {
    void fetchLibrary();

    const sharedMediaId = new URLSearchParams(window.location.search).get('media');
    if (sharedMediaId) {
      setActiveLibraryId(sharedMediaId);
      setActivePage('player');
    }

    const onHashChange = () => {
      if (window.location.hash === '#player') {
        setActivePage('player');
      } else if (
        window.location.hash === '#extract' ||
        window.location.hash === '#queue' ||
        window.location.hash === '#formats'
      ) {
        setActivePage('extractor');
      }
    };
    window.addEventListener('hashchange', onHashChange);

    fetch('/api/jobs')
      .then((res) => (res.ok ? res.json() : { jobs: [] }))
      .then((data: { jobs?: ExtractionJob[] }) => {
        const jobs = data.jobs ?? [];
        setLiveJobs(jobs);
        for (const job of jobs) {
          if (job.status === 'queued' || job.status === 'downloading' || job.status === 'converting') {
            attachJobStream(job.id);
          } else {
            persistCompletedJob(job);
          }
        }
      })
      .catch(() => {});

    const streamsMap = activeStreamsRef.current;
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      for (const es of streamsMap.values()) {
        es.close();
      }
      streamsMap.clear();
    };
  }, [attachJobStream, fetchLibrary, persistCompletedJob]);

  const handleModeChange = (nextMode: ExtractionMode) => {
    setMode(nextMode);
    if (nextMode === 'audio_only') {
      if (!AUDIO_FORMATS.some((f) => f.id === outputFormat)) {
        setOutputFormat('mp3');
      }
    } else {
      if (!VIDEO_FORMATS.some((f) => f.id === outputFormat)) {
        setOutputFormat('mp4');
      }
      if (nextMode === 'video_audio' && outputFormat === 'gif') {
        setOutputFormat('mp4');
      }
    }
  };

  const runAnalyze = async (targetUrl: string) => {
    const trimmed = targetUrl.trim();
    if (!trimmed) {
      setAnalyzeError('გთხოვთ ჩასვათ ვიდეოს, აუდიოს ან ვებგვერდის ბმული.');
      return;
    }

    setIsAnalyzing(true);
    setAnalyzeError(null);
    setJobError(null);
    setThumbFailed(false);

    try {
      const response = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: trimmed,
          cookies: cookiesText.trim() || undefined,
        }),
      });
      const payload = (await response.json()) as MediaAnalysisResult & { error?: string };
      if (!response.ok) {
        if (payload.error?.includes('BOT_VERIFICATION_REQUIRED')) {
          setShowCookies(true);
          throw new Error(payload.error.replace('BOT_VERIFICATION_REQUIRED:', '').trim());
        }
        throw new Error(payload.error || 'ბმულის ანალიზი ვერ მოხერხდა.');
      }

      setAnalysis(payload);
      setActiveJobId(null);

      // Default mode & format intelligently based on detected streams
      if (!payload.hasVideo && payload.hasAudio) {
        setMode('audio_only');
        setOutputFormat('mp3');
      } else {
        setMode('video_audio');
        setOutputFormat('mp4');
      }
    } catch (err: unknown) {
      setAnalysis(null);
      setAnalyzeError(err instanceof Error ? err.message : 'ანალიზის შეცდომა.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleAnalyzeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runAnalyze(urlInput);
  };

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrlInput(text.trim());
        urlInputRef.current?.focus();
      }
    } catch {
      urlInputRef.current?.focus();
    }
  };

  const handleSelectDiscoveredStream = (stream: DiscoveredStream) => {
    setUrlInput(stream.url);
    void runAnalyze(stream.url);
  };

  const handleStartExtraction = async () => {
    if (!analysis) return;
    setIsStartingJob(true);
    setJobError(null);

    try {
      const response = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceUrl: analysis.resolvedUrl || analysis.sourceUrl,
          title: analysis.title,
          extractor: analysis.extractor,
          mode,
          outputFormat,
          videoQuality,
          audioBitrate,
          startTime: trimEnabled ? startTime : undefined,
          endTime: trimEnabled ? endTime : undefined,
          duration: analysis.duration,
          thumbnail: analysis.thumbnail,
          cookies: cookiesText.trim() || undefined,
        }),
      });

      const payload = (await response.json()) as ExtractionJob & { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || 'ამოღების დაწყება ვერ მოხერხდა.');
      }

      setActiveJobId(payload.id);
      setLiveJobs((prev) => [payload, ...prev.filter((j) => j.id !== payload.id)]);
      attachJobStream(payload.id);
    } catch (err: unknown) {
      setJobError(err instanceof Error ? err.message : 'შეცდომა დავალების შექმნისას.');
    } finally {
      setIsStartingJob(false);
    }
  };

  const handleDeleteRow = async (id: string) => {
    const es = activeStreamsRef.current.get(id);
    if (es) {
      es.close();
      activeStreamsRef.current.delete(id);
    }
    setLiveJobs((prev) => prev.filter((j) => j.id !== id));
    setHistory((prev) => {
      const next = prev.filter((x) => x.id !== id);
      saveHistory(next);
      return next;
    });
    if (activeJobId === id) {
      setActiveJobId(null);
    }
    await fetch(`/api/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
  };

  const handleDeleteLibraryItem = async (id: string) => {
    await fetch(`/api/library/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    if (activeLibraryId === id) {
      setActiveLibraryId(null);
    }
    void fetchLibrary();
  };

  const handleShareLibraryItem = async (
    item: LibraryItem
  ): Promise<'shared' | 'copied' | 'failed'> => {
    const shareUrl = `${window.location.origin}/?media=${encodeURIComponent(item.id)}`;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: item.title,
          text: `${item.title} (${item.format.toUpperCase()})`,
          url: shareUrl,
        });
        return 'shared';
      } catch (err: unknown) {
        // If user cancelled native share sheet, don't overwrite clipboard silently
        if (err instanceof Error && err.name === 'AbortError') {
          return 'failed';
        }
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      return 'copied';
    } catch {
      return 'failed';
    }
  };

  const handleClearHistory = () => {
    setHistory([]);
    saveHistory([]);
    setLiveJobs((prev) => prev.filter((j) => j.status === 'queued' || j.status === 'downloading' || j.status === 'converting'));
  };

  const navigateTo = useCallback((page: 'extractor' | 'player', sectionId?: string) => {
    setActivePage(page);
    if (page === 'player') {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#player`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      const hash = sectionId ? `#${sectionId}` : '#extract';
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
      if (sectionId) {
        setTimeout(() => {
          document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
        }, 40);
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  }, []);

  const handleFocusNewLink = () => {
    setAnalyzeError(null);
    setJobError(null);
    setActivePage('extractor');
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#extract`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setTimeout(() => {
      urlInputRef.current?.focus();
      urlInputRef.current?.select();
    }, 120);
  };

  const handleCookiesFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCookiesText(text.slice(0, 250000));
  };

  const activeJob = useMemo(
    () => (activeJobId ? liveJobs.find((j) => j.id === activeJobId) ?? null : null),
    [activeJobId, liveJobs]
  );

  const queueRows = useMemo(() => mergeQueueAndHistory(liveJobs, history), [liveJobs, history]);

  const availableFormats = mode === 'audio_only' ? AUDIO_FORMATS : VIDEO_FORMATS;
  const isLosslessAudio = outputFormat === 'wav' || outputFormat === 'flac';

  return (
    <div id="top" className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar Contract: Exact 3 Zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3 sm:gap-8">
          <button
            type="button"
            onClick={() => navigateTo('extractor')}
            className="inline-flex items-center gap-2 text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img
              src="/assets/logo-mark.png"
              alt="G player ლოგო"
              className="h-8 w-8 object-contain shrink-0"
            />
            <span>G player</span>
          </button>

          <nav className="flex items-center gap-4 sm:gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => navigateTo('extractor')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activePage === 'extractor'
                  ? 'border-blue-700 text-slate-900 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              ამოღება
            </button>
            <button
              type="button"
              onClick={() => navigateTo('player')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activePage === 'player'
                  ? 'border-blue-700 text-slate-900 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              ფლეიერი{libraryStats.totalCount > 0 ? ` (${libraryStats.totalCount})` : ''}
            </button>
            <button
              type="button"
              onClick={() => navigateTo('extractor', 'queue')}
              className="hidden md:inline-flex py-1 border-b-2 border-transparent text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              რიგი
            </button>
            <button
              type="button"
              onClick={() => navigateTo('extractor', 'formats')}
              className="hidden md:inline-flex py-1 border-b-2 border-transparent text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              ფორმატები
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleFocusNewLink}
              className="px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="sm:hidden">ახალი</span>
              <span className="hidden sm:inline">ახალი ლინკი</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1320px] w-full mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-12">
        {activePage === 'player' ? (
          <PlayerPage
            items={libraryItems}
            baseDirName={libraryBaseDir}
            stats={libraryStats}
            activeItemId={activeLibraryId}
            autoPlaySignal={autoPlaySignal}
            onSelectItem={(id, autoPlay) => {
              setActiveLibraryId(id);
              if (autoPlay) setAutoPlaySignal((n) => n + 1);
            }}
            onDeleteItem={(id) => void handleDeleteLibraryItem(id)}
            onShareItem={handleShareLibraryItem}
            onGoToExtractor={handleFocusNewLink}
          />
        ) : (
          <>
        {/* Focal Anchor: Hero & URL Extraction Input */}
        <section id="extract" className="space-y-6">
          <div className="max-w-3xl space-y-2.5">
            <h1 className="text-[clamp(1.75rem,3vw,2.5rem)] font-bold tracking-tight text-slate-900 leading-tight [text-wrap:balance]">
              ამოიღე აუდიო და ვიდეო მასალა ნებისმიერი ლინკიდან
            </h1>
            <p className="text-base text-slate-600 leading-relaxed">
              ჩასვი ვიდეოს, აუდიოს, HLS ნაკადის ან ვებგვერდის ბმული — სისტემა სრულად ამოიღებს მასალას და შეინახავს სასურველ ფორმატში.
            </p>
          </div>

          <form onSubmit={handleAnalyzeSubmit} className="space-y-3">
            <div className="bg-white border border-slate-200 rounded-xl p-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 focus-within:border-blue-700 focus-within:ring-2 focus-within:ring-blue-700/15 transition-all">
              <div className="flex items-center gap-2.5 flex-1 px-2 min-w-0">
                <Link2 className="w-5 h-5 text-slate-400 shrink-0" />
                <input
                  ref={urlInputRef}
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://example.com/video-or-webpage"
                  aria-label="მედია ბმული"
                  className="w-full py-2.5 text-sm font-mono text-slate-900 placeholder:text-slate-400 bg-transparent focus:outline-none min-w-0"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handlePasteClipboard}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ClipboardPaste className="w-4 h-4" />
                  <span>ჩასმა</span>
                </button>
                <button
                  type="submit"
                  disabled={isAnalyzing}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isAnalyzing && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{isAnalyzing ? 'მიმდინარეობს ანალიზი...' : 'ლინკის ანალიზი'}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 px-1">
              <div className="flex flex-wrap items-center gap-2">
                <span>საცდელი ბმულები:</span>
                <button
                  type="button"
                  onClick={() => {
                    const sample = 'https://www.w3schools.com/html/mov_bbb.mp4';
                    setUrlInput(sample);
                    void runAnalyze(sample);
                  }}
                  className="text-blue-700 hover:underline font-medium cursor-pointer"
                >
                  პირდაპირი MP4 ნაკადი
                </button>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => {
                    const sample = 'https://archive.org/details/BigBuckBunny_124';
                    setUrlInput(sample);
                    void runAnalyze(sample);
                  }}
                  className="text-blue-700 hover:underline font-medium cursor-pointer"
                >
                  Archive.org ვიდეო გვერდი
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowCookies((v) => !v)}
                className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {showCookies ? 'Cookies დამალვა' : 'ავტორიზაციის Cookies'}
                </span>
              </button>
            </div>

            {showCookies && (
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      Netscape cookies.txt (ინახება მხოლოდ მიმდინარე სესიაში)
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      გამოიყენეთ თუ პლატფორმა (მაგ. YouTube ან დახურული გვერდი) ითხოვს ბრაუზერის ავტორიზაციას.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer whitespace-nowrap shrink-0">
                    <span>.txt ფაილის ატვირთვა</span>
                    <input
                      type="file"
                      accept=".txt"
                      onChange={handleCookiesFileUpload}
                      className="sr-only"
                    />
                  </label>
                </div>
                <textarea
                  rows={3}
                  value={cookiesText}
                  onChange={(e) => setCookiesText(e.target.value)}
                  placeholder="# Netscape HTTP Cookie File..."
                  className="w-full p-2.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-700"
                />
              </div>
            )}
          </form>

          {analyzeError && (
            <div
              role="alert"
              className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3 text-sm text-red-800"
            >
              <AlertCircle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">ბმულის ანალიზი ვერ შესრულდა</div>
                <div className="mt-0.5 text-red-700">{analyzeError}</div>
              </div>
            </div>
          )}

          {/* Loading Skeleton while analyzing */}
          {isAnalyzing && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch animate-pulse">
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="aspect-video bg-slate-200 rounded-lg" />
                <div className="h-5 bg-slate-200 rounded w-3/4" />
                <div className="h-4 bg-slate-100 rounded w-1/2" />
              </div>
              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
                <div className="h-10 bg-slate-100 rounded-lg" />
                <div className="grid grid-cols-3 gap-3">
                  <div className="h-16 bg-slate-100 rounded-lg" />
                  <div className="h-16 bg-slate-100 rounded-lg" />
                  <div className="h-16 bg-slate-100 rounded-lg" />
                </div>
                <div className="h-12 bg-slate-200 rounded-lg" />
              </div>
            </div>
          )}

          {/* Active Media Inspector & Format Configurator */}
          {!isAnalyzing && analysis && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              {/* Left Column: Media Preview & Discovered Streams */}
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
                <div className="aspect-video bg-slate-900 relative overflow-hidden">
                  {analysis.extractor === 'ffprobe' && analysis.hasVideo ? (
                    <video
                      src={analysis.resolvedUrl}
                      controls
                      preload="metadata"
                      className="w-full h-full object-contain bg-black"
                    />
                  ) : analysis.thumbnail && !thumbFailed ? (
                    <img
                      src={`/api/thumbnail?url=${encodeURIComponent(analysis.thumbnail)}`}
                      alt={analysis.title}
                      referrerPolicy="no-referrer"
                      onError={() => setThumbFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-3 bg-gradient-to-br from-slate-800 to-slate-950 text-slate-300 px-6 text-center">
                      {analysis.hasVideo ? (
                        <Film className="w-10 h-10 text-slate-400" />
                      ) : (
                        <Music className="w-10 h-10 text-slate-400" />
                      )}
                      <span className="text-xs font-mono text-slate-400 truncate max-w-full">
                        {analysis.domain}
                      </span>
                    </div>
                  )}
                </div>

                <div className="p-5 space-y-3 flex-1 flex flex-col justify-between">
                  <div className="space-y-2">
                    <h2 className="text-lg font-semibold text-slate-900 leading-snug">
                      {analysis.title}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                      <span>{analysis.domain}</span>
                      {analysis.uploader && analysis.uploader !== analysis.domain && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-sans">{analysis.uploader}</span>
                        </>
                      )}
                      {analysis.duration && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{formatDuration(analysis.duration)}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>
                        {analysis.hasVideo && analysis.hasAudio
                          ? 'ვიდეო + აუდიო'
                          : analysis.hasVideo
                            ? 'მხოლოდ ვიდეო'
                            : 'აუდიო ნაკადი'}
                      </span>
                    </div>

                    {(analysis.extractor === 'ffprobe' || analysis.extractor === 'browser-interceptor') &&
                      !analysis.hasVideo &&
                      analysis.hasAudio && (
                        <audio
                          src={analysis.resolvedUrl}
                          controls
                          preload="metadata"
                          className="w-full pt-2"
                        />
                      )}
                  </div>

                  {analysis.discoveredStreams && analysis.discoveredStreams.length > 0 && (
                    <div className="pt-3 border-t border-slate-100 space-y-2">
                      <div className="text-xs font-semibold text-slate-700">
                        {analysis.isPlaylist
                          ? `ფლეილისტში ნაპოვნი მასალა (${analysis.discoveredStreams.length})`
                          : `გვერდზე აღმოჩენილი მედია ნაკადები (${analysis.discoveredStreams.length})`}
                      </div>
                      <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                        {analysis.discoveredStreams.map((stream) => (
                          <button
                            key={stream.id}
                            type="button"
                            onClick={() => handleSelectDiscoveredStream(stream)}
                            className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 hover:bg-slate-50 transition-colors cursor-pointer ${
                              analysis.resolvedUrl === stream.url ? 'bg-blue-50/70' : ''
                            }`}
                          >
                            <span className="truncate font-medium text-slate-800">
                              {stream.title}
                            </span>
                            <span className="font-mono text-slate-500 whitespace-nowrap shrink-0">
                              {(stream.ext || stream.kind).toUpperCase()}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {analysis.formats.length > 0 && (
                    <div className="pt-3 border-t border-slate-100 text-xs text-slate-500 flex items-center justify-between font-mono tabular-nums">
                      <span>წყაროს ნაკადები: {analysis.formats.length}</span>
                      <span>
                        {analysis.formats.find((f) => f.resolution)?.resolution ||
                          analysis.formats[0]?.ext.toUpperCase()}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Right Column: Export & Transcode Workbench */}
              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-6">
                <div className="space-y-6">
                  {/* 1. Extraction Mode Segmented Control */}
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      1. ამოღების რეჟიმი
                    </label>
                    <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => handleModeChange('video_audio')}
                        disabled={!analysis.hasVideo}
                        className={`inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          mode === 'video_audio'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Film className="w-3.5 h-3.5 shrink-0" />
                        <span>ვიდეო + აუდიო</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleModeChange('audio_only')}
                        className={`inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          mode === 'audio_only'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Music className="w-3.5 h-3.5 shrink-0" />
                        <span>მხოლოდ აუდიო</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleModeChange('video_only')}
                        disabled={!analysis.hasVideo}
                        className={`inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          mode === 'video_only'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <VolumeX className="w-3.5 h-3.5 shrink-0" />
                        <span>უხმო ვიდეო</span>
                      </button>
                    </div>
                  </div>

                  {/* 2. Target Format Selection */}
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      2. შენახვის ფორმატი
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                      {availableFormats.map((fmt) => {
                        const isSelected = outputFormat === fmt.id;
                        const isGifDisabled = fmt.id === 'gif' && mode === 'video_audio';
                        return (
                          <button
                            key={fmt.id}
                            type="button"
                            onClick={() => {
                              if (fmt.id === 'gif') setMode('video_only');
                              setOutputFormat(fmt.id);
                            }}
                            className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                              isSelected
                                ? 'border-blue-700 bg-blue-50/50 ring-1 ring-blue-700'
                                : 'border-slate-200 bg-white hover:border-slate-300'
                            } ${isGifDisabled ? 'opacity-85' : ''}`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-mono text-sm font-bold text-slate-900">
                                {fmt.label}
                              </span>
                              {isSelected && (
                                <span className="text-[11px] font-medium text-blue-700">
                                  არჩეული
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5 truncate">
                              {fmt.desc}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 3. Quality & Optional Trim Range */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        {mode === 'audio_only' ? '3. აუდიო ბიტრეიტი' : '3. ვიდეო გაფართოება'}
                      </label>
                      {mode === 'audio_only' ? (
                        isLosslessAudio ? (
                          <div className="px-3 py-2 text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded-lg">
                            Lossless (დანაკარგის გარეშე)
                          </div>
                        ) : (
                          <select
                            value={audioBitrate}
                            onChange={(e) => setAudioBitrate(e.target.value as AudioBitrate)}
                            className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                          >
                            {AUDIO_BITRATES.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.label}
                              </option>
                            ))}
                          </select>
                        )
                      ) : (
                        <select
                          value={videoQuality}
                          onChange={(e) => setVideoQuality(e.target.value as VideoQuality)}
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                        >
                          {VIDEO_QUALITIES.map((q) => (
                            <option key={q.id} value={q.id}>
                              {q.label}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-700">
                          4. ხანგრძლივობა
                        </span>
                        <button
                          type="button"
                          onClick={() => setTrimEnabled((v) => !v)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                        >
                          <Scissors className="w-3 h-3" />
                          <span>{trimEnabled ? 'სრული ფაილი' : 'მონაკვეთის მოჭრა'}</span>
                        </button>
                      </div>

                      {!trimEnabled ? (
                        <div className="px-3 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg">
                          სრული მასალის ამოღება (00:00 — ბოლომდე)
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={startTime}
                            onChange={(e) => setStartTime(e.target.value)}
                            placeholder="00:00"
                            aria-label="დაწყების დრო"
                            className="px-2.5 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                          />
                          <input
                            type="text"
                            value={endTime}
                            onChange={(e) => setEndTime(e.target.value)}
                            placeholder="01:30"
                            aria-label="დასრულების დრო"
                            className="px-2.5 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Action Button & Inline Job Progress */}
                <div className="space-y-3 pt-4 border-t border-slate-200">
                  {jobError && (
                    <div
                      role="alert"
                      className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 flex items-center gap-2"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{jobError}</span>
                    </div>
                  )}

                  {activeJob && (
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2 font-medium text-slate-800">
                          {activeJob.status === 'completed' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                          ) : activeJob.status === 'failed' ? (
                            <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
                          ) : (
                            <Loader2 className="w-4 h-4 text-blue-700 animate-spin shrink-0" />
                          )}
                          <span>{activeJob.stageLabel}</span>
                        </div>
                        <div className="font-mono tabular-nums text-slate-600">
                          {activeJob.speed ? `${activeJob.speed} · ` : ''}
                          {activeJob.progress}%
                        </div>
                      </div>

                      <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all duration-150 ${
                            activeJob.status === 'completed'
                              ? 'bg-emerald-600'
                              : activeJob.status === 'failed'
                                ? 'bg-red-600'
                                : 'bg-blue-700'
                          }`}
                          style={{ width: `${activeJob.progress}%` }}
                        />
                      </div>

                      {activeJob.status === 'failed' && activeJob.error && (
                        <p className="text-xs text-red-700">{activeJob.error}</p>
                      )}

                      {activeJob.status === 'completed' && (
                        <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
                          <span className="text-xs font-mono text-slate-600 tabular-nums truncate">
                            {activeJob.outputFilename} · {formatBytes(activeJob.outputSize)}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            {activeJob.libraryItemId && (
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveLibraryId(activeJob.libraryItemId!);
                                  setAutoPlaySignal((n) => n + 1);
                                  navigateTo('player');
                                }}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <Play className="w-3.5 h-3.5 fill-current" />
                                <span>G player-ში მოსმენა</span>
                              </button>
                            )}
                            <a
                              href={`/api/jobs/${encodeURIComponent(activeJob.id)}/download`}
                              download={activeJob.outputFilename}
                              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>ფაილის შენახვა</span>
                            </a>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <span className="text-xs text-slate-500 font-mono">
                      ფორმატი: {outputFormat.toUpperCase()} ·{' '}
                      {mode === 'audio_only'
                        ? isLosslessAudio
                          ? 'Lossless'
                          : audioBitrate
                        : videoQuality === 'best'
                          ? 'ორიგინალი'
                          : `${videoQuality}p`}
                    </span>

                    <button
                      type="button"
                      onClick={handleStartExtraction}
                      disabled={isStartingJob}
                      className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isStartingJob ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Download className="w-4 h-4" />
                      )}
                      <span>ამოღება და კონვერტაცია</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Queue & History Data Grid */}
        <QueueTable
          rows={queueRows}
          filterStatus={filterStatus}
          onFilterChange={setFilterStatus}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onDeleteRow={(id) => void handleDeleteRow(id)}
          onReanalyze={(url) => {
            setUrlInput(url);
            void runAnalyze(url);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onClearHistory={handleClearHistory}
          onFocusInput={handleFocusNewLink}
        />

        {/* Supported Formats & Architecture Reference */}
        <FormatReference />
          </>
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <span>G player — აუდიო და ვიდეო მასალის ამოღებისა და დაკვრის სტუდია</span>
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => navigateTo('extractor')}
              className="hover:text-slate-900 transition-colors cursor-pointer"
            >
              ამოღება
            </button>
            <button
              type="button"
              onClick={() => navigateTo('player')}
              className="hover:text-slate-900 transition-colors cursor-pointer"
            >
              ფლეიერი
            </button>
            <button
              type="button"
              onClick={() => navigateTo('extractor', 'formats')}
              className="hover:text-slate-900 transition-colors cursor-pointer"
            >
              ფორმატები
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
