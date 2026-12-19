export function durationLabel(seconds) {
  if (!(seconds > 0) || !Number.isFinite(seconds)) return '';
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

export function tempoLabel(bpm) {
  return Number.isFinite(bpm) && bpm > 0 ? Math.round(bpm) + ' BPM' : '';
}

// Metadata is supplied by the player's library. Insert it only as text.
export function renderSetlist(list, tracks, selectedId, bestScore, onSelect, onPlay) {
  const rows = document.createDocumentFragment();
  if (!tracks.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-hof';
    empty.textContent = 'No matching songs. Try another search or source.';
    rows.append(empty);
  }
  let selected;
  for (const [index, track] of tracks.entries()) {
    const row = document.createElement('button');
    row.className = 'track-card';
    row.innerHTML = `
      <span class="track-number"></span>
      <span class="track-meta"><span class="track-name"></span><span class="track-sub"></span></span>
      <span class="track-stats"><span class="track-bpm"></span><span class="track-dur"></span></span>`;
    const best = bestScore(track);
    row.title = [track.title, track.artist, track.shredRating && 'Shred ' + track.shredRating.toFixed(1)].filter(Boolean).join(' · ');
    row.querySelector('.track-number').textContent = String(index + 1).padStart(2, '0');
    row.querySelector('.track-name').textContent = track.title;
    row.querySelector('.track-sub').textContent = track.artist + (best ? ' · ' + best.stars + '★ ' + best.score.toLocaleString() : '');
    row.querySelector('.track-bpm').textContent = tempoLabel(track.bpm);
    row.querySelector('.track-dur').textContent = durationLabel(track.duration);
    const active = track.id === selectedId;
    row.setAttribute('aria-pressed', active);
    if (active) {
      row.classList.add('selected');
      selected = row;
    }
    row.onclick = () => {
      if (selected !== row) {
        selected?.classList.remove('selected');
        selected?.setAttribute('aria-pressed', 'false');
        selected = row;
        row.classList.add('selected');
        row.setAttribute('aria-pressed', 'true');
        onSelect(track.id);
        row.scrollIntoView({ block: 'nearest' });
      }
    };
    row.ondblclick = onPlay;
    rows.append(row);
  }
  list.replaceChildren(rows);
  selected?.scrollIntoView({ block: 'nearest' });
}
