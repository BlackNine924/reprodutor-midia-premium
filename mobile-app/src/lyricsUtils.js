function stripVttHtml(s) {
  if (!s) return '';
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Merges VTT-derived lyrics into a track without overwriting user-saved lyrics.
 * Non-empty `track.lyrics` in IndexedDB means the user explicitly saved via salvarLetras.
 */
export function mergeVttLyricsIntoTrack(track, cleanLyrics) {
  const hasUserSavedLyrics = Boolean(track.lyrics?.trim());

  if (cleanLyrics.length > 0 && !hasUserSavedLyrics) {
    return {
      ...track,
      lyricsCues: cleanLyrics,
      lyrics: cleanLyrics.map(c => c.text).join('\n'),
    };
  }

  if (track.lyricsCues?.length > 0) {
    return {
      ...track,
      lyricsCues: track.lyricsCues.map(c => ({
        ...c,
        text: stripVttHtml(c.text),
      })),
    };
  }

  return { ...track };
}
