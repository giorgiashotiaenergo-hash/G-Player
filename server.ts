import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  analyzeMediaUrl,
  createAndStartJob,
  deleteJob,
  getJob,
  getJobFileRecord,
  initMediaEngine,
  listJobs,
  subscribeToJob,
} from './server/mediaEngine.ts';
import {
  ALL_ALLOWED_FORMATS,
  ALLOWED_AUDIO_BITRATES,
  ALLOWED_MODES,
  ALLOWED_VIDEO_QUALITIES,
  validatePublicHttpUrl,
} from './server/security.ts';
import {
  deleteLibraryItem,
  getLibraryItemRecord,
  getMimeTypeForFormat,
  initLibraryStore,
  listLibrary,
} from './server/libraryStore.ts';
import type { AudioBitrate, ExtractionMode, OutputFormat, VideoQuality } from './src/types/media.ts';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  await initMediaEngine();
  await initLibraryStore();

  const app = express();
  app.use(express.json({ limit: '512kb' }));

  // Analyze any URL (platform video/audio, direct media file, or webpage with embedded media)
  app.post('/api/analyze', async (req, res) => {
    try {
      const body = req.body as { url?: unknown; cookies?: unknown };
      if (typeof body.url !== 'string') {
        res.status(400).json({ error: 'გთხოვთ მიუთითოთ ბმული (URL).' });
        return;
      }
      const cookies = typeof body.cookies === 'string' ? body.cookies : undefined;
      const result = await analyzeMediaUrl(body.url, cookies);
      res.json(result);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'ბმულის ანალიზი ვერ მოხერხდა.';
      res.status(400).json({ error: message });
    }
  });

  // Start extraction & conversion job
  app.post('/api/extract', async (req, res) => {
    try {
      const body = req.body as {
        sourceUrl?: unknown;
        title?: unknown;
        extractor?: unknown;
        mode?: unknown;
        outputFormat?: unknown;
        videoQuality?: unknown;
        audioBitrate?: unknown;
        startTime?: unknown;
        endTime?: unknown;
        duration?: unknown;
        thumbnail?: unknown;
        cookies?: unknown;
      };

      if (typeof body.sourceUrl !== 'string') {
        res.status(400).json({ error: 'წყაროს ბმული აუცილებელია.' });
        return;
      }

      const mode = body.mode as ExtractionMode;
      if (!ALLOWED_MODES.includes(mode)) {
        res.status(400).json({ error: 'არასწორი ამოღების რეჟიმი.' });
        return;
      }

      const outputFormat = body.outputFormat as OutputFormat;
      if (!ALL_ALLOWED_FORMATS.includes(outputFormat)) {
        res.status(400).json({ error: 'მხარდაუჭერელი ფორმატი.' });
        return;
      }

      const videoQuality = (body.videoQuality as VideoQuality) || 'best';
      if (!ALLOWED_VIDEO_QUALITIES.includes(videoQuality)) {
        res.status(400).json({ error: 'არასწორი ვიდეო ხარისხი.' });
        return;
      }

      const audioBitrate = (body.audioBitrate as AudioBitrate) || '320k';
      if (!ALLOWED_AUDIO_BITRATES.includes(audioBitrate)) {
        res.status(400).json({ error: 'არასწორი აუდიო ბიტრეიტი.' });
        return;
      }

      const extractor =
        body.extractor === 'ffprobe' ||
        body.extractor === 'html-scanner' ||
        body.extractor === 'yt-dlp' ||
        body.extractor === 'browser-interceptor'
          ? body.extractor
          : undefined;

      const rawThumb = typeof body.thumbnail === 'string' && /^https?:\/\//i.test(body.thumbnail)
        ? body.thumbnail
        : undefined;

      const job = await createAndStartJob({
        sourceUrl: body.sourceUrl,
        title: typeof body.title === 'string' ? body.title : undefined,
        extractor,
        mode,
        outputFormat,
        videoQuality,
        audioBitrate,
        startTime: typeof body.startTime === 'string' ? body.startTime : undefined,
        endTime: typeof body.endTime === 'string' ? body.endTime : undefined,
        duration: typeof body.duration === 'number' ? body.duration : undefined,
        thumbnail: rawThumb,
        cookiesText: typeof body.cookies === 'string' ? body.cookies : undefined,
      });

      res.status(202).json(job);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'დამუშავების დაწყება ვერ მოხერხდა.';
      res.status(400).json({ error: message });
    }
  });

  // List active/recent server jobs
  app.get('/api/jobs', (_req, res) => {
    res.json({ jobs: listJobs() });
  });

  // Get single job status
  app.get('/api/jobs/:id', (req, res) => {
    const job = getJob(req.params.id);
    if (!job) {
      res.status(404).json({ error: 'დავალება ვერ მოიძებნა.' });
      return;
    }
    res.json(job);
  });

  // SSE stream for real-time job progress
  app.get('/api/jobs/:id/events', (req, res) => {
    const job = getJob(req.params.id);
    if (!job) {
      res.status(404).json({ error: 'დავალება ვერ მოიძებნა.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const unsubscribe = subscribeToJob(req.params.id, (updated) => {
      res.write(`data: ${JSON.stringify(updated)}\n\n`);
      if (updated.status === 'completed' || updated.status === 'failed') {
        unsubscribe();
        res.end();
      }
    });

    req.on('close', () => {
      unsubscribe();
    });
  });

  // Download extracted file
  app.get('/api/jobs/:id/download', (req, res) => {
    const rec = getJobFileRecord(req.params.id);
    if (!rec || rec.job.status !== 'completed' || !fs.existsSync(rec.filePath)) {
      res.status(404).json({ error: 'ფაილი ჯერ მზად არ არის ან ვადა გაუვიდა.' });
      return;
    }

    const filename = rec.job.outputFilename || `mediavault.${rec.job.outputFormat}`;
    const asciiFallback = filename.replace(/[^\x20-\x7e]/g, '_');
    const encodedUtf8 = encodeURIComponent(filename);

    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const stream = fs.createReadStream(rec.filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).end();
      }
    });
    stream.pipe(res);
  });

  // Delete job & clean temp files
  app.delete('/api/jobs/:id', async (req, res) => {
    const removed = await deleteJob(req.params.id);
    res.json({ ok: removed });
  });

  // SSRF-safe thumbnail proxy
  app.get('/api/thumbnail', async (req, res) => {
    try {
      const raw = req.query.url;
      if (typeof raw !== 'string') {
        res.status(400).end();
        return;
      }
      const parsed = await validatePublicHttpUrl(raw);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const upstream = await fetch(parsed.toString(), {
          redirect: 'error',
          signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0' },
        });
        if (!upstream.ok) {
          res.status(404).end();
          return;
        }
        const ct = upstream.headers.get('content-type') || '';
        if (!ct.startsWith('image/')) {
          res.status(415).end();
          return;
        }
        const len = Number(upstream.headers.get('content-length') || '0');
        if (len > 10 * 1024 * 1024) {
          res.status(413).end();
          return;
        }
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (buf.length > 10 * 1024 * 1024) {
          res.status(413).end();
          return;
        }
        res.setHeader('Content-Type', ct);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.send(buf);
      } finally {
        clearTimeout(timer);
      }
    } catch {
      res.status(404).end();
    }
  });

  // Persistent Library Directory APIs (organized by audio/video & format)
  app.get('/api/library', async (_req, res) => {
    try {
      const data = await listLibrary();
      res.json({
        baseDirName: 'mediavault-library',
        ...data,
      });
    } catch {
      res.status(500).json({ error: 'დირექტორიის წაკითხვა ვერ მოხერხდა.' });
    }
  });

  app.get('/api/library/:id', async (req, res) => {
    const rec = await getLibraryItemRecord(req.params.id);
    if (!rec) {
      res.status(404).json({ error: 'ფაილი დირექტორიაში ვერ მოიძებნა.' });
      return;
    }
    res.json(rec.item);
  });

  app.get('/api/library/:id/stream', async (req, res) => {
    const rec = await getLibraryItemRecord(req.params.id);
    if (!rec) {
      res.status(404).json({ error: 'ფაილი ვერ მოიძებნა.' });
      return;
    }

    const stat = await fs.promises.stat(rec.filePath);
    const total = stat.size;
    const mimeType = getMimeTypeForFormat(rec.item.format);
    const range = req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      const stream = fs.createReadStream(rec.filePath, { start, end });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
      });
      stream.pipe(res);
    } else {
      res.status(200);
      res.setHeader('Content-Length', String(total));
      const stream = fs.createReadStream(rec.filePath);
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
      });
      stream.pipe(res);
    }
  });

  app.get('/api/library/:id/download', async (req, res) => {
    const rec = await getLibraryItemRecord(req.params.id);
    if (!rec) {
      res.status(404).json({ error: 'ფაილი ვერ მოიძებნა.' });
      return;
    }

    const filename = rec.item.filename;
    const asciiFallback = filename.replace(/[^\x20-\x7e]/g, '_');
    const encodedUtf8 = encodeURIComponent(filename);

    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`
    );
    res.setHeader('Content-Type', getMimeTypeForFormat(rec.item.format));
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const stream = fs.createReadStream(rec.filePath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
  });

  app.delete('/api/library/:id', async (req, res) => {
    const deleted = await deleteLibraryItem(req.params.id);
    res.json({ ok: deleted });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MediaVault Studio listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
