import assert from 'node:assert/strict';
import { mergeVttLyricsIntoTrack } from './lyricsUtils.js';

const vttLyrics = [
  { start: 0, end: 5, text: 'VTT line one' },
  { start: 5, end: 10, text: 'VTT line two' },
];

const userLyrics = [
  { start: 0, end: 5, text: 'My custom line' },
];

// First play: no saved lyrics → VTT applies
{
  const track = { id: '1', lyrics: '', lyricsCues: [], subtitleRaw: { pt: '...' } };
  const result = mergeVttLyricsIntoTrack(track, vttLyrics);
  assert.equal(result.lyrics, 'VTT line one\nVTT line two');
  assert.equal(result.lyricsCues.length, 2);
}

// Replay after user save → user lyrics preserved
{
  const track = {
    id: '1',
    lyrics: 'My custom line',
    lyricsCues: userLyrics,
    subtitleRaw: { pt: '...' },
  };
  const result = mergeVttLyricsIntoTrack(track, vttLyrics);
  assert.equal(result.lyrics, 'My custom line');
  assert.equal(result.lyricsCues[0].text, 'My custom line');
}

// Saved lyrics with HTML in cues get sanitized
{
  const track = {
    id: '1',
    lyrics: 'Clean text',
    lyricsCues: [{ start: 0, end: 5, text: '<b>Clean text</b>' }],
    subtitleRaw: { pt: '...' },
  };
  const result = mergeVttLyricsIntoTrack(track, vttLyrics);
  assert.equal(result.lyricsCues[0].text, 'Clean text');
}

console.log('lyricsUtils.test.js: all assertions passed');
