import { GEAR_TICKET_FOILS, GEAR_EMBLEMS } from '../game/CampaignManager.js';
import { drawEmblem, houseBand } from './BandArt.js';
import { embedChallenge } from '../game/TicketPNG.js';

// Draw once on demand. The same canvas powers the preview and all PNG actions.
// Only bundled ENCORE art enters it, never the menu's selected album cover.
async function artwork(path) {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = './assets/' + path;
  await image.decode();
  return image;
}

export async function drawTicket(canvas, ticket) {
  const { venue, title, score, stars, mode, accuracy, maxStreak, setupText, code } = ticket;
  // The Mac bundle ships the Garage and Club stage plates as JPEGs.
  const photo = venue.id === 'garage' || venue.id === 'club' ? `stage-${venue.id}.jpg`
    : venue.id === 'arena' ? 'arena-backdrop.png' : `venue-${venue.id}.png`;
  const foil = GEAR_TICKET_FOILS.find(f => f.id === ticket.ticketFoil && f.cost);
  const [stage, crest] = await Promise.all([
    artwork(foil ? `ticket-foil-${foil.id}.jpg` : photo), artwork('logo-emblem.png'),
  ]);
  canvas.width = 1440;
  canvas.height = 800;
  const ctx = canvas.getContext('2d');
  const cream = '#fff4df', amber = foil?.color || '#ffc252', ink = '#211305';
  const face = '"Avenir Next Condensed", "Arial Narrow", sans-serif';
  function print(text, x, y, font, color, maxWidth, align = 'left') {
    ctx.fillStyle = color;
    ctx.font = font;
    ctx.textAlign = align;
    ctx.fillText(text, x, y, maxWidth);
  }

  if (foil) {
    // Keep the master border intact. Even a white highlight under the text
    // becomes at most #383838, giving the lightest inks room to breathe.
    ctx.drawImage(stage, 0, 0);
    ctx.fillStyle = 'rgba(0,0,0,.78)';
    ctx.fillRect(51, 44, 1338, 710);
  } else {
    // Let the stage lights show through the top half, then fade into the crowd.
    ctx.drawImage(stage, 0, 0, 1440, 810);
    const shade = ctx.createLinearGradient(0, 0, 0, 640);
    shade.addColorStop(0, '#100604b8');
    shade.addColorStop(.32, '#0a0503ce');
    shade.addColorStop(.56, '#0e0402ca');
    shade.addColorStop(1, '#090503');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, 1440, 640);
  }

  const band = ticket.bandName || houseBand;
  const emblem = GEAR_EMBLEMS.find(e => e.id === ticket.emblem);
  drawEmblem(ctx, ticket.emblem, 432, 101, 112, emblem?.color || amber);
  print(band, 500, 116, `italic 800 48px ${face}`, cream, 514);
  ctx.drawImage(crest, 58, 43, 294, 116);
  ctx.fillStyle = foil ? amber : '#7e110c';
  ctx.fillRect(1050, 66, 320, 70);
  print(mode.toUpperCase(), 1210, 117, `italic 800 44px ${face}`, foil ? ink : cream, 288, 'center');
  ctx.shadowColor = '#000';
  ctx.shadowBlur = 8;
  print(venue.name.toUpperCase(), 68, 222, `800 43px ${face}`, amber, 850);
  if (ticket.seal) {
    const { mark, name, color } = ticket.seal;
    print(mark + '  ' + name.toUpperCase(), 1368, 222, `800 36px ${face}`, color, 420, 'right');
  }
  if (title.length > 26) {
    const letters = Array.from(title.toUpperCase());
    const middle = Math.round(letters.length / 2);
    const space = letters.findIndex((ch, i) => ch === ' ' && Math.abs(i - middle) < 6);
    const split = space > 0 ? space : middle;
    print(letters.slice(0, split).join(''), 64, 288, `italic 900 62px ${face}`, cream, 1294);
    print(letters.slice(split).join('').trim(), 64, 354, `italic 900 62px ${face}`, cream, 1294);
  } else print(title.toUpperCase(), 58, 347, `italic 900 134px ${face}`, cream, 1294);
  print(setupText, 68, 408, '600 36px "Helvetica Neue", sans-serif', cream, 1300);
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#f7ce9d96';
  ctx.fillRect(68, 448, 1305, 2);

  const stats = [
    ['SCORE', score.toLocaleString(), 68, 410],
    ['STARS', '★'.repeat(stars) + '☆'.repeat(5 - stars), 524, 295],
    ['ACCURACY', accuracy.toFixed(1) + '%', 886, 210],
    ['MAX STREAK', String(maxStreak), 1176, 197],
  ];
  for (const [label, value, x, width] of stats) {
    print(label, x, 512, `700 34px ${face}`, '#eacead', width);
    const font = label === 'STARS' ? '58px sans-serif' : `italic 800 80px ${face}`;
    print(value, x, 594, font, x < 850 ? amber : cream, width);
  }

  // The challenge stays legible when a friend receives just the image.
  const stub = ctx.createLinearGradient(0, 0, 1440, 0);
  stub.addColorStop(0, '#ec9133');
  stub.addColorStop(.42, '#ffd785');
  stub.addColorStop(1, '#ffa942');
  ctx.fillStyle = foil ? amber : stub;
  if (foil) ctx.fillRect(68, 618, 1304, 118);
  else ctx.fillRect(0, 640, 1440, 160);
  if (foil) {
    ctx.save();
    ctx.translate(27, 618);
    ctx.scale(.96, .82);
    ctx.translate(0, -640);
  }
  ctx.fillStyle = ink;
  for (let x = foil ? 44 : 3; x < (foil ? 1392 : 1440); x += 22) ctx.fillRect(x, 640, 13, 5);
  if (!code) {
    print('ENCORE', 68, 746, `italic 900 88px ${face}`, ink, 432);
    print('ADMIT ONE', 1368, 742, `800 70px ${face}`, ink, 505, 'right');
  } else {
    print('BEAT MY SCORE', 68, 716, `italic 900 61px ${face}`, ink, 480);
    print('Open Challenge in Encore', 68, 761, `600 34px ${face}`, ink, 456);
    print(code, 568, 733, 'bold 58px Menlo, monospace', ink, 666);
    let x = 1260;
    for (const char of code) {
      const bar = 2 + (char.charCodeAt(0) % 3);
      ctx.fillRect(x, 676, bar, 88);
      x += bar + 2;
    }
  }

  if (foil) {
    ctx.restore();
    return;
  }
  // Two punch-outs at the perforated edge.
  ctx.globalCompositeOperation = 'destination-out';
  for (const edge of [0, 1440]) {
    ctx.beginPath();
    ctx.arc(edge, 642, 25, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
}

// Keep the printed short code easy to type. The PNG and link also carry
// the validated score checkpoints, when present.
export async function exportTicketPNG(canvas, ticket) {
  const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!png) throw new Error('Could not render ticket');
  const code = ticket.challengeCode || ticket.code;
  const blob = code ? new Blob([embedChallenge(new Uint8Array(await png.arrayBuffer()), code)], { type: 'image/png' }) : png;
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.readAsDataURL(blob);
  });
}
