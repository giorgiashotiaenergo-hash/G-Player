import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import type { ExtractionJob, ExtractionMode, JobStatus, LocalHistoryItem } from '../types/media';

export interface UnifiedQueueRow {
  id: string;
  sourceUrl: string;
  title: string;
  domain: string;
  mode: ExtractionMode;
  outputFormat: string;
  qualityLabel: string;
  status: JobStatus;
  progress: number;
  stageLabel: string;
  outputFilename?: string;
  outputSize?: number;
  duration?: number;
  error?: string;
  createdAt: number;
  isLiveOnServer: boolean;
}

interface QueueTableProps {
  rows: UnifiedQueueRow[];
  filterStatus: 'all' | 'active' | 'completed' | 'failed';
  onFilterChange: (filter: 'all' | 'active' | 'completed' | 'failed') => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onDeleteRow: (id: string) => void;
  onReanalyze: (url: string) => void;
  onClearHistory: () => void;
  onFocusInput: () => void;
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '—';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function modeLabel(mode: ExtractionMode): string {
  switch (mode) {
    case 'video_audio':
      return 'ვიდეო + აუდიო';
    case 'audio_only':
      return 'მხოლოდ აუდიო';
    case 'video_only':
      return 'უხმო ვიდეო';
  }
}

export function mergeQueueAndHistory(
  liveJobs: ExtractionJob[],
  history: LocalHistoryItem[]
): UnifiedQueueRow[] {
  const liveMap = new Map<string, ExtractionJob>();
  for (const job of liveJobs) {
    liveMap.set(job.id, job);
  }

  const rows: UnifiedQueueRow[] = [];
  const seenIds = new Set<string>();

  for (const job of liveJobs) {
    seenIds.add(job.id);
    let domain = '';
    try {
      domain = new URL(job.sourceUrl).hostname;
    } catch {
      domain = 'ბმული';
    }
    const isAudio = job.mode === 'audio_only' || ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus', 'aac'].includes(job.outputFormat);
    const qualityLabel = isAudio
      ? job.outputFormat === 'wav' || job.outputFormat === 'flac'
        ? 'Lossless'
        : job.audioBitrate
      : job.videoQuality === 'best'
        ? 'ორიგინალი'
        : `${job.videoQuality}p`;

    rows.push({
      id: job.id,
      sourceUrl: job.sourceUrl,
      title: job.title,
      domain,
      mode: job.mode,
      outputFormat: job.outputFormat.toUpperCase(),
      qualityLabel,
      status: job.status,
      progress: job.progress,
      stageLabel: job.stageLabel,
      outputFilename: job.outputFilename,
      outputSize: job.outputSize,
      duration: job.duration,
      error: job.error,
      createdAt: job.createdAt,
      isLiveOnServer: true,
    });
  }

  for (const item of history) {
    if (seenIds.has(item.id)) continue;
    const isAudio = item.mode === 'audio_only' || ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus', 'aac'].includes(item.outputFormat);
    const qualityLabel = isAudio
      ? item.outputFormat === 'wav' || item.outputFormat === 'flac'
        ? 'Lossless'
        : item.audioBitrate
      : item.videoQuality === 'best'
        ? 'ორიგინალი'
        : `${item.videoQuality}p`;

    rows.push({
      id: item.id,
      sourceUrl: item.sourceUrl,
      title: item.title,
      domain: item.domain,
      mode: item.mode,
      outputFormat: item.outputFormat.toUpperCase(),
      qualityLabel,
      status: item.status,
      progress: item.status === 'completed' ? 100 : 0,
      stageLabel: item.status === 'completed' ? 'შენახული ისტორია' : 'დაუსრულებელი',
      outputFilename: item.outputFilename,
      outputSize: item.outputSize,
      duration: item.duration,
      createdAt: item.createdAt,
      isLiveOnServer: false,
    });
  }

  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export const QueueTable: React.FC<QueueTableProps> = ({
  rows,
  filterStatus,
  onFilterChange,
  searchQuery,
  onSearchChange,
  onDeleteRow,
  onReanalyze,
  onClearHistory,
  onFocusInput,
}) => {
  const filtered = rows.filter((row) => {
    if (filterStatus === 'active' && row.status !== 'queued' && row.status !== 'downloading' && row.status !== 'converting') {
      return false;
    }
    if (filterStatus === 'completed' && row.status !== 'completed') {
      return false;
    }
    if (filterStatus === 'failed' && row.status !== 'failed') {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      return (
        row.title.toLowerCase().includes(q) ||
        row.domain.toLowerCase().includes(q) ||
        row.outputFormat.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <section id="queue" className="pt-12 border-t border-slate-200">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">ამოღების რიგი და ისტორია</h2>
          <p className="text-sm text-slate-600 mt-1">
            მიმდინარე კონვერტაციები და უკვე დამუშავებული ფაილების ჩამონათვალი.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="ძებნა სათაურით ან ფორმატით..."
              className="pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 w-60"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { key: 'all', label: 'ყველა' },
                { key: 'active', label: 'აქტიური' },
                { key: 'completed', label: 'მზა' },
                { key: 'failed', label: 'შეცდომა' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => onFilterChange(tab.key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filterStatus === tab.key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {rows.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-red-700 bg-white border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              ისტორიის გასუფთავება
            </button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <p className="text-base font-medium text-slate-900">
            {rows.length === 0
              ? 'დამუშავებული ფაილები ჯერ არ არის'
              : 'ფილტრის მიხედვით ჩანაწერი ვერ მოიძებნა'}
          </p>
          <p className="text-sm text-slate-600 mt-1 max-w-md mx-auto">
            {rows.length === 0
              ? 'ჩასვით ნებისმიერი ვიდეო, აუდიო ან ვებგვერდის ბმული ზემოთ, აირჩიეთ სასურველი ფორმატი და დაიწყეთ ამოღება.'
              : 'შეცვალეთ ძებნის სიტყვა ან სტატუსის ფილტრი.'}
          </p>
          {rows.length === 0 && (
            <button
              type="button"
              onClick={onFocusInput}
              className="mt-4 px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              პირველი ლინკის დამატება
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">მედია და წყარო</th>
                  <th className="py-3 px-3 whitespace-nowrap">რეჟიმი</th>
                  <th className="py-3 px-3 whitespace-nowrap">ფორმატი</th>
                  <th className="py-3 px-3 whitespace-nowrap">ხარისხი</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">ხანგრძლ. / ზომა</th>
                  <th className="py-3 px-3 whitespace-nowrap">სტატუსი</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">მოქმედება</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 max-w-[300px]">
                      <div className="font-medium text-slate-900 truncate" title={row.title}>
                        {row.title}
                      </div>
                      <div className="text-xs text-slate-500 truncate font-mono mt-0.5">
                        {row.domain}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-700 whitespace-nowrap">
                      {modeLabel(row.mode)}
                    </td>
                    <td className="py-3 px-3 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {row.outputFormat}
                    </td>
                    <td className="py-3 px-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {row.qualityLabel}
                    </td>
                    <td className="py-3 px-3 font-mono text-xs text-slate-700 text-right tabular-nums whitespace-nowrap">
                      {formatDuration(row.duration)} · {formatBytes(row.outputSize)}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      {row.status === 'completed' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{row.isLiveOnServer ? 'მზადაა' : 'ისტორია'}</span>
                        </span>
                      ) : row.status === 'failed' ? (
                        <span
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 max-w-[180px]"
                          title={row.error || row.stageLabel}
                        >
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{row.error || 'შეცდომა'}</span>
                        </span>
                      ) : (
                        <div className="flex items-center gap-2 min-w-[140px]">
                          <Loader2 className="w-3.5 h-3.5 text-blue-700 animate-spin shrink-0" />
                          <div className="flex-1">
                            <div className="flex justify-between text-xs text-slate-700 font-mono tabular-nums">
                              <span className="truncate max-w-[95px]">{row.stageLabel}</span>
                              <span>{row.progress}%</span>
                            </div>
                            <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mt-1">
                              <div
                                className="h-full bg-blue-700 transition-all duration-150"
                                style={{ width: `${row.progress}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        {row.status === 'completed' && row.isLiveOnServer ? (
                          <a
                            href={`/api/jobs/${encodeURIComponent(row.id)}/download`}
                            download={row.outputFilename}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>შენახვა</span>
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onReanalyze(row.sourceUrl)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>თავიდან</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteRow(row.id)}
                          aria-label="ჩანაწერის წაშლა"
                          className="p-1.5 text-slate-400 hover:text-red-700 rounded-md transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};
