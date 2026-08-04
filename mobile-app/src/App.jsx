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

// Evita duplicar o artista no header quando ele já está no título
function getVideoHeaderTitle(title, artistName) {
  if (!title) return '';
  if (!artistName) return title;
  const titleLower = title.toLowerCase();
  const artistLower = artistName.toLowerCase();
  // Verifica se o nome do artista já aparece no título (parcial ou total)
  if (titleLower.includes(artistLower)) return title;
  return `${title} — ${artistName}`;
}

function cleanSubText(text) {
  if (!text) return '';
  return text
    .replace(/^>>\s*/, '')
    .replace(/\[(canto|música|Música|applause|Applause|music|Music|risos|Risos)\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Remove todas as tags HTML e VTT (incluindo &lt; &gt; codificados), retornando apenas texto puro
function stripVttHtml(s) {
  if (!s) return '';
  let clean = String(s)
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ');

  // Loop para remover todas as tags HTML aninhadas
  let prev;
  do {
    prev = clean;
    clean = clean.replace(/<[^>]+>/g, '');
  } while (clean !== prev);

  return clean.replace(/\s+/g, ' ').trim();
}

// Converte tags de cor do YouTube (<c.colorXXXXXX> e <span style=...>) para HTML de exibição
function vttToDisplayHtml(s) {
  if (!s) return '';
  let unescaped = String(s)
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ');

  return unescaped
    .replace(/<c\.color([A-Fa-f0-9]{6})>/gi, '<span style="color:#$1">')
    .replace(/<\/c>/gi, '</span>')
    .replace(/<c[^>]*>/gi, '')
    .replace(/<\/?b>/gi, '')
    .replace(/<\/?i>/gi, '');
}

// Verifica se uma string (já em texto puro, sem HTML) é um label de cantor/personagem
function isSpeakerLabel(str) {
  if (!str) return false;
  const s = stripVttHtml(str).trim();
  
  if (/[.!?]/.test(s)) return false;
  
  const lyricStopWords = /\b(que|para|pra|não|nao|com|sua|seu|como|se|me|te|eu|meu|minha|um|uma|do|da|dos|das|no|na|nos|nas|é|tô|to|tá|ta|vai|ser|mais|essa|esse|isso|aqui|você|voce|ele|ela|quem|onde|quando|por|bem|mas|já|ja|só|so|até|ate|ficar|ficando|irritad|fama|sangue|odeio|maldade|maldade|nunca|gostei)\b/i;
  if (lyricStopWords.test(s)) return false;

  if (/^\[[^\]]{2,35}\]$/.test(s)) return true;

  const matchDash = s.match(/^([A-Z\u00C0-\u00FF][a-zA-Z0-9\u00C0-\u00FF\s]{1,30})\s*-\s*([A-Z\u00C0-\u00FF][a-zA-Z0-9\u00C0-\u00FF\s]{1,30})$/);
  if (matchDash) return true;

  const matchColon = s.match(/^([A-Z\u00C0-\u00FF][a-zA-Z0-9\u00C0-\u00FF\s]{1,25}):$/);
  if (matchColon) return true;

  return false;
}

// Recebe linhas em texto puro + linhas em HTML e separa speaker de fala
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

// Parser de VTT com suporte a cores (htmlText) e texto puro (text) separados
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
          // Converte VTT color tags para HTML para exibição
          const htmlLine = vttToDisplayHtml(rawLine);
          // Texto puro para detecção de speaker e sidebar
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

  // Deduplicação de cues VTT (remove linhas sobrepostas do YouTube rolling captions)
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

function obterIndiceAtivo(cues, currentTime) {
  if (!cues || cues.length === 0) return -1;
  // Se o tempo atual é menor que o início da primeira linha de letra, retorna -1 (sem destaque na intro instrumental)
  if (currentTime < cues[0].start) return -1;

  let idx = -1;
  for (let i = 0; i < cues.length; i++) {
    if (currentTime >= cues[i].start) {
      idx = i;
    } else {
      break;
    }
  }
  return idx;
}

// Componente Thumbnail da Track
function TrackThumbnail({ track, size = 48, className = '' }) {
  const [thumbUrl, setThumbUrl] = useState(null);

  useEffect(() => {
    if (!track?.thumbnailBlob) {
      setThumbUrl(null);
      return;
    }
    let url;
    try {
      url = URL.createObjectURL(track.thumbnailBlob);
      setThumbUrl(url);
    } catch {
      setThumbUrl(null);
    }
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [track?.thumbnailBlob]);

  if (thumbUrl) {
    return (
      <img
        src={thumbUrl}
        alt={track.title}
        className={`track-thumb-img ${className}`}
        style={{ width: size, height: size, objectFit: 'cover', borderRadius: 8, flexShrink: 0 }}
      />
    );
  }

  return (
    <div
      className={`track-thumb-fallback ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: 8,
        background: 'linear-gradient(135deg, #3b82f6 0%, #8b5cf6 100%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#fff',
        flexShrink: 0
      }}
    >
      {track?.type === 'video' ? (
        <svg viewBox="0 0 24 24" width={size * 0.5} height={size * 0.5} fill="currentColor">
          <path d="M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z"/>
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" width={size * 0.5} height={size * 0.5} fill="currentColor">
          <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
        </svg>
      )}
    </div>
  );
}

// Componente Thumbnail da Playlist
function PlaylistThumbnail({ playlist, size = 48, className = '' }) {
  const [coverUrl, setCoverUrl] = useState(null);

  useEffect(() => {
    if (!playlist?.coverBlob) {
      setCoverUrl(null);
      return;
    }
    let url;
    try {
      url = URL.createObjectURL(playlist.coverBlob);
      setCoverUrl(url);
    } catch {
      setCoverUrl(null);
    }
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [playlist?.coverBlob]);

  if (coverUrl) {
    return (
      <img
        src={coverUrl}
        alt={playlist.name}
        className={`playlist-thumb-img ${className}`}
        style={{ width: size, height: size, objectFit: 'cover', borderRadius: 8, flexShrink: 0 }}
      />
    );
  }

  return (
    <div
      className={`playlist-thumb-fallback ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: 8,
        background: 'linear-gradient(135deg, #8b5cf6 0%, #06b6d4 100%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#fff',
        flexShrink: 0
      }}
    >
      <svg viewBox="0 0 24 24" width={size * 0.5} height={size * 0.5} fill="currentColor">
        <path d="M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z"/>
      </svg>
    </div>
  );
}

// ─────────────────────────────────────────────
// Componente Principal PC Desktop
// ─────────────────────────────────────────────
export default function App() {
  // Navegação
  const [tela, setTela] = useState('biblioteca'); // 'biblioteca' | 'playlist' | 'player' | 'importar' | 'ajustes'
  const [selectedPlaylist, setSelectedPlaylist] = useState(null);
  const [playlistBusca, setPlaylistBusca] = useState('');
  const [mostrarPlaylistBusca, setMostrarPlaylistBusca] = useState(false);

  // Playlists
  const [playlists, setPlaylists] = useState([]);
  const [showPlaylistModal, setShowPlaylistModal] = useState(false);
  const [editingPlaylist, setEditingPlaylist] = useState(null); // null para criar, playlist obj para editar
  const [playlistNameInput, setPlaylistNameInput] = useState('');
  const [playlistDescInput, setPlaylistDescInput] = useState('');
  const [playlistCoverBlob, setPlaylistCoverBlob] = useState(null);
  const [playlistCoverPreview, setPlaylistCoverPreview] = useState(null);

  // Dropdown e Menu 3 Pontos da Playlist
  const [activePlaylistMenuId, setActivePlaylistMenuId] = useState(null);
  const [addToPlaylistTrackId, setAddToPlaylistTrackId] = useState(null);

  // Biblioteca
  const [tracks, setTracks] = useState([]);
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState('todos');

  // Player
  const [currentTrack, setCurrentTrack] = useState(null);
  const [trackBlobUrl, setTrackBlobUrl] = useState(null);
  const [trackSubUrls, setTrackSubUrls] = useState([]);
  const [tocando, setTocando] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [muted, setMuted] = useState(false);
  const [prevVolume, setPrevVolume] = useState(0.8);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(true);
  const [playPauseAnim, setPlayPauseAnim] = useState(null);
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

  // Letras
  const [editandoLetras, setEditandoLetras] = useState(false);
  const [lyricsText, setLyricsText] = useState('');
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
    if (!localStorage.getItem('helper_ip')) {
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

      // Auto-migração e sanitização de dados salvos no IndexedDB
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
      // Ordenar fixadas no topo
      data.sort((a, b) => (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0));
      setPlaylists(data);
    } catch (e) { console.error('Erro playlists:', e); }
  };

  // ── Sincronização de Volume ──
  useEffect(() => {
    const media = currentTrack?.type === 'video' ? videoRef.current : audioRef.current;
    if (media) {
      media.volume = muted ? 0 : volume;
    }
  }, [volume, muted, currentTrack]);

  // ── Parse VTT para overlay de legenda customizado ──
  useEffect(() => {
    if (!currentTrack || !currentTrack.subtitleRaw) {
      setTrackSubUrls([]);
      setParsedSubCues([]);
      setActiveCueText('');
      setActiveCueSpeaker('');
      return;
    }
    const rawObj = currentTrack.subtitleRaw;
    // Prioridade: pt-BR > pt > en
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

    // Preenche as letras sincronizadas do painel lateral com a legenda VTT em português
    // APENAS LETRAS PURAS, SEM RÓTULOS DE CANTOR E SEM REPETIÇÕES
    if (cues.length > 0) {
      const cleanLyrics = cues
        .filter(c => c.text && c.text.trim() !== '' && !isSpeakerLabel(c.text))
        .map(c => ({
          start: c.start,
          end: c.end,
          text: stripVttHtml(c.text) // garante texto puro sem HTML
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

  const ativarLegendasNativas = () => {
    if (videoRef.current && videoRef.current.textTracks) {
      for (let i = 0; i < videoRef.current.textTracks.length; i++) {
        videoRef.current.textTracks[i].mode = subtitlesEnabled ? 'showing' : 'hidden';
      }
    }
  };

  const toggleSubtitles = () => {
    setSubtitlesEnabled(prev => {
      const next = !prev;
      if (videoRef.current && videoRef.current.textTracks) {
        for (let i = 0; i < videoRef.current.textTracks.length; i++) {
          videoRef.current.textTracks[i].mode = next ? 'showing' : 'hidden';
        }
      }
      return next;
    });
  };

  useEffect(() => {
    if (videoRef.current && trackSubUrls.length > 0) {
      const timer = setTimeout(() => ativarLegendasNativas(), 200);
      return () => clearTimeout(timer);
    }
  }, [trackSubUrls, trackBlobUrl, subtitlesEnabled]);

  const triggerPlayPauseAnim = (type) => {
    setPlayPauseAnim(type);
    setTimeout(() => setPlayPauseAnim(null), 600);
  };

  const seekRelative = (delta) => {
    if (!currentTrack) return;
    const media = currentTrack.type === 'video' ? videoRef.current : audioRef.current;
    if (!media) return;
    const dur = duration || media.duration || 0;
    const targetTime = Math.max(0, Math.min(dur, media.currentTime + delta));
    media.currentTime = targetTime;
    setCurrentTime(targetTime);
  };

  // Busca letras no Letras.mus.br — apenas para referência de texto; VTT sempre tem prioridade para lyricsCues
  const buscarLetraAutomatica = async (track) => {
    // Se o track já tem VTT (subtitleRaw com algum idioma), usa ele e ignora Letras.mus.br para lyricsCues
    if (!track || fetchingLyrics) return;
    const temVtt = track.subtitleRaw && Object.keys(track.subtitleRaw).some(k => track.subtitleRaw[k]);
    if (temVtt) return; // VTT disponível: não precisa do Letras.mus.br
    if (track.lyrics) return; // Já tem letra salva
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
            setLyricsText(data.lyrics);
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
        toggleShuffle();
      } else if (e.code === 'KeyL') {
        setLoop(l => !l);
      } else if (e.code === 'KeyM') {
        toggleMute();
      } else if (e.code === 'KeyF') {
        toggleFullscreen();
      } else if (e.code === 'KeyC') {
        toggleSubtitles();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentTrack, tocando, volume, muted, duration, shuffle, loop, subtitlesEnabled]);

  // ── Fullscreen Toggle Real ──
  const toggleFullscreen = () => {
    const target = videoRef.current || mediaStageRef.current || document.documentElement;
    if (!target) return;

    if (!document.fullscreenElement && !document.webkitFullscreenElement) {
      if (target.requestFullscreen) {
        target.requestFullscreen().catch(() => {
          document.documentElement.requestFullscreen();
        });
      } else if (target.webkitRequestFullscreen) {
        target.webkitRequestFullscreen();
      }
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen();
      } else if (document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    }
  };

  // ── Conexão PC Helper ──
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
      const res = await fetch(`http://${ip}:3001/api/status`, { signal: AbortSignal.timeout(3000) });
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
  // REQUISITO #2: Sempre que clicar em uma mídia para tocar, abra o player automaticamente (setTela('player'))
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
          text: stripVttHtml(c.text) // garante texto puro sem HTML
        }));

      if (cleanLyrics.length > 0) {
        finalTrack.lyricsCues = cleanLyrics;
        finalTrack.lyrics = cleanLyrics.map(c => c.text).join('\n');
      } else if (finalTrack.lyricsCues && finalTrack.lyricsCues.length > 0) {
        // Segurança: strip HTML de lyricsCues legados do IndexedDB
        finalTrack.lyricsCues = finalTrack.lyricsCues.map(c => ({
          ...c,
          text: stripVttHtml(c.text)
        }));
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
    setCurrentTrack(finalTrack);
    setLyricsText(finalTrack.lyrics || '');
    setTocando(false);
    setCurrentTime(0);
    setDuration(0);

    // Auto-open player view
    setTela('player');

    // Busca letra no Letras.mus.br se não houver letra cadastrada
    if (!finalTrack.lyrics) {
      buscarLetraAutomatica(finalTrack);
    }

    if (novaFila) {
      setFilaOriginal(novaFila);
      if (shuffle) {
        const embaralhada = [track, ...[...novaFila].filter(t => t.id !== track.id).sort(() => Math.random() - 0.5)];
        setFila(embaralhada);
        setFilaIdx(0);
      } else {
        setFila(novaFila);
        setFilaIdx(novaFila.findIndex(t => t.id === track.id));
      }
    }

    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: getArtistName(track.artist),
        artwork: [{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
      });
      navigator.mediaSession.setActionHandler('play', () => togglePlay());
      navigator.mediaSession.setActionHandler('pause', () => togglePlay());
      navigator.mediaSession.setActionHandler('previoustrack', irParaAnterior);
      navigator.mediaSession.setActionHandler('nexttrack', irParaProximo);
    }
  };

  useEffect(() => {
    if (!trackBlobUrl || !currentTrack) return;
    const media = currentTrack.type === 'video' ? videoRef.current : audioRef.current;
    if (!media) return;
    const t = setTimeout(() => {
      media.volume = muted ? 0 : volume;
      media.play()
        .then(() => {
          setTocando(true);
          if (currentTrack.type === 'video') ativarLegendasNativas();
        })
        .catch(e => console.error('Erro ao tocar:', e));
    }, 150);
    return () => clearTimeout(t);
  }, [trackBlobUrl]);

  const togglePlay = () => {
    if (!currentTrack) return;
    const media = currentTrack.type === 'video' ? videoRef.current : audioRef.current;
    if (!media) return;
    if (tocando) {
      media.pause();
      setTocando(false);
      triggerPlayPauseAnim('pause');
    } else {
      media.play().then(() => {
        setTocando(true);
        triggerPlayPauseAnim('play');
      }).catch(console.error);
    }
  };

  const irParaProximo = () => {
    if (fila.length === 0) return;
    let next = filaIdx + 1;
    if (next >= fila.length) { if (loop) next = 0; else return; }
    setFilaIdx(next);
    tocarTrack(fila[next]);
  };

  const irParaAnterior = () => {
    if (fila.length === 0) return;
    if (currentTime > 3) {
      const media = currentTrack?.type === 'video' ? videoRef.current : audioRef.current;
      if (media) { media.currentTime = 0; setCurrentTime(0); return; }
    }
    let prev = filaIdx - 1;
    if (prev < 0) { if (loop) prev = fila.length - 1; else prev = 0; }
    setFilaIdx(prev);
    tocarTrack(fila[prev]);
  };

  const toggleShuffle = () => {
    const next = !shuffle;
    setShuffle(next);
    if (next && currentTrack) {
      const embaralhada = [currentTrack, ...[...filaOriginal].filter(t => t.id !== currentTrack.id).sort(() => Math.random() - 0.5)];
      setFila(embaralhada);
      setFilaIdx(0);
    } else if (currentTrack) {
      setFila(filaOriginal);
      setFilaIdx(filaOriginal.findIndex(t => t.id === currentTrack.id));
    }
  };

  const handleSeek = (e) => {
    const t = parseFloat(e.target.value);
    setCurrentTime(t);
    const media = currentTrack?.type === 'video' ? videoRef.current : audioRef.current;
    if (media) media.currentTime = t;
  };

  const toggleMute = () => {
    if (muted) {
      setMuted(false);
      setVolume(prevVolume || 0.8);
    } else {
      setPrevVolume(volume);
      setMuted(true);
    }
  };

  const handleVolumeChange = (e) => {
    const val = parseFloat(e.target.value);
    setVolume(val);
    if (val > 0 && muted) setMuted(false);
  };

  // Letras auto-scroll
  const activeLyricIdx = currentTrack?.lyricsCues ? obterIndiceAtivo(currentTrack.lyricsCues, currentTime) : -1;
  useEffect(() => {
    if (lyricLineAtiva.current && lyricsRef.current) {
      const el = lyricLineAtiva.current;
      const container = lyricsRef.current;
      const target = el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2;
      container.scrollTo({ top: target, behavior: 'smooth' });
    }
  }, [activeLyricIdx]);

  const salvarLetras = async () => {
    if (!currentTrack) return;
    const dur = duration || currentTrack.duration || 120;
    const cues = autoSincronizarLetra(lyricsText, dur);
    const atualizada = { ...currentTrack, lyrics: lyricsText, lyricsCues: cues };
    try {
      await salvarMidia(atualizada);
      setCurrentTrack(atualizada);
      carregarBiblioteca();
      setEditandoLetras(false);
    } catch (e) { console.error(e); }
  };

  // ── REQUISITO #4: Gerenciamento de Playlists Customizáveis (Foto + Descrição) ──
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
    if (pl.coverBlob) {
      setPlaylistCoverPreview(URL.createObjectURL(pl.coverBlob));
    } else {
      setPlaylistCoverPreview(null);
    }
    setShowPlaylistModal(true);
    setActivePlaylistMenuId(null);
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

  // REQUISITO #5: Funções da Bandeja / Menu de 3 Pontos da Playlist
  const toggleFixarPlaylist = async (pl, e) => {
    if (e) e.stopPropagation();
    const atualizada = { ...pl, isPinned: !pl.isPinned };
    await salvarPlaylist(atualizada);
    carregarPlaylists();
    setActivePlaylistMenuId(null);
  };

  const tocarPlaylistAleatoria = (pl, e) => {
    if (e) e.stopPropagation();
    const faixasPl = tracks.filter(t => pl.trackIds.includes(t.id));
    if (faixasPl.length === 0) return;
    const embaralhada = [...faixasPl].sort(() => Math.random() - 0.5);
    tocarTrack(embaralhada[0], embaralhada);
    setActivePlaylistMenuId(null);
  };

  const deletarPlaylist = async (id, e) => {
    if (e) e.stopPropagation();
    if (!confirm('Excluir esta playlist?')) return;
    await excluirPlaylist(id);
    if (selectedPlaylist?.id === id) {
      setSelectedPlaylist(null);
      setTela('biblioteca');
    }
    carregarPlaylists();
    setActivePlaylistMenuId(null);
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
    e.stopPropagation();
    const pl = playlists.find(p => p.id === playlistId);
    if (!pl) return;
    const atualizada = { ...pl, trackIds: pl.trackIds.filter(id => id !== trackId) };
    await salvarPlaylist(atualizada);
    carregarPlaylists();
    if (selectedPlaylist?.id === playlistId) setSelectedPlaylist(atualizada);
  };

  // ── Importar Locais ──
  const importarArquivosLocais = async (e) => {
    const files = Array.from(e.target.files);
    if (!files.length) return;
    setImportMsg(`Processando ${files.length} arquivo(s)...`);
    for (const file of files) {
      const isVideo = file.type.startsWith('video/');
      const tempUrl = URL.createObjectURL(file);
      const dur = await new Promise(resolve => {
        const el = document.createElement(isVideo ? 'video' : 'audio');
        el.src = tempUrl;
        el.onloadedmetadata = () => { URL.revokeObjectURL(tempUrl); resolve(el.duration); };
        el.onerror = () => { URL.revokeObjectURL(tempUrl); resolve(0); };
      });
      await salvarMidia({
        id: gerarId(),
        title: file.name.replace(/\.[^/.]+$/, ''),
        artist: 'Arquivo Local',
        duration: dur,
        type: isVideo ? 'video' : 'audio',
        file,
        thumbnailBlob: null,
        subtitleRaw: {},
        lyrics: '',
        lyricsCues: [],
        addedAt: Date.now(),
      });
    }
    await carregarBiblioteca();
    setImportMsg('Arquivos importados!');
    setTimeout(() => setImportMsg(''), 4000);
    e.target.value = '';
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

  // ── Download YouTube ──
  // REQUISITO #6: Exibe o nome real do canal/artista retornado do YouTube
  const iniciarDownload = async () => {
    if (!youtubeUrl || helperStatus !== 'online') return;
    setImportMsg('Solicitando download ao PC...');
    try {
      const res = await fetchApi('/api/download-start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: youtubeUrl, type: dlType }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.jobId) {
        setYoutubeUrl('');
        monitorarJob(data.jobId);
      } else {
        setImportMsg('Falha ao iniciar download no PC.');
      }
    } catch (err) {
      console.error('Erro ao iniciar download:', err);
      setImportMsg('Erro de comunicação com o PC.');
    }
  };

  const monitorarJob = (jobId) => {
    setImportMsg('Baixando vídeo/áudio no PC...');
    let falhasConsecutivas = 0;

    const interval = setInterval(async () => {
      try {
        const res = await fetchApi(`/api/download-status?jobId=${jobId}`);
        if (!res || !res.ok) {
          falhasConsecutivas++;
          if (falhasConsecutivas > 10) {
            clearInterval(interval);
            setImportMsg('Perda de conexão com o PC Helper durante o download.');
            setDlJob(null);
          }
          return;
        }

        falhasConsecutivas = 0;
        const job = await res.json();
        setDlJob(job);

        if (job.status === 'completed') {
          clearInterval(interval);
          setImportMsg('Transferindo mídia e capa para o dispositivo...');

          const fileRes = await fetchApi(`/api/download-file?jobId=${jobId}`);
          const rawBlob = await fileRes.blob();
          const finalBlob = new Blob([rawBlob], { type: dlType === 'video' ? 'video/mp4' : 'audio/mp4' });

          let thumbnailBlob = null;
          if (job.hasThumbnail) {
            try {
              const thumbRes = await fetchApi(`/api/download-thumbnail?jobId=${jobId}`);
              if (thumbRes.ok) thumbnailBlob = await thumbRes.blob();
            } catch (e) { console.error('Thumbnail error:', e); }
          }

          const novaTrack = {
            id: jobId,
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
          setDlJob(null);
          await carregarBiblioteca();
          buscarLetraAutomatica(novaTrack);
          setImportMsg('Mídia salva na biblioteca com sucesso!');
          setTimeout(() => setImportMsg(''), 4000);
        } else if (job.status === 'failed') {
          clearInterval(interval);
          setImportMsg(`Falha: ${job.error || 'Erro no download pelo PC'}`);
          setTimeout(() => { setDlJob(null); setImportMsg(''); }, 6000);
        }
      } catch (e) {
        console.error('Erro no monitoramento:', e);
        falhasConsecutivas++;
        if (falhasConsecutivas > 10) {
          clearInterval(interval);
          setImportMsg('Perda de conexão contínua com o PC.');
          setDlJob(null);
        }
      }
    }, 2000);
  };

  const excluir = async (id, e) => {
    e.stopPropagation();
    if (!confirm('Excluir esta mídia da biblioteca?')) return;
    await excluirMidia(id);
    if (currentTrack?.id === id) { setCurrentTrack(null); setTocando(false); }
    carregarBiblioteca();
  };

  const tracksFiltradas = tracks.filter(t => {
    const q = busca.toLowerCase();
    const ok = t.title.toLowerCase().includes(q) || getArtistName(t.artist).toLowerCase().includes(q);
    if (filtro === 'audio') return ok && t.type === 'audio';
    if (filtro === 'video') return ok && t.type === 'video';
    return ok;
  });

  const tracksSelectedPlaylist = selectedPlaylist
    ? tracks
        .filter(t => selectedPlaylist.trackIds.includes(t.id))
        .filter(t => {
          if (!playlistBusca) return true;
          const q = playlistBusca.toLowerCase();
          return t.title.toLowerCase().includes(q) || getArtistName(t.artist).toLowerCase().includes(q);
        })
    : [];

  // ──────────────────────────────────────────
  // RENDER DESKTOP PC LAYOUT
  // ──────────────────────────────────────────
  return (
    <div className="pc-app-layout" onClick={() => { setActivePlaylistMenuId(null); setAddToPlaylistTrackId(null); }}>
      {/* Audio Element (Invisível) */}
      <audio
        ref={audioRef}
        src={currentTrack?.type === 'audio' ? trackBlobUrl : undefined}
        onTimeUpdate={e => setCurrentTime(e.target.currentTime)}
        onLoadedMetadata={e => setDuration(e.target.duration)}
        onEnded={irParaProximo}
      />



      {/* SIDEBAR ESQUERDA — NAVEGAÇÃO & PLAYLISTS */}
      <aside className="pc-sidebar">
        <div className="pc-brand">
          <div className="pc-brand-icon">
            <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z"/>
            </svg>
          </div>
          <span className="pc-brand-title">Antigravity Player</span>
        </div>

        <nav className="pc-nav-section">
          <button
            className={`pc-nav-item ${tela === 'biblioteca' && !selectedPlaylist ? 'active' : ''}`}
            onClick={() => { setTela('biblioteca'); setSelectedPlaylist(null); }}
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
              <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>
            </svg>
            <span>Importar</span>
          </button>

          <button
            className={`pc-nav-item ${tela === 'ajustes' ? 'active' : ''}`}
            onClick={() => setTela('ajustes')}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
            </svg>
            <span>Conexão PC</span>
          </button>
        </nav>

        {/* SEÇÃO PLAYLISTS CUSTOMIZÁVEIS */}
        <div className="pc-playlists-header">
          <span>SUAS PLAYLISTS</span>
          <button className="btn-icon-small" onClick={abrirCriarPlaylistModal} title="Criar Nova Playlist">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
              <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>
            </svg>
          </button>
        </div>

        <div className="pc-playlists-list">
          {playlists.length === 0 ? (
            <div style={{ padding: '12px 16px', fontSize: 12, color: 'var(--text-muted)' }}>
              Nenhuma playlist criada.
            </div>
          ) : (
            playlists.map(pl => (
              <div
                key={pl.id}
                className={`pc-playlist-item ${selectedPlaylist?.id === pl.id ? 'active' : ''}`}
                onClick={() => { setSelectedPlaylist(pl); setTela('playlist'); }}
              >
                <PlaylistThumbnail playlist={pl} size={28} />
                <div className="pc-playlist-item-text">
                  <span className="pc-playlist-name">{pl.name}</span>
                  {pl.isPinned && <span className="pin-indicator">📌</span>}
                </div>
                <span className="pc-playlist-count">{pl.trackIds.length}</span>

                {/* REQUISITO #5: Botão de 3 Pontos com Bandeja de Ações na Playlist */}
                <div style={{ position: 'relative' }} onClick={e => e.stopPropagation()}>
                  <button
                    className="btn-dots-subtle"
                    onClick={() => setActivePlaylistMenuId(activePlaylistMenuId === pl.id ? null : pl.id)}
                    title="Opções da playlist"
                  >
                    •••
                  </button>

                  {activePlaylistMenuId === pl.id && (
                    <div className="dropdown-menu playlist-tray">
                      <div className="dropdown-item" onClick={() => tocarPlaylistAleatoria(pl)}>
                        🔀 Tocar Aleatório
                      </div>
                      <div className="dropdown-item" onClick={e => toggleFixarPlaylist(pl, e)}>
                        📌 {pl.isPinned ? 'Desfixar do Topo' : 'Fixar no Topo'}
                      </div>
                      <div className="dropdown-item" onClick={e => abrirEditarPlaylistModal(pl, e)}>
                        ✏️ Editar Playlist
                      </div>
                      <div className="dropdown-item delete" onClick={e => deletarPlaylist(pl.id, e)}>
                        🗑️ Excluir Playlist
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </aside>

      {/* CONTEÚDO PRINCIPAL (CENTRO) */}
      <main className="pc-main-content">
        {/* HEADER TOP BAR */}
        <header className="pc-topbar">
          <div className="pc-search-box">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" style={{ opacity: 0.5 }}>
              <path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/>
            </svg>
            <input
              type="text"
              placeholder="Buscar por título ou artista..."
              value={busca}
              onChange={e => setBusca(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              className="helper-status-badge"
              onClick={() => verificarHelper(helperIp)}
              title="Clique para testar conexão com PC Helper"
            >
              <span className={`status-dot ${helperStatus === 'online' ? 'online' : ''}`} />
              <span>{helperStatus === 'online' ? 'PC Conectado' : 'PC Desconectado'}</span>
            </div>

            <button
              className="btn-icon"
              onClick={() => setShowRightQueue(!showRightQueue)}
              title="Alternar painel Fila a seguir"
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <path d="M4 10h12v2H4zm0-4h12v2H4zm0 8h8v2H4zm10 0v6l5-3z"/>
              </svg>
            </button>
          </div>
        </header>

        {/* ÁREA DE CONTEÚDO DEPENDENDO DA TELA */}
        <div className="pc-view-container">

          {/* ════ VIEW: BIBLIOTECA ════ */}
          {tela === 'biblioteca' && !selectedPlaylist && (
            <div>
              <div className="pc-view-header">
                <div>
                  <h1 className="pc-view-title">Sua Biblioteca</h1>
                  <p className="pc-view-subtitle">{tracksFiltradas.length} mídia(s) disponíveis localmente</p>
                </div>
                <div className="pc-filter-chips">
                  {['todos', 'audio', 'video'].map(f => (
                    <button
                      key={f}
                      className={`chip-btn ${filtro === f ? 'active' : ''}`}
                      onClick={() => setFiltro(f)}
                    >
                      {f === 'todos' ? 'Tudo' : f === 'audio' ? 'Músicas' : 'Vídeos'}
                    </button>
                  ))}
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
                          <span className="badge-type">{track.type === 'video' ? 'VÍDEO' : 'ÁUDIO'}</span>
                        </div>
                      </div>
                      {/* REQUISITO #6: Exibe o nome real do artista retornado do YouTube */}
                      <span className="col-artist">{getArtistName(track.artist)}</span>
                      <span className="col-duration">{formatTime(track.duration)}</span>
                      <div className="col-actions" onClick={e => e.stopPropagation()}>
                        <div style={{ position: 'relative' }}>
                          <button
                            className="btn-action-icon"
                            title="Adicionar à playlist"
                            onClick={() => setAddToPlaylistTrackId(addToPlaylistTrackId === track.id ? null : track.id)}
                          >
                            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                              <path d="M14 10H2v2h12v-2zm0-4H2v2h12V6zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zM2 16h8v-2H2v2z"/>
                            </svg>
                          </button>

                          {addToPlaylistTrackId === track.id && (
                            <div className="dropdown-menu">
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

          {/* ════ VIEW: PLAYLIST SELECIONADA (COM BANDEJA E BUSCA INLINE) ════ */}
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
                  <p className="hero-meta">{tracksSelectedPlaylist.length} faixa(s)</p>

                  <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
                    {tracksSelectedPlaylist.length > 0 && (
                      <button
                        className="btn-premium"
                        onClick={() => tocarTrack(tracksSelectedPlaylist[0], tracksSelectedPlaylist)}
                      >
                        ▶ Tocar Ordem Normal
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
                      ✏️ Editar Playlist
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
                      className={`table-row ${currentTrack?.id === track.id ? 'playing' : ''}`}
                      onClick={() => tocarTrack(track, tracksSelectedPlaylist)}
                    >
                      <span className="col-num">{idx + 1}</span>
                      <div className="col-title">
                        <TrackThumbnail track={track} size={40} />
                        <span className="main-title">{track.title}</span>
                      </div>
                      <span className="col-artist">{getArtistName(track.artist)}</span>
                      <span className="col-duration">{formatTime(track.duration)}</span>
                      <div className="col-actions" onClick={e => e.stopPropagation()}>
                        <button
                          className="btn-action-icon delete"
                          onClick={e => removerTrackDaPlaylist(selectedPlaylist.id, track.id, e)}
                          title="Remover da playlist"
                        >
                          &times;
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
                      {/* Header bar com Título — Artista no topo do vídeo (sem repetição do artista) */}
                      <div className="video-header-bar">
                        <span className="video-header-title">
                          {getVideoHeaderTitle(currentTrack.title, getArtistName(currentTrack.artist))}
                        </span>
                      </div>

                      {/* Personagem / Speaker Tag logo abaixo do header principal */}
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
                              // Speaker: sempre atualiza quando há um speaker no cue ativo
                              if (cue.speaker) {
                                setActiveCueSpeaker(cue.speaker);
                              }
                              // Texto de legenda: usar HTML se disponível (para cores), senão texto puro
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
                              // Mantém speaker até aparecer um cue sem speaker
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

                      {/* Overlay de Legenda Único, Centralizado e Transparente */}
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

                {/* Lado Direito: Letras da Música (Exibido apenas quando showLyrics é true) */}
                {showLyrics && (
                  <div className="pc-lyrics-stage">
                    <div className="lyrics-stage-header">
                      <h3>Letras Sincronizadas</h3>
                      {!editandoLetras ? (
                        <button className="btn-secondary-small" onClick={() => setEditandoLetras(true)}>
                          Editar
                        </button>
                      ) : (
                        <button className="btn-secondary-small" onClick={() => setEditandoLetras(false)}>
                          Cancelar
                        </button>
                      )}
                    </div>

                    {!editandoLetras ? (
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
                            Nenhuma letra cadastrada.<br/>
                            Clique em <strong>Editar</strong> para adicionar a letra.
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="lyrics-editor-box">
                        <textarea
                          value={lyricsText}
                          onChange={e => setLyricsText(e.target.value)}
                          placeholder="Cole a letra da música aqui..."
                        />
                        <button className="btn-premium" onClick={salvarLetras}>
                          Salvar e Sincronizar
                        </button>
                      </div>
                    )}
                  </div>
                )}
                </div>
              )}
            </div>

          {/* ════ VIEW: IMPORTAR ════ */}
          {tela === 'importar' && (
            <div className="pc-import-view">
              <h1 className="pc-view-title">Importar Mídia</h1>
              <p className="pc-view-subtitle">Baixe diretamente do YouTube com nome de artista oficial, legendas e thumbnails.</p>

              {importMsg && (
                <div className="msg-banner">
                  {importMsg}
                </div>
              )}

              <div className="import-grid">
                {/* Card Download YouTube */}
                <div className="pc-card">
                  <h2>📥 Baixar do YouTube</h2>
                  <p>Cole o link do YouTube. O PC Helper faz o download da melhor qualidade com capa, artista e legendas.</p>

                  <input
                    type="url"
                    className="input-premium"
                    placeholder="https://www.youtube.com/watch?v=..."
                    value={youtubeUrl}
                    onChange={e => setYoutubeUrl(e.target.value)}
                  />

                  <div className="radio-group">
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
                    style={{ width: '100%', marginTop: 12, opacity: helperStatus === 'online' && youtubeUrl && !dlJob ? 1 : 0.5 }}
                    onClick={iniciarDownload}
                    disabled={helperStatus !== 'online' || !youtubeUrl || !!dlJob}
                  >
                    {helperStatus !== 'online' ? '🔌 Servidor PC Desconectado' : 'Iniciar Download'}
                  </button>

                  {dlJob && (
                    <div className="dl-progress-box">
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

                {/* Card Arquivos Locais */}
                <div className="pc-card">
                  <h2>📂 Arquivos Locais</h2>
                  <p>Selecione arquivos de áudio (MP3, M4A, FLAC) ou vídeo (MP4) salvos no seu computador.</p>

                  <label className="btn-secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 20 }}>
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                      <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>
                    </svg>
                    Selecionar Arquivos do PC
                    <input type="file" accept="audio/*,video/*" multiple style={{ display: 'none' }} onChange={importarArquivosLocais} />
                  </label>
                </div>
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
                <p>Insira o IP ou hostname do computador para conectar o helper.</p>

                <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
                  <input
                    type="text"
                    className="input-premium"
                    value={helperIp}
                    onChange={e => { setHelperIp(e.target.value); localStorage.setItem('helper_ip', e.target.value); }}
                    placeholder="localhost ou IP local"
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
            <span className="queue-count">{fila.length} faixas</span>
          </div>

          <div className="queue-list">
            {fila.length === 0 ? (
              <div className="queue-empty">Fila de reprodução vazia.</div>
            ) : (
              fila.map((track, i) => (
                <div
                  key={`${track.id}-${i}`}
                  className={`queue-item ${i === filaIdx ? 'active' : ''}`}
                  onClick={() => { setFilaIdx(i); tocarTrack(track); }}
                >
                  <TrackThumbnail track={track} size={36} />
                  <div className="queue-item-info">
                    <span className="title">{track.title}</span>
                    {/* REQUISITO #6: Artista real retornado do YouTube */}
                    <span className="artist">{getArtistName(track.artist)}</span>
                  </div>
                  {i === filaIdx && (
                    <div className="playing-bars">
                      <span /><span /><span />
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </aside>
      )}

      {/* BARRA FIXA DE PLAYER SUPERIOR / INFERIOR (DESKTOP PLAYER BAR) */}
      <footer className="pc-player-bar">
        {/* Esquerda: Artwork + Informações da Mídia */}
        <div className="player-bar-left">
          {currentTrack ? (
            <>
              <TrackThumbnail track={currentTrack} size={52} />
              <div className="player-bar-info">
                <span className="title" onClick={() => setTela('player')}>{currentTrack.title}</span>
                <span className="artist">{getArtistName(currentTrack.artist)}</span>
              </div>
              {/* Botão Letras estilo Spotify */}
              <button
                className={`btn-lyrics-spotify ${showLyrics && tela === 'player' ? 'active' : ''}`}
                onClick={() => {
                  if (tela !== 'player') setTela('player');
                  setShowLyrics(prev => !prev);
                }}
                title={showLyrics ? "Ocultar letras (expandir vídeo)" : "Exibir letras da música"}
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
            <button className={`btn-ctrl ${shuffle ? 'active' : ''}`} onClick={toggleShuffle} title="Embaralhar">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                <path d="M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.45 20 9.5V4h-5.5zm.73 7.27l1.41-1.41 3.13 3.13L20 11.5V17h-5.5l2.04-2.04-3.31-3.29z"/>
              </svg>
            </button>

            <button className="btn-ctrl" onClick={irParaAnterior} title="Anterior">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
                <path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/>
              </svg>
            </button>

            <button className="btn-ctrl-play-main" onClick={togglePlay} title={tocando ? 'Pausar' : 'Tocar'}>
              {tocando ? (
                <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
                  <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" style={{ marginLeft: 2 }}>
                  <path d="M8 5v14l11-7z"/>
                </svg>
              )}
            </button>

            <button className="btn-ctrl" onClick={irParaProximo} title="Próximo">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
                <path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/>
              </svg>
            </button>

            <button className={`btn-ctrl ${loop ? 'active' : ''}`} onClick={() => setLoop(!loop)} title="Repetir">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                <path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"/>
              </svg>
            </button>
          </div>

          <div className="pc-progress-row">
            <span className="time">{formatTime(currentTime)}</span>
            <input
              type="range"
              min="0"
              max={duration || 100}
              value={currentTime}
              onChange={handleSeek}
              className="pc-slider"
              style={{
                background: `linear-gradient(to right, var(--accent-purple) 0%, var(--accent-cyan) ${duration ? (currentTime / duration) * 100 : 0}%, rgba(255,255,255,0.15) ${duration ? (currentTime / duration) * 100 : 0}%, rgba(255,255,255,0.15) 100%)`
              }}
            />
            <span className="time">{formatTime(duration)}</span>
          </div>
        </div>

        {/* Direita: Controle de Volume & Fullscreen */}
        <div className="player-bar-right">
          {/* Botão de Legendas CC */}
          <button
            className={`btn-ctrl ${subtitlesEnabled ? 'active' : ''}`}
            onClick={toggleSubtitles}
            title={subtitlesEnabled ? 'Desativar Legendas (Atalhos: C)' : 'Ativar Legendas (Atalhos: C)'}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
              <path d="M19 4H5c-1.11 0-2 .9-2 2v12c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm-8 7H9.5v-.5h-2v3h2V13H11v1c0 .55-.45 1-1 1H7c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1zm7 0h-1.5v-.5h-2v3h2V13H18v1c0 .55-.45 1-1 1h-3c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1z"/>
            </svg>
          </button>

          <button
            className={`btn-ctrl ${isFullscreen ? 'active' : ''}`}
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Sair da Tela Cheia (Atalhos: F)' : 'Entrar em Tela Cheia (Atalhos: F)'}
          >
            {isFullscreen ? (
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <path d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z"/>
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/>
              </svg>
            )}
          </button>

          {/* Controle de Volume */}
          <div className="volume-control-box">
            <button className="btn-ctrl" onClick={toggleMute} title={muted ? 'Desmutar' : 'Mutar'}>
              {muted || volume === 0 ? (
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                  <path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/>
                </svg>
              ) : volume < 0.5 ? (
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                  <path d="M18.5 12c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM5 9v6h4l5 5V4L9 9H5z"/>
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                  <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>
                </svg>
              )}
            </button>

            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={muted ? 0 : volume}
              onChange={handleVolumeChange}
              className="volume-slider"
              style={{
                background: `linear-gradient(to right, var(--accent-purple) 0%, var(--accent-cyan) ${(muted ? 0 : volume) * 100}%, rgba(255,255,255,0.15) ${(muted ? 0 : volume) * 100}%, rgba(255,255,255,0.15) 100%)`
              }}
            />
          </div>
        </div>
      </footer>

      {/* REQUISITO #4: MODAL DE CRIAR / EDITAR PLAYLIST CUSTOMIZÁVEL */}
      {showPlaylistModal && (
        <div className="pc-modal-backdrop" onClick={() => setShowPlaylistModal(false)}>
          <div className="pc-modal-content" onClick={e => e.stopPropagation()}>
            <h3>{editingPlaylist ? 'Editar Playlist' : 'Criar Nova Playlist'}</h3>

            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
              <label style={{ cursor: 'pointer', textAlign: 'center' }}>
                {playlistCoverPreview ? (
                  <img
                    src={playlistCoverPreview}
                    alt="Preview Capa"
                    style={{ width: 90, height: 90, borderRadius: 12, objectFit: 'cover', border: '2px solid var(--accent-purple)' }}
                  />
                ) : (
                  <div style={{ width: 90, height: 90, borderRadius: 12, background: 'var(--accent-grad)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 11, gap: 4 }}>
                    <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
                      <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>
                    </svg>
                    Adicionar Capa
                  </div>
                )}
                <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleCoverImageChange} />
              </label>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Clique para alterar foto da playlist</span>
            </div>

            <input
              type="text"
              className="input-premium"
              placeholder="Nome da Playlist"
              value={playlistNameInput}
              onChange={e => setPlaylistNameInput(e.target.value)}
              autoFocus
            />

            <textarea
              className="input-premium"
              placeholder="Descrição da Playlist (opcional)..."
              value={playlistDescInput}
              onChange={e => setPlaylistDescInput(e.target.value)}
              rows={3}
              style={{ resize: 'none' }}
            />

            <div className="modal-actions">
              <button className="btn-secondary" onClick={() => setShowPlaylistModal(false)}>Cancelar</button>
              <button className="btn-premium" onClick={salvarPlaylistSubmit}>Salvar</button>
            </div>
          </div>
        </div>
      )}

      {/* Overlay de Animação Clean Play/Pause */}
      {playPauseAnim && (
        <div className="play-pause-pulse-overlay">
          <div className="pulse-icon-box">
            {playPauseAnim === 'play' ? (
              <svg viewBox="0 0 24 24" width="56" height="56" fill="currentColor">
                <path d="M8 5v14l11-7z"/>
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" width="56" height="56" fill="currentColor">
                <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>
              </svg>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
