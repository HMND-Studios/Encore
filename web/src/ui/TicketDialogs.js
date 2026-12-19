import { readChallenge, sampleTicket, setupLabel, ticketWithTitle } from '../game/ConcertTicket.js';
import { drawTicket, exportTicketPNG } from './TicketArt.js';
import { extractChallenge, MAX_TICKET_BYTES } from '../game/TicketPNG.js';

const responses = {
  copy: 'Ticket image copied.',
  text: 'Ticket text copied.',
  save: 'Ticket saved.',
  share: 'Ticket opened in the selected app.',
};

export class TicketDialogs {
  constructor(root, { onTicket, onChallenge, recentRivals }) {
    this.send = onTicket;
    this.sample = root.querySelector('#vaultTicket');
    this.preview = root.querySelector('#ticketOverlay');
    this.status = root.querySelector('#ticketStatus');
    this.code = root.querySelector('#ticketCode');
    this.canvas = root.querySelector('#ticketCanvas');
    this.fallback = root.querySelector('#ticketFallback');
    this.titleChoice = root.querySelector('#ticketTitleChoice');
    this.showTitle = root.querySelector('#ticketShowTitle');
    this.showTitle.onchange = () => this.show(ticketWithTitle(this.ticket, this.showTitle.checked));
    this.buttons = [...root.querySelectorAll('[data-ticket]')];
    for (const btn of this.buttons) btn.onclick = () => this.export(btn.dataset.ticket);
    root.querySelector('#ticketCloseBtn').onclick = () => this.close();

    this.challenge = root.querySelector('#challengeOverlay');
    const input = root.querySelector('#challengeInput');
    const summary = root.querySelector('#challengeSummary');
    const play = root.querySelector('#challengePlayBtn');
    let target;
    const update = () => {
      this.pendingImage = null;
      target = readChallenge(input.value);
      if (target) input.value = target.code.split('-P')[0];
      play.disabled = !target;
      summary.textContent = target
        ? `${target.title} · Beat ${target.score.toLocaleString()} points · ${target.checkpoints ? 'Recorded pace' : 'Estimated pace'}\n${setupLabel(target.rules)}`
        : /E1-[1-5]13\d{4}-/i.test(input.value) ? 'Medium Full Mix has changed. Ask for a new ticket.'
        : input.value ? 'Check the song, setup and score in your ticket code.'
          : 'Play the same song with the same rules in Free Play. Your Tour stays unchanged.';
    };
    input.oninput = update;
    const preview = code => {
      input.value = code;
      update();
    };
    const start = challenge => {
      this.close();
      onChallenge(challenge);
    };
    this.openChallenge = (code = '') => {
      preview(code);
      const list = root.querySelector('#recentRivals');
      list.replaceChildren();
      for (const rival of recentRivals()) {
        const challenge = readChallenge(rival.code);
        if (!challenge || rival.code !== challenge.code) continue;
        const row = document.createElement('button');
        row.type = 'button';
        const name = document.createElement('strong');
        name.textContent = challenge.title + ' · ' + challenge.score.toLocaleString();
        const setup = document.createElement('small');
        setup.textContent = setupLabel(challenge.rules);
        const delta = document.createElement('b');
        const gap = rival.bestScore - challenge.score;
        row.classList.toggle('won', gap > 0);
        delta.textContent = gap > 0 ? 'BEAT +' + gap.toLocaleString() : gap === 0 ? 'TIED'
          : rival.bestScore ? '−' + Math.abs(gap).toLocaleString() : 'PLAY';
        row.append(name, setup, delta);
        row.onclick = () => start(challenge);
        list.append(row);
      }
      root.querySelector('#rivalHistory').classList.toggle('hidden', !list.children.length);
      this.challenge.classList.remove('hidden');
    };
    root.querySelector('#openChallengeBtn').onclick = () => this.openChallenge();
    this.challenge.ondragover = event => {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    };
    this.challenge.ondrop = this.challenge.onpaste = async event => {
      const data = event.dataTransfer || event.clipboardData;
      const file = data.files[0] || [...data.items].find(item => item.kind === 'file')?.getAsFile();
      if (!file) {
        const text = data.getData('text/plain');
        if (event.type === 'drop' || readChallenge(text)) {
          event.preventDefault();
          preview(text.length <= 512 ? text : '');
        }
        return;
      }
      event.preventDefault();
      preview('');
      const token = this.pendingImage = {};
      summary.textContent = 'Reading ticket…';
      let code;
      try {
        if (file.size <= MAX_TICKET_BYTES) {
          const extracted = extractChallenge(new Uint8Array(await file.arrayBuffer()));
          // A valid chunk envelope still needs to contain decodable pixels.
          if (extracted) {
            const bitmap = await createImageBitmap(file);
            bitmap.close();
            code = extracted;
          }
        }
      } catch { /* A file may disappear between drop and read. */ }
      if (this.pendingImage !== token) return;
      if (code) preview(code);
      else summary.textContent = 'No valid House challenge found. Try the original PNG or type the printed code.';
    };
    root.querySelector('#challengeCloseBtn').onclick = () => this.close();
    root.querySelector('#challengeForm').onsubmit = e => {
      e.preventDefault();
      if (target) start(target);
    };
  }

  get active() {
    return [this.preview, this.challenge].find(el => !el.classList.contains('hidden'));
  }

  close() {
    this.pendingImage = null;
    this.preview.classList.add('hidden');
    this.challenge.classList.add('hidden');
    this.ticket = null;
  }

  async previewFoil(gear, venueId, label) {
    const ticket = sampleTicket(gear, venueId);
    const canvas = document.createElement('canvas');
    const caption = this.sample.querySelector('figcaption');
    this.pendingSample = canvas;
    try {
      await drawTicket(canvas, ticket);
      if (this.pendingSample !== canvas) return;
      canvas.setAttribute('aria-label', 'Sample ticket · ' + ticket.text);
      canvas.dataset.foil = gear.ticketFoil;
      this.sample.querySelector('canvas').replaceWith(canvas);
      caption.textContent = label + ' · Sample ticket';
    } catch {
      if (this.pendingSample !== canvas) return;
      this.sample.querySelector('canvas').replaceWith(canvas);
      caption.textContent = 'Ticket preview unavailable';
    }
  }

  async show(ticket) {
    if (!ticket) return;
    this.ticket = ticket;
    this.code.textContent = ticket.code || '';
    this.titleChoice.classList.toggle('hidden', !ticket.optionalTitle);
    this.showTitle.checked = ticket.title === ticket.optionalTitle;
    this.status.textContent = 'Printing your ticket…';
    // Each preview owns its pixels even when two image decodes overlap.
    const canvas = this.canvas.cloneNode(false);
    this.canvas.replaceWith(canvas);
    this.canvas = canvas;
    canvas.classList.remove('hidden');
    this.fallback.classList.add('hidden');
    canvas.setAttribute('aria-label', ticket.text);
    this.preview.classList.remove('hidden');
    for (const btn of this.buttons) btn.disabled = true;
    try {
      await drawTicket(canvas, ticket);
      if (this.canvas !== canvas) return;
      for (const btn of this.buttons) btn.disabled = false;
      this.status.textContent = ticket.code ? 'Send this code to challenge a friend offline.'
        : 'Only the details above will appear on the ticket.';
    } catch {
      if (this.canvas !== canvas) return;
      canvas.classList.add('hidden');
      this.fallback.textContent = ticket.text;
      this.fallback.classList.remove('hidden');
      for (const btn of this.buttons) btn.disabled = btn.dataset.ticket !== 'text';
      this.status.textContent = 'Image unavailable. You can still copy the ticket text.';
    }
  }

  async export(action) {
    const ticket = this.ticket;
    if (!ticket || this.busy) return;
    this.busy = true;
    try {
      const payload = { action, text: ticket.text };
      if (action !== 'text') payload.png = await exportTicketPNG(this.canvas, ticket);
      if (this.ticket !== ticket) return;
      const reply = await this.send(payload);
      if (this.ticket !== ticket) return;
      this.status.textContent = reply?.ok ? responses[action] : reply?.cancelled ? 'Cancelled.'
        : reply?.error || 'Could not export this ticket.';
    } catch {
      if (this.ticket === ticket) this.status.textContent = 'Could not export the ticket. Try again.';
    } finally {
      this.busy = false;
    }
  }
}
