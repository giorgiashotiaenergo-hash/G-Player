import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Film,
  FolderOpen,
  FolderTree,
  HardDriveUpload,
  Music,
  Play,
  Plus,
  Search,
  Share2,
  Trash2,
} from 'lucide-react';
import type { LibraryItem } from '../types/media';
import { MediaPlayer, type PlayableMedia, type RepeatMode } from './MediaPlayer';
import { formatBytes, formatDuration } from './QueueTable';

interface PlayerPageProps {
  items: LibraryItem[];
  baseDirName: string;
  stats: {
    totalCount: number;
    audioCount: number;
    videoCount: number;
    totalSize: number;
    formats: string[];
  };
  activeItemId: string | null;
  autoPlaySignal: number;
  onSelectItem: (id: string, autoPlay?: boolean) => void;
  onDeleteItem: (id: string) => void;
  onShareItem: (item: LibraryItem) => Promise<'shared' | 'copied' | 'failed'>;
  onGoToExtractor: () => void;
}

export const PlayerPage: React.FC<PlayerPageProps> = ({
  items,
  baseDirName,
  stats,
  activeItemId,
  autoPlaySignal,
  onSelectItem,
  onDeleteItem,
  onShareItem,
  onGoToExtractor,
}) => {
  const localFileInputRef = useRef<HTMLInputElement>(null);

  const [categoryTab, setCategoryTab] = useState<'all' | 'audio' | 'video'>('all');
  const [formatFilter, setFormatFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Playback mode state
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('all');

  // Local device media files added straight into the standard player playlist
  const [localItems, setLocalItems] = useState<PlayableMedia[]>([]);
  const localUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    const urls = localUrlsRef.current;
    return () => {
      for (const u of urls) {
        URL.revokeObjectURL(u);
      }
    };
  }, []);

  const allPlayableItems: PlayableMedia[] = useMemo(() => {
    const libraryPlayables: PlayableMedia[] = items.map((item) => ({
      id: item.id,
      title: item.title,
      category: item.category,
      format: item.format,
      qualityLabel: item.qualityLabel,
      size: item.size,
      duration: item.duration,
      streamUrl: `/api/library/${encodeURIComponent(item.id)}/stream`,
      downloadUrl: `/api/library/${encodeURIComponent(item.id)}/download`,
      filename: item.filename,
      relativePath: item.relativePath,
      sourceUrl: item.sourceUrl,
      thumbnail: item.thumbnail,
      domain: item.domain,
      isLocal: false,
    }));
    return [...localItems, ...libraryPlayables];
  }, [items, localItems]);

  const filteredItems = useMemo(() => {
    return allPlayableItems.filter((item) => {
      if (categoryTab !== 'all' && item.category !== categoryTab) return false;
      if (formatFilter !== 'all' && item.format.toUpperCase() !== formatFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          (item.relativePath && item.relativePath.toLowerCase().includes(q)) ||
          item.format.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [allPlayableItems, categoryTab, formatFilter, searchQuery]);

  const activeItem = useMemo(() => {
    if (activeItemId) {
      const found = allPlayableItems.find((x) => x.id === activeItemId);
      if (found) return found;
    }
    return filteredItems[0] ?? allPlayableItems[0] ?? null;
  }, [activeItemId, allPlayableItems, filteredItems]);

  const activeIdx = activeItem ? filteredItems.findIndex((x) => x.id === activeItem.id) : -1;

  const pickNextTrack = (allowWrap: boolean) => {
    if (filteredItems.length === 0) return;
    if (shuffle && filteredItems.length > 1) {
      const candidates = filteredItems.filter((x) => x.id !== activeItem?.id);
      const next = candidates[Math.floor(Math.random() * candidates.length)];
      if (next) onSelectItem(next.id, true);
      return;
    }
    if (activeIdx >= 0 && activeIdx < filteredItems.length - 1) {
      onSelectItem(filteredItems[activeIdx + 1].id, true);
    } else if (allowWrap && filteredItems.length > 0) {
      onSelectItem(filteredItems[0].id, true);
    }
  };

  const pickPrevTrack = () => {
    if (filteredItems.length === 0) return;
    if (activeIdx > 0) {
      onSelectItem(filteredItems[activeIdx - 1].id, true);
    } else if (repeatMode === 'all' && filteredItems.length > 0) {
      onSelectItem(filteredItems[filteredItems.length - 1].id, true);
    }
  };

  const handleTrackEnded = () => {
    if (repeatMode === 'one') return; // handled by element loop=true
    if (repeatMode === 'all') {
      pickNextTrack(true);
    } else {
      pickNextTrack(false);
    }
  };

  const handleRowShare = async (playable: PlayableMedia) => {
    const libItem = items.find((x) => x.id === playable.id);
    if (!libItem) return;
    const res = await onShareItem(libItem);
    if (res === 'copied' || res === 'shared') {
      setCopiedId(libItem.id);
      setTimeout(() => setCopiedId((curr) => (curr === libItem.id ? null : curr)), 2200);
    }
  };

  const handleShareFromPlayer = async (playable: PlayableMedia) => {
    const libItem = items.find((x) => x.id === playable.id);
    if (!libItem) return 'failed';
    return onShareItem(libItem);
  };

  const handleLocalFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    const added: PlayableMedia[] = files.map((file) => {
      const objectUrl = URL.createObjectURL(file);
      localUrlsRef.current.push(objectUrl);
      const ext = file.name.split('.').pop()?.toLowerCase() || 'mp3';
      const isVideo =
        file.type.startsWith('video/') ||
        ['mp4', 'webm', 'mkv', 'mov', 'avi'].includes(ext);
      return {
        id: `local-${crypto.randomUUID()}`,
        title: file.name.replace(/\.[^.]+$/, ''),
        category: isVideo ? 'video' : 'audio',
        format: ext,
        qualityLabel: 'ლოკალური',
        size: file.size,
        streamUrl: objectUrl,
        domain: 'მოწყობილობა',
        isLocal: true,
      };
    });

    setLocalItems((prev) => [...added, ...prev]);
    if (added[0]) {
      onSelectItem(added[0].id, true);
    }
    e.target.value = '';
  };

  const handleRemoveItem = (playable: PlayableMedia) => {
    if (playable.isLocal) {
      URL.revokeObjectURL(playable.streamUrl);
      setLocalItems((prev) => prev.filter((x) => x.id !== playable.id));
    } else {
      onDeleteItem(playable.id);
    }
  };

  const totalCountDisplay = stats.totalCount + localItems.length;
  const audioCountDisplay = stats.audioCount + localItems.filter((x) => x.category === 'audio').length;
  const videoCountDisplay = stats.videoCount + localItems.filter((x) => x.category === 'video').length;

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-slate-200">
        <div className="space-y-2">
          <h1 className="text-[clamp(1.5rem,2.5vw,2.1rem)] font-bold tracking-tight text-slate-900">
            G player — სტანდარტული აუდიო და ვიდეო ფლეიერი
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 font-mono tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-slate-800 font-semibold">
              <FolderTree className="w-3.5 h-3.5 text-blue-700" />
              <span>{baseDirName}/</span>
            </span>
            <span aria-hidden="true">·</span>
            <span>{audioCountDisplay} აუდიო</span>
            <span aria-hidden="true">·</span>
            <span>{videoCountDisplay} ვიდეო</span>
            <span aria-hidden="true">·</span>
            <span>სულ {formatBytes(stats.totalSize)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <input
            ref={localFileInputRef}
            type="file"
            accept="audio/*,video/*"
            multiple
            onChange={handleLocalFilePick}
            className="sr-only"
          />
          <button
            type="button"
            onClick={() => localFileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <HardDriveUpload className="w-3.5 h-3.5" />
            <span>ლოკალური ფაილები</span>
          </button>

          <button
            type="button"
            onClick={onGoToExtractor}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>ახალი ლინკის ამოღება</span>
          </button>
        </div>
      </div>

      {/* Main 2-Column Player + Directory Workspace */}
      {allPlayableItems.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center mx-auto">
            <Music className="w-6 h-6" />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className="text-lg font-semibold text-slate-900">
              ფლეიერის დირექტორია ჯერ ცარიელია
            </h2>
            <p className="text-sm text-slate-600">
              გადადით ამოღების გვერდზე, ჩასვით ნებისმიერი ლინკი — ფაილი ავტომატურად შეინახება{' '}
              <span className="font-mono text-slate-800">{baseDirName}/</span> საქაღალდეში ტიპების მიხედვით და გამოჩნდება აქ, ან გახსენით ფაილები მოწყობილობიდან.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={onGoToExtractor}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              ლინკიდან ამოღება
            </button>
            <button
              type="button"
              onClick={() => localFileInputRef.current?.click()}
              className="px-4 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              მოწყობილობიდან გახსნა
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Stage: Embedded G player Cinema / Audio Deck */}
          <div className="lg:col-span-7 xl:col-span-8 space-y-4">
            {activeItem && (
              <MediaPlayer
                item={activeItem}
                hasPrev={
                  filteredItems.length > 1 &&
                  (activeIdx > 0 || repeatMode === 'all')
                }
                hasNext={
                  filteredItems.length > 1 &&
                  (activeIdx < filteredItems.length - 1 || repeatMode === 'all' || shuffle)
                }
                shuffle={shuffle}
                repeatMode={repeatMode}
                onToggleShuffle={() => setShuffle((s) => !s)}
                onCycleRepeat={() =>
                  setRepeatMode((m) => (m === 'off' ? 'all' : m === 'all' ? 'one' : 'off'))
                }
                onPrev={pickPrevTrack}
                onNext={() => pickNextTrack(repeatMode === 'all' || shuffle)}
                onTrackEnded={handleTrackEnded}
                onShare={handleShareFromPlayer}
                autoPlaySignal={autoPlaySignal}
              />
            )}

            {activeItem && (
              <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600">
                <div className="flex items-center gap-2 min-w-0 font-mono">
                  <FolderOpen className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="truncate">
                    {activeItem.isLocal
                      ? `მოწყობილობა / ${activeItem.title}.${activeItem.format}`
                      : `${baseDirName}/${activeItem.relativePath}`}
                  </span>
                </div>
                {activeItem.sourceUrl && (
                  <a
                    href={activeItem.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-blue-700 hover:underline whitespace-nowrap shrink-0 font-medium"
                  >
                    წყაროს გახსნა
                  </a>
                )}
              </div>
            )}
          </div>

          {/* Right Sidebar: Type-Organized Directory & Playlist */}
          <div className="lg:col-span-5 xl:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
            <div className="p-4 border-b border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">დირექტორია და პლეილისტი</h2>
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {filteredItems.length} ფაილი
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { key: 'all', label: `ყველა (${totalCountDisplay})` },
                    { key: 'audio', label: `აუდიო (${audioCountDisplay})` },
                    { key: 'video', label: `ვიდეო (${videoCountDisplay})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => {
                      setCategoryTab(tab.key);
                      setFormatFilter('all');
                    }}
                    className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      categoryTab === tab.key
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="ძებნა..."
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-700"
                  />
                </div>

                {stats.formats.length > 0 && (
                  <select
                    value={formatFilter}
                    onChange={(e) => setFormatFilter(e.target.value)}
                    aria-label="ფორმატის ფილტრი"
                    className="px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-700 shrink-0"
                  >
                    <option value="all">ყველა</option>
                    {stats.formats.map((fmt) => (
                      <option key={fmt} value={fmt}>
                        {fmt}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            {filteredItems.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                ფილტრის მიხედვით ფაილი ვერ მოიძებნა.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[580px] overflow-y-auto">
                {filteredItems.map((item) => {
                  const isActive = activeItem?.id === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`p-3 flex items-center gap-3 transition-colors ${
                        isActive ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectItem(item.id, true)}
                        aria-label={`${item.title} დაკვრა`}
                        className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-blue-700 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onSelectItem(item.id, true)}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <div
                          className={`text-sm font-medium truncate ${
                            isActive ? 'text-blue-800' : 'text-slate-900'
                          }`}
                          title={item.title}
                        >
                          {item.title}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-500 tabular-nums mt-0.5 truncate">
                          {item.category === 'audio' ? (
                            <Music className="w-3 h-3 shrink-0" />
                          ) : (
                            <Film className="w-3 h-3 shrink-0" />
                          )}
                          <span>{item.format.toUpperCase()}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {item.isLocal ? 'ლოკალური' : formatDuration(item.duration)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatBytes(item.size)}</span>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        {!item.isLocal && (
                          <button
                            type="button"
                            onClick={() => void handleRowShare(item)}
                            title="გაზიარება"
                            aria-label="გაზიარება"
                            className="p-1.5 text-slate-500 hover:text-blue-700 rounded-md transition-colors cursor-pointer"
                          >
                            {copiedId === item.id ? (
                              <Check className="w-4 h-4 text-emerald-700" />
                            ) : (
                              <Share2 className="w-4 h-4" />
                            )}
                          </button>
                        )}

                        {item.downloadUrl && (
                          <a
                            href={item.downloadUrl}
                            download={item.filename}
                            title="ჩამოტვირთვა"
                            aria-label="ჩამოტვირთვა"
                            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md transition-colors"
                          >
                            <Download className="w-4 h-4" />
                          </a>
                        )}

                        <button
                          type="button"
                          onClick={() => handleRemoveItem(item)}
                          title="წაშლა"
                          aria-label="ფაილის წაშლა"
                          className="p-1.5 text-slate-400 hover:text-red-700 rounded-md transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
