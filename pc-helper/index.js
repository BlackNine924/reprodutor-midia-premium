const express = require('express');
const cors = require('cors');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const https = require('https');
const os = require('os');
const ffmpegPath = require('ffmpeg-static');

const app = express();
const PORT = 3001;

app.use(cors());
app.use(express.json());

const DOWNLOADS_DIR = path.join(__dirname, 'downloads');
const YT_DLP_PATH = path.join(__dirname, 'yt-dlp.exe');

if (!fs.existsSync(DOWNLOADS_DIR)) fs.mkdirSync(DOWNLOADS_DIR);

const jobs = new Map();

// Baixa yt-dlp.exe se não existir
function ensureYtDlp() {
  return new Promise((resolve, reject) => {
    if (fs.existsSync(YT_DLP_PATH) && fs.statSync(YT_DLP_PATH).size > 0) {
      console.log('yt-dlp.exe já está instalado e validado.');
      return resolve();
    }
    console.log('Baixando yt-dlp.exe...');
    const initialUrl = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';
    function download(url) {
      https.get(url, (response) => {
        if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          response.resume();
          return download(response.headers.location);
        }
        if (response.statusCode === 200) {
          const file = fs.createWriteStream(YT_DLP_PATH);
          response.pipe(file);
          file.on('finish', () => {
            file.close();
            const stats = fs.statSync(YT_DLP_PATH);
            if (stats.size > 0) { console.log(`yt-dlp baixado! ${(stats.size/1024/1024).toFixed(2)} MB`); resolve(); }
            else { fs.unlink(YT_DLP_PATH, () => {}); reject(new Error('Arquivo vazio.')); }
          });
        } else { response.resume(); reject(new Error(`Status: ${response.statusCode}`)); }
      }).on('error', (err) => { fs.unlink(YT_DLP_PATH, () => {}); reject(err); });
    }
    download(initialUrl);
  });
}

// Detecta IP local
function getLocalIp() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) return iface.address;
    }
  }
  return 'localhost';
}

// Rota para extrair URLs de uma playlist do YouTube
app.post('/api/parse-playlist', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'URL obrigatória' });
  try {
    const args = [
      '--flat-playlist',
      '--dump-single-json',
      '--force-ipv4',
      url
    ];
    const proc = spawn(YT_DLP_PATH, args);
    let output = '';
    proc.stdout.on('data', d => output += d.toString());
    await new Promise(r => proc.on('close', r));
    const data = JSON.parse(output);
    const urls = (data.entries || []).map(e => e.url ? (e.url.startsWith('http') ? e.url : `https://www.youtube.com/watch?v=${e.url}`) : `https://www.youtube.com/watch?v=${e.id}`);
    res.json({ urls: urls.filter(Boolean) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Inicia download
app.post('/api/download-start', async (req, res) => {
  const { url, type } = req.body;
  if (!url) return res.status(400).json({ error: 'URL obrigatória' });

  const jobId = Math.random().toString(36).substring(2, 9);
  const mediaType = type === 'video' ? 'video' : 'audio';
  console.log(`[Job ${jobId}] Iniciando: ${url} (${mediaType})`);

  const job = {
    id: jobId, url, type: mediaType,
    status: 'fetching_info', progress: 0,
    title: 'Obtendo informações...', duration: 0,
    artist: '', thumbnailFile: null,
    fileName: '', subtitleRaw: {}, error: null
  };
  jobs.set(jobId, job);
  res.json({ jobId });

  (async () => {
    try {
      // 1. Buscar info do vídeo com os novos parâmetros de bypass
      const defaultArgs = [
        '--force-ipv4',
        '--user-agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        '--extractor-args', 'youtube:player_client=android,web',
        '--no-playlist'
      ];

      const infoArgs = [...defaultArgs, '--dump-json', '-i', url];
      const infoProc = spawn(YT_DLP_PATH, infoArgs);
      let infoJson = '';
      infoProc.stdout.on('data', d => infoJson += d.toString());
      await new Promise(r => infoProc.on('close', r));

      try {
        const info = JSON.parse(infoJson.trim().split('\n')[0]);
        job.title = info.title || 'Mídia do YouTube';
        job.artist = info.uploader || info.channel || info.creator || info.artist || 'Artista do YouTube';
        job.duration = info.duration || 0;
        job.status = 'downloading';
      } catch {
        job.title = 'Mídia do YouTube';
        job.artist = 'Artista do YouTube';
        job.status = 'downloading';
      }

      // 2. Configurar argumentos de download
      const fileTemplate = path.join(DOWNLOADS_DIR, `${jobId}.%(ext)s`);

      let args = [];
      if (mediaType === 'audio') {
        args = [
          '-i',
          '--ffmpeg-location', ffmpegPath,
          ...defaultArgs,
          '-f', 'bestaudio[ext=m4a]/bestaudio',
          '--write-subs', '--write-auto-subs',
          '--sub-langs', 'pt-BR,pt,en',
          '--convert-subs', 'vtt',
          '--write-thumbnail',
          '--convert-thumbnails', 'jpg',
          '-o', fileTemplate,
          url
        ];
      } else {
        args = [
          '-i',
          '--ffmpeg-location', ffmpegPath,
          ...defaultArgs,
          '-f', 'bestvideo[height>=1080]+bestaudio/bestvideo[height>=720]+bestaudio/bestvideo+bestaudio/best',
          '--merge-output-format', 'mp4',
          '--write-subs', '--write-auto-subs',
          '--sub-langs', 'pt-BR,pt,en',
          '--convert-subs', 'vtt',
          '--write-thumbnail',
          '--convert-thumbnails', 'jpg',
          '-o', fileTemplate,
          url
        ];
      }

      const dlProcess = spawn(YT_DLP_PATH, args);

      dlProcess.stdout.on('data', (data) => {
        const output = data.toString();
        const match = output.match(/\[download\]\s+(\d+\.?\d*)%/);
        if (match) job.progress = parseFloat(match[1]);
      });

      dlProcess.stderr.on('data', (data) => {
        console.error(`[Job ${jobId} Stderr]:`, data.toString().trim());
      });

      dlProcess.on('close', (code) => {
        const files = fs.readdirSync(DOWNLOADS_DIR);
        const mediaFile = files.find(f => f.startsWith(jobId) && (f.endsWith('.mp4') || f.endsWith('.m4a') || f.endsWith('.webm')));

        // Se o arquivo de mídia foi criado, consideramos sucesso mesmo com exit code != 0
        // (yt-dlp pode retornar 1 por avisos de legendas, thumbnails, ou verificações de bot
        //  mesmo quando o download da mídia foi bem sucedido)
        if (!mediaFile) {
          job.status = 'failed';
          if (code !== 0) {
            job.error = `Download falhou (código ${code}). Tente adicionar um arquivo cookies.txt na pasta pc-helper para contornar bloqueios do YouTube.`;
          } else {
            job.error = 'Arquivo de mídia não encontrado após o download.';
          }
          return;
        }

        if (code !== 0) {
          console.warn(`[Job ${jobId}] yt-dlp encerrou com código ${code}, mas arquivo de mídia encontrado. Continuando...`);
        }

        job.fileName = mediaFile;

        // Ler VTT como texto limpo e sanitizado
        const subFiles = files.filter(f => f.startsWith(jobId) && f.endsWith('.vtt'));
        subFiles.forEach(subFile => {
          const parts = subFile.split('.');
          if (parts.length >= 3) {
            const lang = parts[parts.length - 2];
            const subPath = path.join(DOWNLOADS_DIR, subFile);
            try {
              const raw = fs.readFileSync(subPath, 'utf-8');
              job.subtitleRaw[lang] = cleanVtt(raw);
              fs.unlinkSync(subPath);
            } catch (e) { console.error('Erro ao ler VTT:', e); }
          }
        });

        // Detectar thumbnail
        const thumbFile = files.find(f => f.startsWith(jobId) && (f.endsWith('.jpg') || f.endsWith('.webp') || f.endsWith('.png')));
        if (thumbFile) job.thumbnailFile = thumbFile;

        job.status = 'completed';
        job.progress = 100;
        console.log(`[Job ${jobId}] Concluído: ${mediaFile}`);
      });

    } catch (error) {
      job.status = 'failed';
      job.error = error.message;
      console.error(`[Job ${jobId}] Erro:`, error);
    }
  })();
});

// Helper para sanitizar legendas VTT mantendo todas as linhas e retirando timestamps internos de karaoke
function cleanVtt(vttContent) {
  if (!vttContent) return '';
  const lines = vttContent.split('\n');
  const result = ['WEBVTT', ''];
  let lastText = '';
  let inCue = false;
  let currentCueLines = [];

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trim();
    if (line.startsWith('WEBVTT') || line.startsWith('Kind:') || line.startsWith('Language:') || line.startsWith('Style:') || line.startsWith('NOTE')) {
      continue;
    }
    if (line.includes('-->')) {
      result.push(line);
      inCue = true;
      currentCueLines = [];
      continue;
    }
    if (inCue) {
      if (line === '') {
        const fullText = currentCueLines.join('\n').trim();
        if (fullText && fullText !== lastText) {
          result.push(fullText);
          result.push('');
          lastText = fullText;
        }
        inCue = false;
        currentCueLines = [];
      } else {
        // Limpa timestamps de karaoke interno <00:00:00.000> e meta-dados de alinhamento VTT (align:start position:0%)
        let clean = line
          .replace(/<\d{2}:\d{2}(?::\d{2})?\.\d{3}>/g, '')
          .replace(/\b(align|position|line|size|region):[^\s]+/gi, '')
          .replace(/&gt;/g, '>')
          .replace(/&lt;/g, '<')
          .replace(/&amp;/g, '&')
          .replace(/&nbsp;/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (clean && !/^\d{2}:\d{2}(?::\d{2})?\.\d{3}/.test(clean)) {
          currentCueLines.push(clean);
        }
      }
    }
  }
  if (inCue && currentCueLines.length > 0) {
    const fullText = currentCueLines.join('\n').trim();
    if (fullText && fullText !== lastText) {
      result.push(fullText);
      result.push('');
    }
  }
  return result.join('\n');
}

// Helpers para busca de letras no Letras.mus.br
function decodeEntities(str) {
  return (str || '')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function toSlug(str) {
  return (str || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        const next = new URL(res.headers.location, url).href;
        return httpGet(next).then(resolve).catch(reject);
      }
      let html = '';
      res.on('data', c => html += c);
      res.on('end', () => resolve(html));
    }).on('error', reject);
  });
}

function parseLyricsHtml(html) {
  const match = html.match(/<div class="lyric-original">([\s\S]*?)<\/div>/i);
  if (!match) return null;
  const text = match[1]
    .replace(/<p>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0)
    .join('\n');
  return decodeEntities(text);
}

// Endpoint para buscar letra no Letras.mus.br
app.get('/api/fetch-lyrics', async (req, res) => {
  const { artist, title } = req.query;
  if (!title) return res.status(400).json({ error: 'Título obrigatório' });

  const cleanTitle = (title || '').replace(/\(.*\)/g, '').replace(/\[.*\]/g, '').trim();
  const cleanArtist = (artist || '').replace(/\(.*\)/g, '').trim();

  try {
    // 1. Tenta slug direto no Letras.mus.br
    if (cleanArtist && cleanTitle) {
      const aSlug = toSlug(cleanArtist);
      const tSlug = toSlug(cleanTitle);
      const slugUrl = `https://www.letras.mus.br/${aSlug}/${tSlug}/`;
      try {
        const html = await httpGet(slugUrl);
        const lyrics = parseLyricsHtml(html);
        if (lyrics) return res.json({ lyrics, source: 'Letras.mus.br (Slug)' });
      } catch {}
    }

    // 2. Busca fallback no Letras.mus.br
    const query = `${cleanArtist} ${cleanTitle}`.trim();
    const searchUrl = `https://www.letras.mus.br/?q=${encodeURIComponent(query)}`;
    const searchHtml = await httpGet(searchUrl);
    const songLinkMatch = searchHtml.match(/href="(\/[a-z0-9-]+\/[a-z0-9-]+\/)"/i);
    if (songLinkMatch) {
      const pageUrl = `https://www.letras.mus.br${songLinkMatch[1]}`;
      const pageHtml = await httpGet(pageUrl);
      const lyrics = parseLyricsHtml(pageHtml);
      if (lyrics) return res.json({ lyrics, source: 'Letras.mus.br (Busca)' });
    }

    res.status(404).json({ error: 'Letra não encontrada' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Status do download
app.get('/api/download-status', (req, res) => {
  const { jobId } = req.query;
  const job = jobs.get(jobId);
  if (!job) return res.status(404).json({ error: 'Job não encontrado' });

  res.json({
    id: job.id,
    status: job.status,
    progress: job.progress,
    title: job.title,
    artist: job.artist,
    duration: job.duration,
    hasThumbnail: !!job.thumbnailFile,
    subtitleRaw: job.subtitleRaw,
    error: job.error
  });
});

// Download do arquivo de mídia
app.get('/api/download-file', (req, res) => {
  const { jobId } = req.query;
  const job = jobs.get(jobId);
  if (!job || job.status !== 'completed' || !job.fileName) {
    return res.status(404).json({ error: 'Arquivo não disponível' });
  }

  const filePath = path.join(DOWNLOADS_DIR, job.fileName);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Arquivo não encontrado no servidor' });
  }

  const ext = path.extname(job.fileName).toLowerCase();
  const mimeType = ext === '.mp4' ? 'video/mp4' : ext === '.m4a' ? 'audio/mp4' : 'application/octet-stream';
  res.setHeader('Content-Type', mimeType);
  res.setHeader('Content-Length', fs.statSync(filePath).size);

  res.download(filePath, job.title + ext, (err) => {
    if (!err) {
      setTimeout(() => {
        try {
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
          if (job.thumbnailFile) {
            const thumbPath = path.join(DOWNLOADS_DIR, job.thumbnailFile);
            if (fs.existsSync(thumbPath)) fs.unlinkSync(thumbPath);
          }
          jobs.delete(jobId);
        } catch (e) { console.error('Erro na limpeza:', e); }
      }, 5000);
    }
  });
});

// Download da thumbnail
app.get('/api/download-thumbnail', (req, res) => {
  const { jobId } = req.query;
  const job = jobs.get(jobId);
  if (!job || !job.thumbnailFile) {
    return res.status(404).json({ error: 'Thumbnail não disponível' });
  }

  const thumbPath = path.join(DOWNLOADS_DIR, job.thumbnailFile);
  if (!fs.existsSync(thumbPath)) {
    return res.status(404).json({ error: 'Arquivo de thumbnail não encontrado' });
  }

  const ext = path.extname(job.thumbnailFile).toLowerCase();
  const mimeType = ext === '.jpg' ? 'image/jpeg' : ext === '.png' ? 'image/png' : 'image/webp';
  res.setHeader('Content-Type', mimeType);
  res.sendFile(thumbPath);
});

// Status geral
app.get('/api/status', (req, res) => {
  res.json({ status: 'online', ip: getLocalIp(), port: PORT });
});

// Inicialização
ensureYtDlp().then(() => {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`==================================================`);
    console.log(`REPRODUTOR PREMIUM - SERVIDOR AUXILIAR ATIVO`);
    console.log(`http://${getLocalIp()}:${PORT}`);
    console.log(`==================================================`);
  });
}).catch(err => console.error('Erro ao iniciar:', err));
