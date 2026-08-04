import React, { useState, useEffect, useRef } from 'react';
import {
  obterTodasMidias,
  salvarMidia,
  excluirMidia,
  obterPlaylists,
  salvarPlaylist,
  excluirPlaylist
} from './db';

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────
function formatTime(time) {
  if (!time || isNaN(time)) return '0:00';
  const mins = Math.floor(time / 60);
  const secs = Math.floor(time % 60);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function gerarId() {
  return 'id-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7);
}

function getArtistName(artist) {
  if (!artist || artist === 'YouTube' || artist === 'Arquivo Local') {
    return artist === 'Arquivo Local' ? 'Arquivo Local' : 'Artista do YouTube';
  }
  return artist;
}

// Algoritmo de auto-sincronização de letras
function autoSincronizarLetra(texto, duracaoTotal) {
  const timestampRegex = /^\[(\d+):(\d+(?:\.\d+)?)\](.*)/;
  const lines = texto.split('\n');
  const cues = [];
  const temMarcacoes = lines.some(l => timestampRegex.test(l.trim()));

  if (temMarcacoes) {
    lines.forEach(line => {
      const match = line.trim().match(timestampRegex);
      if (match) {
        const time = parseInt(match[1], 10) * 60 + parseFloat(match[2]);
        cues.push({ start: time, text: match[3].trim() });
      }
    });
    cues.sort((a, b) => a.start - b.start);
  } else {
    const linhasLimpas = lines.map(l => l.trim()).filter(l => l.length > 0);
    if (linhasLimpas.length > 0) {
      const totalChar = linhasLimpas.reduce((acc, l) => acc + l.length, 0);
      let tempo = Math.min(8.0, (duracaoTotal || 120) * 0.05);
      linhasLimpas.forEach(textoLinha => {
        const proporcao = textoLinha.length / totalChar;
        const tempoLinha = Math.max(proporcao * (duracaoTotal || 120), 1.5);
        cues.push({ start: tempo, text: textoLinha });
        tempo += tempoLinha;
      });
      if (duracaoTotal > 0 && tempo > duracaoTotal) {
        const escala = duracaoTotal / tempo;
        cues.forEach(c => { c.start *= escala; });
      }
    }
  }
  return cues;
}

function getVideoHeaderTitle(title, artistName) {
  if (!title) return '';
  if (!artistName || artistName === 'Artista do YouTube') return title;
  const lowerTitle = title.toLowerCase();
  const lowerArtist = artistName.toLowerCase();
  if (lowerTitle.includes(lowerArtist)) return title;
  return `${title} — ${artistName}`;
}

// Sanitiza lixo VTT, minutagens e atributos de alinhamento
function stripVttJunk(text) {
  if (!text) return '';
  let s = String(text)
    .replace(/\d{2}:\d{2}(?::\d{2})?\.\d{3}\s*-->\s*\d{2}:\d{2}(?::\d{2})?\.\d{3}[^\n]*/gi, '')
    .replace(/<?\d{2}:\d{2}(?::\d{2})?\.\d{3}>?/g, '')
    .replace(/\b(align|position|line|size|region):[^\s]+/gi, '')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ');

  return s.trim();
}

function cleanSubText(text) {
  if (!text) return '';
  return stripVttJunk(text)
    .replace(/^>>\s*/, '')
    .replace(/\[(canto|música|Música|applause|Applause|music|Music|risos|Risos)\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Remove todas as tags HTML e VTT (incluindo &lt; &gt; codificados), retornando apenas texto puro
function stripVttHtml(s) {
  if (!s) return '';
  let clean = stripVttJunk(s);

  let prev;
  do {
    prev = clean;
    clean = clean.replace(/<[^>]+>/g, '');
  } while (clean !== prev);

  return clean.replace(/\s+/g, ' ').trim();
}

// Converte tags de cor do YouTube (<c.colorXXXXXX>, <c.red>, etc.) para HTML de exibição
function vttToDisplayHtml(s) {
  if (!s) return '';
  let unescaped = stripVttJunk(s);

  const colorMap = {
    red: '#ff4444',
    green: '#22c55e',
    yellow: '#eab308',
    blue: '#3b82f6',
    magenta: '#ec4899',
    cyan: '#06b6d4',
    white: '#ffffff',
    black: '#000000'
  };

  for (const [cName, cHex] of Object.entries(colorMap)) {
    const reg = new RegExp(`<c\\.${cName}(?:\\.[^>]*)?>`, 'gi');
    unescaped = unescaped.replace(reg, `<span style="color:${cHex}">`);
  }

  return unescaped
    .replace(/<c\.color([A-Fa-f0-9]{6})>/gi, '<span style="color:#$1">')
    .replace(/<c\.color#([A-Fa-f0-9]{6})>/gi, '<span style="color:#$1">')
    .replace(/<\/c>/gi, '</span>')
    .replace(/<c[^>]*>/gi, '')
    .replace(/<\/?b>/gi, '')
    .replace(/<\/?i>/gi, '');
}

// Verifica se uma string é um label de cantor/personagem
function isSpeakerLabel(str) {
  if (!str) return false;
  const s = stripVttHtml(str).trim();
  if (!s) return false;

  if (/[!?]/.test(s)) return false;
  
  const lyricStopWords = /\b(que|para|pra|não|nao|com|sua|seu|como|se|me|te|eu|meu|minha|um|uma|do|da|dos|das|no|na|nos|nas|é|tô|to|tá|ta|vai|ser|mais|essa|esse|isso|aqui|você|voce|ele|ela|quem|onde|quando|por|bem|mas|já|ja|só|so|até|ate|ficar|ficando|irritad|fama|sangue|odeio|maldade|nunca|gostei)\b/i;
  
  if (/\b(ft\.|feat\.|feat|ft)\b/i.test(s) && s.length < 50) return true;
  if (lyricStopWords.test(s)) return false;

  if (/^\[[^\]]{2,35}\]$/.test(s)) return true;

  const matchDash = s.match(/^([A-Z\u00C0-\u00FF][a-zA-Z0-9\u00C0-\u00FF\s]{1,30})\s*-\s*([A-Z\u00C0-\u00FF][a-zA-Z0-9\u00C0-\u00FF\s]{1,30})$/);
  if (matchDash) return true;

  const matchColon = s.match(/^([A-Z\u00C0-\u00FF][a-zA-Z0-9\u00C0-\u00FF\s]{1,25}):$/);
  if (matchColon) return true;

  return false;
}

function parseCueSpeakerAndText(plainLines, htmlLines) {
  if (!plainLines || plainLines.length === 0) return { speaker: '', text: '', htmlText: '' };
  
  if (plainLines.length >= 2 && isSpeakerLabel(plainLines[0])) {
    return {
      speaker: plainLines[0].replace(/^\[|\]$/g, '').trim(),
      text: plainLines.slice(1).join(' ').trim(),
      htmlText: htmlLines.slice(1).join(' ').trim()
    };
  }
  
  const fullPlain = plainLines.join(' ').trim();
  const fullHtml = htmlLines.join(' ').trim();
  
  if (isSpeakerLabel(fullPlain)) {
    return { speaker: fullPlain.replace(/^\[|\]$/g, '').trim(), text: '', htmlText: '' };
  }

  const matchBracket = fullPlain.match(/^\[([^\]]+)\][:\s]*(.*)$/s);
  if (matchBracket) {
    return {
      speaker: matchBracket[1].trim(),
      text: matchBracket[2].trim(),
      htmlText: fullHtml
    };
  }

  return { speaker: '', text: fullPlain, htmlText: fullHtml };
}

function parseVttCues(vttText) {
  if (!vttText) return [];
  const rawCues = [];
  const lines = vttText.split('\n');
  const parseTime = (t) => {
    if (!t) return 0;
    const cleanStr = t.trim().split(/\s+/)[0].replace(',', '.');
    const p = cleanStr.split(':');
    if (p.length === 3) return parseFloat(p[0]) * 3600 + parseFloat(p[1]) * 60 + parseFloat(p[2]);
    if (p.length === 2) return parseFloat(p[0]) * 60 + parseFloat(p[1]);
    if (p.length === 1) return parseFloat(p[0]);
    return 0;
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (line.includes('-->')) {
      const parts = line.split('-->');
      const start = parseTime(parts[0]);
      const end = parseTime(parts[1]);
      i++;
      const plainLines = [];
      const htmlLines = [];
      while (i < lines.length && lines[i].trim() !== '') {
        const rawLine = cleanSubText(lines[i].trim());
        if (rawLine) {
          const htmlLine = vttToDisplayHtml(rawLine);
          const plainLine = stripVttHtml(htmlLine);
          if (plainLine) {
            plainLines.push(plainLine);
            htmlLines.push(htmlLine);
          }
        }
        i++;
      }
      const parsed = parseCueSpeakerAndText(plainLines, htmlLines);
      if ((parsed.text || parsed.speaker) && end > start) {
        rawCues.push({ start, end, speaker: parsed.speaker, text: parsed.text, htmlText: parsed.htmlText });
      }
    } else {
      i++;
    }
  }

  const cleanCues = [];
  for (let j = 0; j < rawCues.length; j++) {
    const cue = rawCues[j];
    if (!cue.text && !cue.speaker) continue;
    const prev = cleanCues[cleanCues.length - 1];
    if (prev && prev.text && cue.text && (prev.text === cue.text || cue.text.startsWith(prev.text))) {
      prev.end = cue.end;
      prev.text = cue.text;
      prev.htmlText = cue.htmlText;
      if (cue.speaker) prev.speaker = cue.speaker;
    } else {
      cleanCues.push({ ...cue });
    }
  }

  return cleanCues;
}

function TrackThumbnail({ track, size = 48, className = '' }) {
  const [url, setUrl] = useState(null);

  useEffect(() => {
    if (track?.thumbnailBlob instanceof Blob) {
      const objectUrl = URL.createObjectURL(track.thumbnailBlob);
      setUrl(objectUrl);
      return () => URL.revokeObjectURL(objectUrl);
    }
    setUrl(null);
  }, [track?.id, track?.thumbnailBlob]);

  return (
    <div
      className={`track-thumb ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: 8,
        overflow: 'hidden',
        background: '#1a1b26',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        position: 'relative',
      }}
    >
      {url ? (
        <img src={url} alt={track.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      ) : (
        <svg viewBox="0 0 24 24" width={size * 0.45} height={size * 0.45} fill="rgba(255,255,255,0.3)">
          <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
        </svg>
      )}
    </div>
  );
}

function PlaylistThumbnail({ playlist, size = 48, className = '' }) {
  const [url, setUrl] = useState(null);

  useEffect(() => {
    if (playlist?.coverBlob instanceof Blob) {
      const objectUrl = URL.createObjectURL(playlist.coverBlob);
      setUrl(objectUrl);
      return () => URL.revokeObjectURL(objectUrl);
    }
    setUrl(null);
  }, [playlist?.id, playlist?.coverBlob]);

  return (
    <div
      className={`playlist-thumb ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: 12,
        overflow: 'hidden',
        background: 'linear-gradient(135deg, #8b5cf6 0%, #06b6d4 100%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        color: '#fff',
        fontWeight: 'bold',
      }}
    >
      {url ? (
        <img src={url} alt={playlist.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      ) : (
        <svg viewBox="0 0 24 24" width={size * 0.45} height={size * 0.45} fill="currentColor">
          <path d="M14 10H2v2h12v-2zm0-4H2v2h12V6zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zM2 16h8v-2H2v2z" />
        </svg>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// Componente Principal
// ─────────────────────────────────────────────
export default function App() {
  const [tela, setTela] = useState('biblioteca'); // 'biblioteca' | 'player' | 'importar' | 'ajustes' | 'playlist'

  // Biblioteca
  const [tracks, setTracks] = useState([]);
  const [busca, setBusca] = useState('');

  // Player
  const [currentTrack, setCurrentTrack] = useState(null);
  const [trackBlobUrl, setTrackBlobUrl] = useState(null);
  const [tocando, setTocando] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [muted, setMuted] = useState(false);
  const [prevVolume, setPrevVolume] = useState(0.8);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(true);
  const [fetchingLyrics, setFetchingLyrics] = useState(false);
  const [parsedSubCues, setParsedSubCues] = useState([]);
  const [activeCueText, setActiveCueText] = useState('');
  const [activeCueSpeaker, setActiveCueSpeaker] = useState('');
  const [showLyrics, setShowLyrics] = useState(true);

  // Fila
  const [fila, setFila] = useState([]);
  const [filaOriginal, setFilaOriginal] = useState([]);
  const [filaIdx, setFilaIdx] = useState(-1);
  const [shuffle, setShuffle] = useState(false);
  const [loop, setLoop] = useState(false);
  const [showRightQueue, setShowRightQueue] = useState(true);

  // Playlists
  const [playlists, setPlaylists] = useState([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState(null);
  const [showPlaylistModal, setShowPlaylistModal] = useState(false);
  const [editingPlaylist, setEditingPlaylist] = useState(null);
  const [playlistNameInput, setPlaylistNameInput] = useState('');
  const [playlistDescInput, setPlaylistDescInput] = useState('');
  const [playlistCoverBlob, setPlaylistCoverBlob] = useState(null);
  const [playlistCoverPreview, setPlaylistCoverPreview] = useState(null);
  const [addToPlaylistTrackId, setAddToPlaylistTrackId] = useState(null);
  const [playlistBusca, setPlaylistBusca] = useState('');
  const [mostrarPlaylistBusca, setMostrarPlaylistBusca] = useState(false);

  // Letras
  const lyricsRef = useRef(null);
  const lyricLineAtiva = useRef(null);

  // Helper PC
  const getInitialHelperIp = () => {
    const saved = localStorage.getItem('helper_ip');
    if (saved) return saved;
    const host = window.location.hostname;
    if (host && host !== 'localhost' && !host.includes('pages.dev') && !host.includes('trycloudflare.com') && /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      return host;
    }
    return '';
  };
  const ipPadrao = getInitialHelperIp();
  const [helperIp, setHelperIp] = useState(ipPadrao);
  const [helperStatus, setHelperStatus] = useState('checking');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [dlType, setDlType] = useState('video');
  const [dlJob, setDlJob] = useState(null);
  const [importMsg, setImportMsg] = useState('');
  const helperIpRef = useRef(ipPadrao);

  // Media Refs
  const audioRef = useRef(null);
  const videoRef = useRef(null);
  const mediaStageRef = useRef(null);

  // ── Inicialização ──
  useEffect(() => {
    carregarBiblioteca();
    carregarPlaylists();
    if (!localStorage.getItem('helper_ip') && ipPadrao) {
      localStorage.setItem('helper_ip', ipPadrao);
    }
    verificarHelperComIp(ipPadrao);

    const intervalo = setInterval(() => {
      if (helperIpRef.current) verificarHelperComIp(helperIpRef.current);
    }, 10000);

    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);

    return () => {
      clearInterval(intervalo);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, []);

  const carregarBiblioteca = async () => {
    try {
      const data = await obterTodasMidias();
      if (!data || data.length === 0) {
        setTracks([]);
        return;
      }

      const limpas = [];
      for (const track of data) {
        let mudou = false;
        let finalTrack = { ...track };

        if (track.subtitleRaw && Object.keys(track.subtitleRaw).length > 0) {
          const preferredLangs = ['pt-BR', 'pt', 'pt-orig', 'en'];
          let bestRaw = null;
          for (const lang of preferredLangs) {
            if (track.subtitleRaw[lang]) { bestRaw = track.subtitleRaw[lang]; break; }
          }
          if (!bestRaw) {
            const keys = Object.keys(track.subtitleRaw);
            if (keys.length > 0) bestRaw = track.subtitleRaw[keys[0]];
          }

          if (bestRaw) {
            const cues = parseVttCues(bestRaw);
            const cleanLyrics = cues
              .filter(c => c.text && c.text.trim() !== '' && !isSpeakerLabel(c.text))
              .map(c => ({
                start: c.start,
                end: c.end,
                text: stripVttHtml(c.text)
              }));

            if (cleanLyrics.length > 0) {
              finalTrack.lyricsCues = cleanLyrics;
              finalTrack.lyrics = cleanLyrics.map(c => c.text).join('\n');
              mudou = true;
            }
          }
        } else if (track.lyricsCues && track.lyricsCues.length > 0) {
          const cleanCues = track.lyricsCues.map(c => ({
            ...c,
            text: stripVttHtml(c.text)
          }));
          finalTrack.lyricsCues = cleanCues;
          finalTrack.lyrics = stripVttHtml(track.lyrics || '');
          mudou = true;
        }

        if (mudou) {
          try { await salvarMidia(finalTrack); } catch {}
        }
        limpas.push(finalTrack);
      }

      setTracks(limpas);
    } catch (e) {
      console.error('Erro ao carregar mídias:', e);
    }
  };

  const carregarPlaylists = async () => {
    try {
      const data = await obterPlaylists();
      setPlaylists(data || []);
    } catch (e) {
      console.error('Erro ao carregar playlists:', e);
    }
  };

  // ── Atualizações de Subtitle/Cues ──
  useEffect(() => {
    if (!currentTrack || !currentTrack.subtitleRaw) {
      setParsedSubCues([]);
      setActiveCueText('');
      setActiveCueSpeaker('');
      return;
    }
    const rawObj = currentTrack.subtitleRaw;
    const preferredLangs = ['pt-BR', 'pt', 'pt-orig', 'en'];
    let bestRaw = null;
    for (const lang of preferredLangs) {
      if (rawObj[lang]) { bestRaw = rawObj[lang]; break; }
    }
    if (!bestRaw) {
      const keys = Object.keys(rawObj);
      if (keys.length > 0) bestRaw = rawObj[keys[0]];
    }
    const cues = bestRaw ? parseVttCues(bestRaw) : [];
    setParsedSubCues(cues);
    setActiveCueText('');
    setActiveCueSpeaker('');

    if (cues.length > 0) {
      const cleanLyrics = cues
        .filter(c => c.text && c.text.trim() !== '' && !isSpeakerLabel(c.text))
        .map(c => ({
          start: c.start,
          end: c.end,
          text: stripVttHtml(c.text)
        }));

      if (cleanLyrics.length > 0) {
        setCurrentTrack(prev => prev ? ({
          ...prev,
          lyricsCues: cleanLyrics,
          lyrics: cleanLyrics.map(c => c.text).join('\n')
        }) : prev);
      }
    }
  }, [currentTrack?.id]);

  const toggleSubtitles = () => {
    setSubtitlesEnabled(prev => !prev);
  };

  const toggleFullscreen = () => {
    const stage = mediaStageRef.current || document.documentElement;
    if (!document.fullscreenElement) {
      stage.requestFullscreen().catch(e => console.error('Fullscreen error:', e));
    } else {
      document.exitFullscreen().catch(e => console.error('Exit fullscreen error:', e));
    }
  };

  // ── Busca de Letras no Letras.mus.br ──
  const buscarLetraAutomatica = async (track) => {
    const temVtt = track.subtitleRaw && Object.keys(track.subtitleRaw).length > 0;
    if (temVtt) return;
    if (track.lyrics) return;
    setFetchingLyrics(true);
    try {
      const artist = getArtistName(track.artist);
      const title = track.title;
      const res = await fetchApi(`/api/fetch-lyrics?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.lyrics) {
          const dur = track.duration || duration || 180;
          const cues = autoSincronizarLetra(data.lyrics, dur);
          const atualizada = { ...track, lyrics: data.lyrics, lyricsCues: cues };
          await salvarMidia(atualizada);
          if (currentTrack?.id === track.id) {
            setCurrentTrack(atualizada);
          }
          carregarBiblioteca();
        }
      }
    } catch (e) {
      console.error('Erro ao buscar letra:', e);
    } finally {
      setFetchingLyrics(false);
    }
  };

  // ── Atalhos de Teclado Globais ──
  useEffect(() => {
    const handleKeyDown = (e) => {
      const activeEl = document.activeElement;
      const isTyping = activeEl && (
        activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA' ||
        activeEl.isContentEditable
      );
      if (isTyping) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        seekRelative(-10);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        seekRelative(10);
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        setVolume(v => Math.min(1, Math.round((v + 0.05) * 100) / 100));
        setMuted(false);
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        setVolume(v => Math.max(0, Math.round((v - 0.05) * 100) / 100));
      } else if (e.code === 'KeyS') {
        e.preventDefault();
        toggleShuffle();
      } else if (e.code === 'KeyL') {
        e.preventDefault();
        setLoop(l => !l);
      } else if (e.code === 'KeyF') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.code === 'KeyC') {
        e.preventDefault();
        toggleSubtitles();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentTrack, tocando, subtitlesEnabled, shuffle, loop]);

  const verificarHelperComIp = async (ip) => {
    try {
      const resProxy = await fetch(`/api/status`, { signal: AbortSignal.timeout(3000) });
      if (resProxy.ok) {
        const d = await resProxy.json();
        if (d.status === 'online') {
          setHelperStatus('online');
          return;
        }
      }
    } catch {}

    if (!ip) { setHelperStatus('offline'); return; }
    try {
      const targetUrl = formatHelperUrl(ip, '/api/status');
      const res = await fetch(targetUrl, { signal: AbortSignal.timeout(3000) });
      const d = await res.json();
      setHelperStatus(d.status === 'online' ? 'online' : 'offline');
    } catch { setHelperStatus('offline'); }
  };

  const verificarHelper = (ip) => {
    const alvo = ip ?? helperIpRef.current;
    helperIpRef.current = alvo;
    setHelperIp(alvo);
    localStorage.setItem('helper_ip', alvo);
    verificarHelperComIp(alvo);
  };

  // ── Reprodução ──
  const tocarTrack = (track, novaFila = null) => {
    audioRef.current?.pause();
    videoRef.current?.pause();

    let finalTrack = { ...track };
    if (track.subtitleRaw) {
      const preferredLangs = ['pt-BR', 'pt', 'pt-orig', 'en'];
      let bestRaw = null;
      for (const lang of preferredLangs) {
        if (track.subtitleRaw[lang]) { bestRaw = track.subtitleRaw[lang]; break; }
      }
      if (!bestRaw) {
        const keys = Object.keys(track.subtitleRaw);
        if (keys.length > 0) bestRaw = track.subtitleRaw[keys[0]];
      }
      const cues = bestRaw ? parseVttCues(bestRaw) : [];
      setParsedSubCues(cues);

      const cleanLyrics = cues
        .filter(c => c.text && c.text.trim() !== '' && !isSpeakerLabel(c.text))
        .map(c => ({
          start: c.start,
          end: c.end,
          text: stripVttHtml(c.text)
        }));

      if (cleanLyrics.length > 0) {
        finalTrack.lyricsCues = cleanLyrics;
        finalTrack.lyrics = cleanLyrics.map(c => c.text).join('\n');
      }
    }

    const defaultMime = finalTrack.type === 'video' ? 'video/mp4' : 'audio/mp4';
    let blob;
    if (finalTrack.file instanceof Blob) {
      blob = (finalTrack.file.type && finalTrack.file.type !== 'application/octet-stream')
        ? finalTrack.file
        : new Blob([finalTrack.file], { type: defaultMime });
    } else {
      blob = new Blob([finalTrack.file], { type: defaultMime });
    }

    const url = URL.createObjectURL(blob);
    setTrackBlobUrl(url);

    if (novaFila && Array.isArray(novaFila)) {
      setFilaOriginal(novaFila);
      if (shuffle) {
        const restantes = novaFila.filter(t => t.id !== finalTrack.id).sort(() => Math.random() - 0.5);
        setFila([finalTrack, ...restantes]);
        setFilaIdx(0);
      } else {
        setFila(novaFila);
        const idx = novaFila.findIndex(t => t.id === finalTrack.id);
        setFilaIdx(idx >= 0 ? idx : 0);
      }
    } else if (fila.length === 0) {
      setFilaOriginal(tracks);
      setFila(tracks);
      const idx = tracks.findIndex(t => t.id === finalTrack.id);
      setFilaIdx(idx >= 0 ? idx : 0);
    }

    setCurrentTrack(finalTrack);
    setTocando(true);
    setCurrentTime(0);
    setTela('player');

    setTimeout(() => {
      const media = finalTrack.type === 'video' ? videoRef.current : audioRef.current;
      if (media) {
        media.volume = muted ? 0 : volume;
        media.play().catch(e => console.error('Erro ao dar play:', e));
      }
    }, 100);

    buscarLetraAutomatica(finalTrack);
  };

  const togglePlay = () => {
    if (!currentTrack) return;
    const media = currentTrack.type === 'video' ? videoRef.current : audioRef.current;
    if (!media) return;

    if (tocando) {
      media.pause();
      setTocando(false);
    } else {
      media.play().catch(e => console.error('Play error:', e));
      setTocando(true);
    }
  };

  const seekRelative = (seg) => {
    const media = currentTrack?.type === 'video' ? videoRef.current : audioRef.current;
    if (media) {
      media.currentTime = Math.max(0, Math.min(media.duration || 0, media.currentTime + seg));
    }
  };

  const irParaProximo = () => {
    if (loop && currentTrack) {
      const media = currentTrack.type === 'video' ? videoRef.current : audioRef.current;
      if (media) {
        media.currentTime = 0;
        media.play().catch(console.error);
        return;
      }
    }
    if (fila.length === 0) return;
    const proximoIdx = filaIdx + 1;
    if (proximoIdx < fila.length) {
      setFilaIdx(proximoIdx);
      tocarTrack(fila[proximoIdx]);
    } else {
      setTocando(false);
    }
  };

  const irParaAnterior = () => {
    if (fila.length === 0) return;
    const media = currentTrack?.type === 'video' ? videoRef.current : audioRef.current;
    if (media && media.currentTime > 3) {
      media.currentTime = 0;
      return;
    }
    const prevIdx = filaIdx - 1;
    if (prevIdx >= 0) {
      setFilaIdx(prevIdx);
      tocarTrack(fila[prevIdx]);
    } else {
      if (media) media.currentTime = 0;
    }
  };

  const toggleShuffle = () => {
    const next = !shuffle;
    setShuffle(next);
    if (next && currentTrack) {
      const restantes = filaOriginal.filter(t => t.id !== currentTrack.id).sort(() => Math.random() - 0.5);
      setFila([currentTrack, ...restantes]);
      setFilaIdx(0);
    } else if (currentTrack) {
      setFila(filaOriginal);
      setFilaIdx(filaOriginal.findIndex(t => t.id === currentTrack.id));
    }
  };

  const adicionarTocarASeguir = (track, e) => {
    if (e) e.stopPropagation();
    if (!currentTrack) {
      tocarTrack(track);
      return;
    }
    const idx = filaIdx >= 0 ? filaIdx : 0;
    const novaFila = [...fila];
    novaFila.splice(idx + 1, 0, track);
    setFila(novaFila);
    setFilaOriginal(novaFila);
    setImportMsg(`"${track.title}" adicionada para tocar a seguir.`);
    setTimeout(() => setImportMsg(''), 3000);
  };

  // Sync de volume
  useEffect(() => {
    const media = currentTrack?.type === 'video' ? videoRef.current : audioRef.current;
    if (media) media.volume = muted ? 0 : volume;
  }, [volume, muted, currentTrack]);

  const toggleMute = () => {
    if (muted) {
      setMuted(false);
      setVolume(prevVolume > 0 ? prevVolume : 0.8);
    } else {
      setPrevVolume(volume);
      setMuted(true);
    }
  };

  // ── Sincronização e Auto-scroll de Letras ──
  const obterIndiceAtivo = (cues, time) => {
    if (!cues || cues.length === 0) return -1;
    for (let i = cues.length - 1; i >= 0; i--) {
      if (time >= cues[i].start) return i;
    }
    return -1;
  };

  const activeLyricIdx = currentTrack?.lyricsCues ? obterIndiceAtivo(currentTrack.lyricsCues, currentTime) : -1;

  useEffect(() => {
    if (lyricLineAtiva.current && lyricsRef.current) {
      const container = lyricsRef.current;
      const el = lyricLineAtiva.current;
      const top = el.offsetTop - container.offsetTop - container.clientHeight / 2 + el.clientHeight / 2;
      container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
  }, [activeLyricIdx]);

  // ── Playlists ──
  const abrirCriarPlaylistModal = () => {
    setEditingPlaylist(null);
    setPlaylistNameInput('');
    setPlaylistDescInput('');
    setPlaylistCoverBlob(null);
    setPlaylistCoverPreview(null);
    setShowPlaylistModal(true);
  };

  const abrirEditarPlaylistModal = (pl, e) => {
    if (e) e.stopPropagation();
    setEditingPlaylist(pl);
    setPlaylistNameInput(pl.name);
    setPlaylistDescInput(pl.description || '');
    setPlaylistCoverBlob(pl.coverBlob || null);
    if (pl.coverBlob instanceof Blob) {
      setPlaylistCoverPreview(URL.createObjectURL(pl.coverBlob));
    } else {
      setPlaylistCoverPreview(null);
    }
    setShowPlaylistModal(true);
  };

  const handleCoverImageChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setPlaylistCoverBlob(file);
    setPlaylistCoverPreview(URL.createObjectURL(file));
  };

  const salvarPlaylistSubmit = async () => {
    if (!playlistNameInput.trim()) return;

    if (editingPlaylist) {
      const atualizada = {
        ...editingPlaylist,
        name: playlistNameInput.trim(),
        description: playlistDescInput.trim(),
        coverBlob: playlistCoverBlob
      };
      await salvarPlaylist(atualizada);
      if (selectedPlaylist?.id === editingPlaylist.id) setSelectedPlaylist(atualizada);
    } else {
      const nova = {
        id: gerarId(),
        name: playlistNameInput.trim(),
        description: playlistDescInput.trim(),
        coverBlob: playlistCoverBlob,
        isPinned: false,
        trackIds: [],
        createdAt: Date.now()
      };
      await salvarPlaylist(nova);
    }

    setShowPlaylistModal(false);
    carregarPlaylists();
  };

  const tocarPlaylistAleatoria = (pl, e) => {
    if (e) e.stopPropagation();
    const faixasPl = tracks.filter(t => pl.trackIds.includes(t.id));
    if (faixasPl.length === 0) return;
    const embaralhada = [...faixasPl].sort(() => Math.random() - 0.5);
    tocarTrack(embaralhada[0], embaralhada);
  };

  const adicionarTrackAPlaylist = async (playlistId, trackId) => {
    const pl = playlists.find(p => p.id === playlistId);
    if (!pl) return;
    if (!pl.trackIds.includes(trackId)) {
      const atualizada = { ...pl, trackIds: [...pl.trackIds, trackId] };
      await salvarPlaylist(atualizada);
      carregarPlaylists();
      if (selectedPlaylist?.id === playlistId) setSelectedPlaylist(atualizada);
    }
    setAddToPlaylistTrackId(null);
  };

  const removerTrackDaPlaylist = async (playlistId, trackId, e) => {
    if (e) e.stopPropagation();
    const pl = playlists.find(p => p.id === playlistId);
    if (!pl) return;
    const atualizada = { ...pl, trackIds: pl.trackIds.filter(id => id !== trackId) };
    await salvarPlaylist(atualizada);
    carregarPlaylists();
    if (selectedPlaylist?.id === playlistId) setSelectedPlaylist(atualizada);
  };

  const getPlaylistTotalDuration = (pl) => {
    if (!pl || !pl.trackIds || pl.trackIds.length === 0) return '0 min';
    const faixasPl = tracks.filter(t => pl.trackIds.includes(t.id));
    const totalSeg = faixasPl.reduce((acc, t) => acc + (t.duration || 0), 0);
    const horas = Math.floor(totalSeg / 3600);
    const mins = Math.round((totalSeg % 3600) / 60);
    if (horas > 0) return `${horas}h ${mins}min`;
    return `${mins} min`;
  };

  const formatHelperUrl = (ipOrUrl, endpoint) => {
    if (!ipOrUrl) return endpoint;
    let base = String(ipOrUrl).trim();
    if (!base) return endpoint;

    if (base.startsWith('http://') || base.startsWith('https://')) {
      base = base.replace(/\/+$/, '');
      return `${base}${endpoint}`;
    }

    if (base.includes(':')) {
      return `http://${base}${endpoint}`;
    }

    if (base.includes('trycloudflare.com') || base.includes('pages.dev')) {
      return `https://${base}${endpoint}`;
    }

    return `http://${base}:3001${endpoint}`;
  };

  const fetchApi = async (endpoint, options = {}) => {
    try {
      const res = await fetch(endpoint, options);
      if (res.ok) return res;
    } catch {}
    if (helperIp) {
      const targetUrl = formatHelperUrl(helperIp, endpoint);
      return await fetch(targetUrl, options);
    }
    throw new Error('Falha ao conectar com o PC Helper');
  };

  // ── Download YouTube (Suporte a Single, Múltiplos Links e Playlists) ──
  const iniciarDownload = async () => {
    if (!youtubeUrl || helperStatus !== 'online') return;
    const rawInput = youtubeUrl.trim();
    if (!rawInput) return;

    setImportMsg('Analisando links para download...');

    let urlsParaBaixar = [];

    if (rawInput.includes('list=')) {
      try {
        const res = await fetchApi('/api/parse-playlist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: rawInput })
        });
        if (res.ok) {
          const data = await res.json();
          if (data.urls && data.urls.length > 0) {
            urlsParaBaixar = data.urls;
          }
        }
      } catch (e) {
        console.error('Erro ao analisar playlist:', e);
      }
    }

    if (urlsParaBaixar.length === 0) {
      urlsParaBaixar = rawInput
        .split(/[\n,\s]+/)
        .map(u => u.trim())
        .filter(u => u.includes('youtube.com') || u.includes('youtu.be'));
    }

    if (urlsParaBaixar.length === 0) {
      setImportMsg('Nenhum link válido do YouTube encontrado.');
      return;
    }

    setYoutubeUrl('');
    setImportMsg(`Iniciando download em massa de ${urlsParaBaixar.length} mídia(s)...`);

    for (let idx = 0; idx < urlsParaBaixar.length; idx++) {
      const targetUrl = urlsParaBaixar[idx];
      setImportMsg(`Baixando mídia ${idx + 1} de ${urlsParaBaixar.length}...`);

      try {
        const res = await fetchApi('/api/download-start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: targetUrl, type: dlType }),
        });
        if (!res.ok) continue;
        const data = await res.json();
        if (data.jobId) {
          await new Promise(resolve => {
            let falhasConsecutivas = 0;
            const monitorInterval = setInterval(async () => {
              try {
                const sRes = await fetchApi(`/api/download-status?jobId=${data.jobId}`);
                if (!sRes || !sRes.ok) {
                  falhasConsecutivas++;
                  if (falhasConsecutivas > 10) {
                    clearInterval(monitorInterval);
                    resolve();
                  }
                  return;
                }

                falhasConsecutivas = 0;
                const job = await sRes.json();
                setDlJob(job);

                if (job.status === 'completed') {
                  clearInterval(monitorInterval);
                  const fileRes = await fetchApi(`/api/download-file?jobId=${data.jobId}`);
                  const rawBlob = await fileRes.blob();
                  const finalBlob = new Blob([rawBlob], { type: dlType === 'video' ? 'video/mp4' : 'audio/mp4' });

                  let thumbnailBlob = null;
                  if (job.hasThumbnail) {
                    try {
                      const thumbRes = await fetchApi(`/api/download-thumbnail?jobId=${data.jobId}`);
                      if (thumbRes.ok) thumbnailBlob = await thumbRes.blob();
                    } catch {}
                  }

                  const novaTrack = {
                    id: data.jobId,
                    title: job.title,
                    artist: getArtistName(job.artist),
                    duration: job.duration,
                    type: dlType,
                    file: finalBlob,
                    thumbnailBlob,
                    subtitleRaw: job.subtitleRaw || {},
                    lyrics: '',
                    lyricsCues: [],
                    addedAt: Date.now(),
                  };
                  await salvarMidia(novaTrack);
                  await carregarBiblioteca();
                  buscarLetraAutomatica(novaTrack);
                  resolve();
                } else if (job.status === 'failed') {
                  clearInterval(monitorInterval);
                  resolve();
                }
              } catch {
                falhasConsecutivas++;
                if (falhasConsecutivas > 10) {
                  clearInterval(monitorInterval);
                  resolve();
                }
              }
            }, 2000);
          });
        }
      } catch (e) {
        console.error('Erro ao baixar item:', e);
      }
    }

    setDlJob(null);
    setImportMsg('Download em massa concluído com sucesso!');
    setTimeout(() => setImportMsg(''), 4000);
  };

  const excluir = async (id, e) => {
    e.stopPropagation();
    if (!confirm('Excluir esta mídia da biblioteca?')) return;
    await excluirMidia(id);
    if (currentTrack?.id === id) {
      setCurrentTrack(null);
      setTrackBlobUrl(null);
      setTocando(false);
    }
    carregarBiblioteca();
  };

  // Filtros
  const tracksFiltradas = tracks.filter(t => {
    return busca === '' ||
      t.title.toLowerCase().includes(busca.toLowerCase()) ||
      getArtistName(t.artist).toLowerCase().includes(busca.toLowerCase());
  });

  const tracksSelectedPlaylist = selectedPlaylist
    ? tracks
        .filter(t => selectedPlaylist.trackIds.includes(t.id))
        .filter(t => {
          if (!playlistBusca) return true;
          return t.title.toLowerCase().includes(playlistBusca.toLowerCase()) ||
                 getArtistName(t.artist).toLowerCase().includes(playlistBusca.toLowerCase());
        })
    : [];

  const playlistsFixadas = playlists.filter(p => p.isPinned);
  const playlistsOutras = playlists.filter(p => !p.isPinned);

  return (
    <div className="pc-app-layout">
      {/* Elementos de áudio nativo */}
      <audio
        ref={audioRef}
        src={currentTrack?.type === 'audio' ? trackBlobUrl : undefined}
        onTimeUpdate={e => setCurrentTime(e.target.currentTime)}
        onLoadedMetadata={e => setDuration(e.target.duration)}
        onEnded={irParaProximo}
      />

      {/* SIDEBAR ESQUERDA — NAVEGAÇÃO E PLAYLISTS */}
      <aside className="pc-sidebar">
        <div className="pc-brand">
          <div className="pc-brand-icon">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z"/>
            </svg>
          </div>
          <span className="pc-brand-title">Antigravity Player</span>
        </div>

        <nav className="pc-nav-section">
          <button
            className={`pc-nav-item ${tela === 'biblioteca' ? 'active' : ''}`}
            onClick={() => setTela('biblioteca')}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
              <path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/>
            </svg>
            <span>Biblioteca</span>
          </button>

          <button
            className={`pc-nav-item ${tela === 'player' ? 'active' : ''}`}
            onClick={() => setTela('player')}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z"/>
            </svg>
            <span>Em Foco / Player</span>
          </button>

          <button
            className={`pc-nav-item ${tela === 'importar' ? 'active' : ''}`}
            onClick={() => setTela('importar')}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
              <path d="M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM17 13l-5 5-5-5h3V9h4v4h3z"/>
            </svg>
            <span>Importar</span>
          </button>

          <button
            className={`pc-nav-item ${tela === 'ajustes' ? 'active' : ''}`}
            onClick={() => setTela('ajustes')}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
              <path d="M19.43 12.98c.04-.32.07-.64.07-.98s-.03-.66-.07-.98l2.11-1.65c.19-.15.24-.42.12-.64l-2-3.46c-.12-.22-.39-.3-.61-.22l-2.49 1c-.52-.4-1.08-.73-1.69-.98l-.38-2.65C14.46 2.18 14.25 2 14 2h-4c-.25 0-.46.18-.49.42l-.38 2.65c-.61.25-1.17.59-1.69.98l-2.49-1c-.23-.09-.49 0-.61.22l-2 3.46c-.13.22-.07.49.12.64l2.11 1.65c-.04.32-.07.65-.07.98s.03.66.07.98l-2.11 1.65c-.19.15-.24.42-.12.64l2 3.46c.12.22.39.3.61.22l2.49-1c.52.4 1.08.73 1.69.98l.38 2.65c.03.24.24.42.49.42h4c.25 0 .46-.18.49-.42l.38-2.65c.61-.25 1.17-.59 1.69-.98l2.49 1c.23.09.49 0 .61-.22l2-3.46c.12-.22.07-.49-.12-.64l-2.11-1.65zM12 15.5c-1.93 0-3.5-1.57-3.5-3.5s1.57-3.5 3.5-3.5 3.5 1.57 3.5 3.5-1.57 3.5-3.5 3.5z"/>
            </svg>
            <span>Conexão PC</span>
          </button>
        </nav>

        {/* SEÇÃO DE PLAYLISTS */}
        <div className="pc-playlists-header">
          <span>SUAS PLAYLISTS</span>
          <button className="btn-icon-small" onClick={abrirCriarPlaylistModal} title="Criar Playlist">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
              <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>
            </svg>
          </button>
        </div>

        <div className="pc-playlists-list">
          {playlistsFixadas.map(pl => (
            <div
              key={pl.id}
              className={`pc-playlist-item ${selectedPlaylist?.id === pl.id && tela === 'playlist' ? 'active' : ''}`}
              onClick={() => { setSelectedPlaylist(pl); setTela('playlist'); }}
            >
              <PlaylistThumbnail playlist={pl} size={32} />
              <span className="name">{pl.name}</span>
              <span className="count">{pl.trackIds.length}</span>
              <span className="pin">📌</span>
            </div>
          ))}

          {playlistsOutras.map(pl => (
            <div
              key={pl.id}
              className={`pc-playlist-item ${selectedPlaylist?.id === pl.id && tela === 'playlist' ? 'active' : ''}`}
              onClick={() => { setSelectedPlaylist(pl); setTela('playlist'); }}
            >
              <PlaylistThumbnail playlist={pl} size={32} />
              <span className="name">{pl.name}</span>
              <span className="count">{pl.trackIds.length}</span>
            </div>
          ))}

          {playlists.length === 0 && (
            <div className="empty-playlists-text">
              Nenhuma playlist criada.
            </div>
          )}
        </div>
      </aside>

      {/* ÁREA CENTRAL — BIBLIOTECA, PLAYER OU IMPORTAR */}
      <main className="pc-main-content">
        {/* Header Superior com Busca e Status */}
        <header className="pc-top-header">
          <div className="pc-search-box">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
              <path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/>
            </svg>
            <input
              type="text"
              placeholder="Buscar por título ou artista..."
              value={busca}
              onChange={e => setBusca(e.target.value)}
            />
          </div>

          <div className="pc-header-actions">
            <div className="helper-status-badge">
              <span className={`status-dot ${helperStatus === 'online' ? 'online' : ''}`} />
              <span>{helperStatus === 'online' ? 'PC Conectado' : 'PC Desconectado'}</span>
            </div>

            <button
              className="btn-icon"
              onClick={() => setShowRightQueue(prev => !prev)}
              title="Alternar Fila Lateral"
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <path d="M4 6h16v2H4zm0 5h16v2H4zm0 5h11v2H4z"/>
              </svg>
            </button>
          </div>
        </header>

        {/* CONTEÚDO PRINCIPAL DAS TELAS */}
        <div className="pc-stage-area">
          {/* ════ VIEW: BIBLIOTECA ════ */}
          {tela === 'biblioteca' && (
            <div className="pc-library-view">
              <div className="pc-view-header">
                <div>
                  <h1 className="pc-view-title">Sua Biblioteca</h1>
                  <p className="pc-view-subtitle">{tracksFiltradas.length} mídia(s) disponível(is) localmente</p>
                </div>
              </div>

              {tracksFiltradas.length === 0 ? (
                <div className="empty-state">
                  <svg viewBox="0 0 24 24" width="54" height="54" fill="currentColor">
                    <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
                  </svg>
                  <h3>Sua biblioteca está vazia</h3>
                  <p>Vá para a guia <strong>Importar</strong> para baixar vídeos e músicas do YouTube.</p>
                  <button className="btn-premium" style={{ marginTop: 14 }} onClick={() => setTela('importar')}>
                    Importar Mídia
                  </button>
                </div>
              ) : (
                <div className="pc-track-table">
                  <div className="table-header">
                    <span className="col-num">#</span>
                    <span className="col-title">TÍTULO</span>
                    <span className="col-artist">ARTISTA / CANAL</span>
                    <span className="col-duration">DURAÇÃO</span>
                    <span className="col-actions">AÇÕES</span>
                  </div>

                  {tracksFiltradas.map((track, idx) => (
                    <div
                      key={track.id}
                      className={`table-row ${currentTrack?.id === track.id ? 'playing' : ''}`}
                      onClick={() => tocarTrack(track, tracksFiltradas)}
                    >
                      <span className="col-num">{idx + 1}</span>
                      <div className="col-title">
                        <TrackThumbnail track={track} size={40} />
                        <div className="track-title-text">
                          <span className="main-title">{track.title}</span>
                        </div>
                      </div>
                      <span className="col-artist">{getArtistName(track.artist)}</span>
                      <span className="col-duration">{formatTime(track.duration)}</span>
                      <div className="col-actions" onClick={e => e.stopPropagation()}>
                        <div style={{ position: 'relative' }}>
                          <button
                            className="btn-action-icon"
                            title="Opções de mídia"
                            onClick={() => setAddToPlaylistTrackId(addToPlaylistTrackId === track.id ? null : track.id)}
                          >
                            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                              <path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/>
                            </svg>
                          </button>

                          {addToPlaylistTrackId === track.id && (
                            <div className="dropdown-menu">
                              <div className="dropdown-item" onClick={e => adicionarTocarASeguir(track, e)}>
                                ▶ Tocar a seguir
                              </div>
                              <div className="dropdown-title">Adicionar à playlist:</div>
                              {playlists.length === 0 ? (
                                <div className="dropdown-empty">Nenhuma playlist existente</div>
                              ) : (
                                playlists.map(pl => (
                                  <div
                                    key={pl.id}
                                    className="dropdown-item"
                                    onClick={() => adicionarTrackAPlaylist(pl.id, track.id)}
                                  >
                                    {pl.name}
                                  </div>
                                ))
                              )}
                            </div>
                          )}
                        </div>

                        <button
                          className="btn-action-icon delete"
                          title="Excluir mídia"
                          onClick={e => excluir(track.id, e)}
                        >
                          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                            <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>
                          </svg>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ════ VIEW: PLAYLIST SELECIONADA ════ */}
          {tela === 'playlist' && selectedPlaylist && (
            <div>
              <div className="pc-playlist-hero">
                <PlaylistThumbnail playlist={selectedPlaylist} size={110} />
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span className="hero-tag">PLAYLIST</span>
                    {selectedPlaylist.isPinned && <span className="pin-badge">📌 Fixada</span>}
                  </div>
                  <h1 className="hero-title">{selectedPlaylist.name}</h1>
                  {selectedPlaylist.description && (
                    <p className="hero-description">{selectedPlaylist.description}</p>
                  )}
                  <p className="hero-meta">{tracksSelectedPlaylist.length} faixa(s) • {getPlaylistTotalDuration(selectedPlaylist)}</p>

                  <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 16 }}>
                    {tracksSelectedPlaylist.length > 0 && (
                      <button
                        className="btn-ctrl-play-main"
                        style={{ width: 48, height: 48 }}
                        title="Tocar Playlist"
                        onClick={() => tocarTrack(tracksSelectedPlaylist[0], tracksSelectedPlaylist)}
                      >
                        <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
                          <path d="M8 5v14l11-7z"/>
                        </svg>
                      </button>
                    )}
                    <button
                      className="btn-secondary"
                      onClick={() => tocarPlaylistAleatoria(selectedPlaylist)}
                    >
                      🔀 Ordem Aleatória
                    </button>
                    <button
                      className="btn-secondary"
                      onClick={() => setMostrarPlaylistBusca(!mostrarPlaylistBusca)}
                    >
                      🔍 {mostrarPlaylistBusca ? 'Fechar Busca' : 'Buscar na Playlist'}
                    </button>
                    <button
                      className="btn-secondary"
                      onClick={e => abrirEditarPlaylistModal(selectedPlaylist, e)}
                    >
                      ✏️ Editar / Wallpaper
                    </button>
                  </div>
                </div>
              </div>

              {mostrarPlaylistBusca && (
                <div style={{ marginBottom: 16 }}>
                  <input
                    type="text"
                    className="input-premium"
                    placeholder="Filtrar músicas nesta playlist..."
                    value={playlistBusca}
                    onChange={e => setPlaylistBusca(e.target.value)}
                    autoFocus
                  />
                </div>
              )}

              {tracksSelectedPlaylist.length === 0 ? (
                <div className="empty-state">
                  <p>Nenhuma música encontrada nesta playlist.</p>
                </div>
              ) : (
                <div className="pc-track-table">
                  <div className="table-header">
                    <span className="col-num">#</span>
                    <span className="col-title">TÍTULO</span>
                    <span className="col-artist">ARTISTA / CANAL</span>
                    <span className="col-duration">DURAÇÃO</span>
                    <span className="col-actions">REMOVER</span>
                  </div>

                  {tracksSelectedPlaylist.map((track, idx) => (
                    <div
                      key={track.id}
                      draggable
                      onDragStart={e => e.dataTransfer.setData('text/plain', idx)}
                      onDragOver={e => e.preventDefault()}
                      onDrop={async e => {
                        e.preventDefault();
                        const fromIdx = parseInt(e.dataTransfer.getData('text/plain'), 10);
                        if (isNaN(fromIdx) || fromIdx === idx) return;
                        const newTrackIds = [...selectedPlaylist.trackIds];
                        const [moved] = newTrackIds.splice(fromIdx, 1);
                        newTrackIds.splice(idx, 0, moved);
                        const atualizada = { ...selectedPlaylist, trackIds: newTrackIds };
                        await salvarPlaylist(atualizada);
                        setSelectedPlaylist(atualizada);
                        carregarPlaylists();
                      }}
                      className={`table-row ${currentTrack?.id === track.id ? 'playing' : ''}`}
                      onClick={() => tocarTrack(track, tracksSelectedPlaylist)}
                    >
                      <span className="col-num">{idx + 1}</span>
                      <div className="col-title">
                        <TrackThumbnail track={track} size={40} />
                        <div className="track-title-text">
                          <span className="main-title">{track.title}</span>
                        </div>
                      </div>
                      <span className="col-artist">{getArtistName(track.artist)}</span>
                      <span className="col-duration">{formatTime(track.duration)}</span>
                      <div className="col-actions" onClick={e => e.stopPropagation()}>
                        <button
                          className="btn-action-icon delete"
                          title="Remover da playlist"
                          onClick={e => removerTrackDaPlaylist(selectedPlaylist.id, track.id, e)}
                        >
                          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                            <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>
                          </svg>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ════ VIEW: PLAYER EM FOCO ════ */}
          <div className="pc-player-view" style={{ display: tela === 'player' ? 'flex' : 'none' }}>
            {!currentTrack ? (
              <div className="empty-state">
                <svg viewBox="0 0 24 24" width="60" height="60" fill="currentColor">
                  <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z"/>
                </svg>
                <h3>Nenhuma mídia selecionada</h3>
                <p>Escolha uma música ou vídeo na Biblioteca.</p>
              </div>
            ) : (
              <div className={`pc-player-layout ${showLyrics ? 'with-lyrics' : 'full-video'}`}>
                {/* Lado Esquerdo: Mídia (Vídeo com header, personagem e legenda transparente) */}
                <div className="pc-media-stage" ref={mediaStageRef}>
                  {currentTrack.type === 'video' ? (
                    <div className="persistent-video-container in-stage">
                      <div className="video-header-bar">
                        <span className="video-header-title">
                          {getVideoHeaderTitle(currentTrack.title, getArtistName(currentTrack.artist))}
                        </span>
                      </div>

                      {subtitlesEnabled && activeCueSpeaker && (
                        <div className="video-speaker-tag">
                          {activeCueSpeaker}
                        </div>
                      )}

                      <video
                        ref={videoRef}
                        src={trackBlobUrl}
                        className="video-element-pc"
                        onTimeUpdate={e => {
                          const t = e.target.currentTime;
                          setCurrentTime(t);
                          if (parsedSubCues.length > 0 && subtitlesEnabled) {
                            const cue = parsedSubCues.find(c => t >= c.start && t < c.end);
                            if (cue) {
                              if (cue.speaker) {
                                setActiveCueSpeaker(cue.speaker);
                              }
                              if (cue.text) {
                                const displayText = cue.htmlText && cue.htmlText !== cue.text
                                  ? cue.htmlText
                                  : cue.text;
                                setActiveCueText(displayText);
                              } else {
                                setActiveCueText('');
                              }
                            } else {
                              setActiveCueText('');
                              const lastSpeakerCue = parsedSubCues.filter(c => c.speaker && t >= c.start).pop();
                              if (lastSpeakerCue) {
                                setActiveCueSpeaker(lastSpeakerCue.speaker);
                              } else {
                                setActiveCueSpeaker('');
                              }
                            }
                          } else {
                            setActiveCueText('');
                            setActiveCueSpeaker('');
                          }
                        }}
                        onLoadedMetadata={e => setDuration(e.target.duration)}
                        onEnded={irParaProximo}
                        controls={false}
                        playsInline
                        preload="auto"
                      />

                      {!tocando && (
                        <div className="video-overlay-play" onClick={togglePlay}>
                          <div className="btn-control-play-large">
                            <svg viewBox="0 0 24 24" width="36" height="36" fill="currentColor">
                              <path d="M8 5v14l11-7z"/>
                            </svg>
                          </div>
                        </div>
                      )}

                      {subtitlesEnabled && activeCueText && (() => {
                        const displayHtml = vttToDisplayHtml(activeCueText);
                        const hasHtml = /<[^>]+>/.test(displayHtml);
                        return (
                          <div className="custom-sub-overlay">
                            {hasHtml ? (
                              <span className="custom-sub-text" dangerouslySetInnerHTML={{ __html: displayHtml }} />
                            ) : (
                              <span className="custom-sub-text">{stripVttHtml(activeCueText)}</span>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  ) : (
                    <div className="pc-audio-art-stage">
                      <TrackThumbnail track={currentTrack} size={240} className="large-art" />
                      <div className="song-details-large">
                        <h2>{currentTrack.title}</h2>
                        <p>{getArtistName(currentTrack.artist)}</p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Lado Direito: Letras da Música */}
                {showLyrics && (
                  <div className="pc-lyrics-stage">
                    <div className="lyrics-stage-header">
                      <h3>Letras Sincronizadas</h3>
                    </div>

                    <div className="lyrics-scroll-box" ref={lyricsRef}>
                      {currentTrack.lyricsCues?.length > 0 ? (
                        currentTrack.lyricsCues.map((cue, i) => (
                          <div
                            key={i}
                            ref={i === activeLyricIdx ? lyricLineAtiva : null}
                            className={`pc-lyric-line ${i === activeLyricIdx ? 'active' : ''}`}
                            onClick={() => {
                              const media = currentTrack.type === 'video' ? videoRef.current : audioRef.current;
                              if (media) media.currentTime = cue.start;
                            }}
                          >
                            {stripVttHtml(cue.text)}
                          </div>
                        ))
                      ) : (
                        <div className="lyrics-empty">
                          Nenhuma letra sincronizada disponível para esta mídia.
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ════ VIEW: IMPORTAR ════ */}
          {tela === 'importar' && (
            <div className="pc-import-view">
              <h1 className="pc-view-title">Importar Mídia em Massa / YouTube</h1>
              <p className="pc-view-subtitle">Baixe músicas ou vídeos do YouTube (insira um ou vários links por linha ou URL de Playlist).</p>

              {importMsg && (
                <div className="msg-banner">
                  {importMsg}
                </div>
              )}

              <div className="pc-card" style={{ maxWidth: 720 }}>
                <h2>📥 Importar Mídias em Massa do YouTube</h2>
                <p>Cole um ou vários links do YouTube (um por linha) ou a URL de uma Playlist inteira. O PC Helper baixará tudo em sequência com capas, artistas e legendas.</p>

                <textarea
                  className="input-premium"
                  style={{ minHeight: 120, fontFamily: 'monospace', fontSize: 13, resize: 'vertical', marginTop: 12 }}
                  placeholder="https://www.youtube.com/watch?v=...&#10;https://youtu.be/...&#10;https://www.youtube.com/playlist?list=..."
                  value={youtubeUrl}
                  onChange={e => setYoutubeUrl(e.target.value)}
                />

                <div className="radio-group" style={{ marginTop: 12 }}>
                  <label>
                    <input type="radio" name="dlType" value="video" checked={dlType === 'video'} onChange={() => setDlType('video')} />
                    <span>🎬 Vídeo + Legendas Originais do YouTube</span>
                  </label>
                  <label>
                    <input type="radio" name="dlType" value="audio" checked={dlType === 'audio'} onChange={() => setDlType('audio')} />
                    <span>🎵 Apenas Áudio (M4A)</span>
                  </label>
                </div>

                <button
                  className="btn-premium"
                  style={{ width: '100%', marginTop: 16, opacity: helperStatus === 'online' && youtubeUrl && !dlJob ? 1 : 0.5 }}
                  onClick={iniciarDownload}
                  disabled={helperStatus !== 'online' || !youtubeUrl || !!dlJob}
                >
                  {helperStatus !== 'online' ? '🔌 Servidor PC Desconectado' : 'Iniciar Download em Massa'}
                </button>

                {dlJob && (
                  <div className="dl-progress-box" style={{ marginTop: 16 }}>
                    <div className="dl-info">
                      <span className="dl-title">{dlJob.title}</span>
                      <span className="dl-pct">{dlJob.progress.toFixed(1)}%</span>
                    </div>
                    <div className="dl-bar">
                      <div className="dl-fill" style={{ width: `${dlJob.progress}%` }} />
                    </div>
                    <span className="dl-status">Status: {dlJob.status}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ════ VIEW: AJUSTES / CONEXÃO ════ */}
          {tela === 'ajustes' && (
            <div className="pc-settings-view">
              <h1 className="pc-view-title">Configurações de Conexão</h1>
              <p className="pc-view-subtitle">Ajuste a conexão com o servidor auxiliar de download.</p>

              <div className="pc-card" style={{ maxWidth: 600 }}>
                <h2>🔗 Servidor Auxiliar (PC Helper)</h2>
                <p>Insira o IP local do PC (ex: 192.168.15.20) ou a URL do Cloudflare Tunnel (ex: https://xxx.trycloudflare.com).</p>

                <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
                  <input
                    type="text"
                    className="input-premium"
                    value={helperIp}
                    onChange={e => { setHelperIp(e.target.value); localStorage.setItem('helper_ip', e.target.value); }}
                    placeholder="192.168.15.20 ou https://..."
                  />
                  <button className="btn-secondary" onClick={() => verificarHelper(helperIp)}>
                    Testar Conexão
                  </button>
                </div>

                <div className="helper-status-badge" style={{ marginTop: 14, width: 'fit-content' }}>
                  <span className={`status-dot ${helperStatus === 'online' ? 'online' : ''}`} />
                  <span>{helperStatus === 'online' ? 'Status: Online' : 'Status: Desconectado'}</span>
                </div>
              </div>
            </div>
          )}

        </div>
      </main>

      {/* SIDEBAR DIREITA — FILA ("A SEGUIR") */}
      {showRightQueue && (
        <aside className="pc-queue-sidebar">
          <div className="queue-header">
            <h3>A SEGUIR (FILA)</h3>
            <span className="queue-count">{Math.max(0, fila.length - filaIdx - 1)} faixas</span>
          </div>

          <div className="queue-list">
            {(() => {
              const upcoming = fila.slice(filaIdx + 1);
              if (upcoming.length === 0) {
                return <div className="queue-empty">Nenhuma música a seguir na fila.</div>;
              }
              return upcoming.map((track, i) => {
                const realIndex = filaIdx + 1 + i;
                return (
                  <div
                    key={`${track.id}-${realIndex}`}
                    className="queue-item"
                    onClick={() => { setFilaIdx(realIndex); tocarTrack(track); }}
                  >
                    <TrackThumbnail track={track} size={36} />
                    <div className="queue-item-info">
                      <span className="title">{track.title}</span>
                      <span className="artist">{getArtistName(track.artist)}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 2 }} onClick={e => e.stopPropagation()}>
                      <button
                        className="btn-icon-small"
                        title="Mover para Cima"
                        disabled={i === 0}
                        onClick={() => {
                          const newFila = [...fila];
                          const item = newFila.splice(realIndex, 1)[0];
                          newFila.splice(realIndex - 1, 0, item);
                          setFila(newFila);
                        }}
                      >
                        ▲
                      </button>
                      <button
                        className="btn-icon-small"
                        title="Mover para Baixo"
                        disabled={i === upcoming.length - 1}
                        onClick={() => {
                          const newFila = [...fila];
                          const item = newFila.splice(realIndex, 1)[0];
                          newFila.splice(realIndex + 1, 0, item);
                          setFila(newFila);
                        }}
                      >
                        ▼
                      </button>
                    </div>
                  </div>
                );
              });
            })()}
          </div>
        </aside>
      )}

      {/* BARRA FIXA DE PLAYER SUPERIOR / INFERIOR (DESKTOP PLAYER BAR) */}
      <footer className="pc-player-bar">
        {/* Esquerda: Artwork + Informações da Mídia */}
        <div
          className="player-bar-left"
          onClick={() => setTela('player')}
          style={{ cursor: 'pointer' }}
        >
          {currentTrack ? (
            <>
              <TrackThumbnail track={currentTrack} size={52} />
              <div className="player-bar-info">
                <span className="title">{currentTrack.title}</span>
                <span className="artist">{getArtistName(currentTrack.artist)}</span>
              </div>
              <button
                className={`btn-lyrics-spotify ${showLyrics && tela === 'player' ? 'active' : ''}`}
                onClick={e => {
                  e.stopPropagation();
                  if (tela !== 'player') setTela('player');
                  setShowLyrics(prev => !prev);
                }}
                title={showLyrics ? "Ocultar letras" : "Exibir letras"}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                  <path d="M12 3c-4.97 0-9 4.03-9 9s4.03 9 9 9c.83 0 1.5-.67 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-.99 0-.83.67-1.5 1.5-1.5H16c2.76 0 5-2.24 5-5 0-4.42-4.03-8-9-8zm-5.5 9c-.83 0-1.5-.67-1.5-1.5S5.67 9 6.5 9 8 9.67 8 10.5 7.33 12 6.5 12zm3-4C8.67 8 8 7.33 8 6.5S8.67 5 9.5 5s1.5.67 1.5 1.5S10.33 8 9.5 8zm5 0c-.83 0-1.5-.67-1.5-1.5S13.67 5 14.5 5s1.5.67 1.5 1.5S15.33 8 14.5 8zm3 4c-.83 0-1.5-.67-1.5-1.5S16.67 9 17.5 9s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z"/>
                </svg>
                <span>Letras</span>
              </button>
            </>
          ) : (
            <div className="player-bar-placeholder">Nenhuma mídia selecionada</div>
          )}
        </div>

        {/* Centro: Controles + Barra de Progresso */}
        <div className="player-bar-center">
          <div className="pc-controls-buttons">
            <button className={`btn-ctrl ${shuffle ? 'active' : ''}`} onClick={toggleShuffle} title="Embaralhar Fila">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                <path d="M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.45 20 9.5V4h-5.5zm.73 7.27l1.41-1.41 3.13 3.13L20 11.5V17h-5.5l2.04-2.04-3.31-3.29z"/>
              </svg>
            </button>

            <button className="btn-ctrl" onClick={irParaAnterior} title="Anterior">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
                <path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/>
              </svg>
            </button>

            <button className="btn-ctrl-play-main" onClick={togglePlay} title={tocando ? "Pausar" : "Tocar"}>
              {tocando ? (
                <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
                  <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
                  <path d="M8 5v14l11-7z"/>
                </svg>
              )}
            </button>

            <button className="btn-ctrl" onClick={irParaProximo} title="Próximo">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
                <path d="m6 18 8.5-6L6 6v12zM16 6v12h2V6h-2z"/>
              </svg>
            </button>

            <button className={`btn-ctrl ${loop ? 'active' : ''}`} onClick={() => setLoop(l => !l)} title={loop ? "Repetir: Ativado" : "Repetir: Desativado"}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                <path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"/>
              </svg>
            </button>
          </div>

          <div className="pc-progress-row">
            <span className="time">{formatTime(currentTime)}</span>
            <input
              type="range"
              className="pc-slider"
              min={0}
              max={duration || 100}
              value={currentTime}
              onChange={e => {
                const media = currentTrack?.type === 'video' ? videoRef.current : audioRef.current;
                if (media) media.currentTime = parseFloat(e.target.value);
              }}
            />
            <span className="time">{formatTime(duration)}</span>
          </div>
        </div>

        {/* Direita: Volume, Fullscreen, Legendas */}
        <div className="player-bar-right">
          <button className={`btn-ctrl ${subtitlesEnabled ? 'active' : ''}`} onClick={toggleSubtitles} title="Legendas (C)">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
              <path d="M19 4H5c-1.11 0-2 .9-2 2v12c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm-8 7H9.5v-.5h-2v3h2V13H11v1c0 .55-.45 1-1 1H7c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1zm7 0h-1.5v-.5h-2v3h2V13H18v1c0 .55-.45 1-1 1h-3c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1z"/>
            </svg>
          </button>

          <button className={`btn-ctrl ${isFullscreen ? 'active' : ''}`} onClick={toggleFullscreen} title="Tela Cheia (F)">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
              <path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/>
            </svg>
          </button>

          <div className="volume-control-box">
            <button className="btn-ctrl" onClick={toggleMute}>
              {muted || volume === 0 ? (
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                  <path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/>
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                  <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>
                </svg>
              )}
            </button>
            <input
              type="range"
              className="volume-slider"
              min={0}
              max={1}
              step={0.01}
              value={muted ? 0 : volume}
              onChange={e => {
                setVolume(parseFloat(e.target.value));
                setMuted(false);
              }}
            />
          </div>
        </div>
      </footer>

      {/* MODAL: CRIAR / EDITAR PLAYLIST COM WALLPAPER */}
      {showPlaylistModal && (
        <div className="modal-overlay" onClick={() => setShowPlaylistModal(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <h2>{editingPlaylist ? 'Editar Playlist & Wallpaper' : 'Nova Playlist'}</h2>

            <div style={{ margin: '16px 0', textAlign: 'center' }}>
              <label style={{ cursor: 'pointer', display: 'inline-block' }}>
                {playlistCoverPreview ? (
                  <img src={playlistCoverPreview} alt="Wallpaper" style={{ width: 120, height: 120, borderRadius: 12, objectFit: 'cover', border: '2px solid var(--accent-purple)' }} />
                ) : (
                  <div style={{ width: 120, height: 120, borderRadius: 12, background: 'var(--accent-grad)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 12 }}>
                    <span>🖼️ Wallpaper</span>
                    <span style={{ fontSize: 10, opacity: 0.8 }}>Escolher Imagem</span>
                  </div>
                )}
                <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleCoverImageChange} />
              </label>
            </div>

            <input
              type="text"
              className="input-premium"
              placeholder="Nome da Playlist"
              value={playlistNameInput}
              onChange={e => setPlaylistNameInput(e.target.value)}
              style={{ marginBottom: 12 }}
            />

            <textarea
              className="input-premium"
              placeholder="Descrição (opcional)"
              value={playlistDescInput}
              onChange={e => setPlaylistDescInput(e.target.value)}
              style={{ minHeight: 80, resize: 'vertical' }}
            />

            <div style={{ display: 'flex', gap: 10, marginTop: 16, justifyContent: 'flex-end' }}>
              <button className="btn-secondary" onClick={() => setShowPlaylistModal(false)}>
                Cancelar
              </button>
              <button className="btn-premium" onClick={salvarPlaylistSubmit}>
                Salvar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
