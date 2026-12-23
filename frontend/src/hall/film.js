// The picture on the hall's screen: a slow, looping scene painted in the film's own colours.
// It is drawn into a canvas that the 3D screen uses as its texture.

const WIDTH = 1024;
const HEIGHT = 436;

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mix(a, b, t) {
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(",")})`;
}

export function makeFilm(palette, title, kind = "film") {
  // Photographic backdrop for concerts, loaded once; the canvas falls back to the drawn scene until it arrives.
  let photo = null;
  if (kind === "concert") {
    const im = new Image();
    im.onload = () => (photo = im);
    im.src = `${import.meta.env.BASE_URL}art/${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.jpg`;
  }
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH * 2; // drawn at 2x so the picture and ticket stay sharp up close
  canvas.height = HEIGHT * 2;
  const ctx = canvas.getContext("2d");
  ctx.scale(2, 2);
  const [c0, c1, c2] = palette.map(rgb);

  const grain = document.createElement("canvas");
  grain.width = grain.height = 160;
  const g = grain.getContext("2d");
  const image = g.createImageData(160, 160);
  for (let i = 0; i < image.data.length; i += 4) {
    const v = Math.random() * 255;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
    image.data[i + 3] = 255;
  }
  g.putImageData(image, 0, 0);

  function ridge(t, layer) {
    const base = HEIGHT * (0.56 + layer * 0.095);
    const speed = 6 + layer * 9;
    const shade = mix(c0, c1, 0.15 + layer * 0.22);
    ctx.fillStyle = shade;
    ctx.beginPath();
    ctx.moveTo(0, HEIGHT);
    for (let x = 0; x <= WIDTH; x += 8) {
      const p = x + t * speed;
      const y =
        base +
        Math.sin(p * 0.006 + layer * 2) * 26 +
        Math.sin(p * 0.017 + layer) * 11 +
        Math.sin(p * 0.041 + layer * 5) * 4;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(WIDTH, HEIGHT);
    ctx.fill();
  }

  // A ticket projected on the screen, like the reel: it drops in over a dimmed picture.
  let ticket = null;
  function setTicket(next) {
    ticket = next ? { ...next, since: performance.now() } : null;
  }
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function drawTicket() {
    ctx.letterSpacing = "0px";
    const k = Math.min((performance.now() - ticket.since) / 900, 1);
    const e = 1 - Math.pow(1 - k, 3);
    ctx.fillStyle = `rgba(4,5,10,${0.62 * e})`;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const w = 640;
    const h = 250;
    const x = (WIDTH - w) / 2;
    const y = HEIGHT / 2 - h / 2 + (1 - e) * -120;
    ctx.save();
    ctx.globalAlpha = e;
    ctx.shadowColor = "rgba(0,0,0,0.6)";
    ctx.shadowBlur = 40;
    ctx.fillStyle = "#f3ead6";
    roundRect(x, y, w, h, 16);
    ctx.fill();
    ctx.shadowBlur = 0;
    // perforation
    const cut = x + w - 230;
    ctx.fillStyle = "rgba(4,5,10,0.9)";
    ctx.beginPath();
    ctx.arc(cut, y, 13, 0, Math.PI * 2);
    ctx.arc(cut, y + h, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(40,30,20,0.35)";
    ctx.setLineDash([6, 7]);
    ctx.beginPath();
    ctx.moveTo(cut, y + 18);
    ctx.lineTo(cut, y + h - 18);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#7a1428";
    ctx.textAlign = "left";
    ctx.font = '700 20px "Manrope Variable", sans-serif';
    ctx.fillText("PARDAA  ·  ADMIT ONE", x + 34, y + 46);
    ctx.fillStyle = "#1a1210";
    let size = 54;
    const name = ticket.title.toUpperCase();
    do {
      ctx.font = `800 ${size}px "Syne Variable", sans-serif`;
      size -= 2;
    } while (ctx.measureText(name).width > cut - x - 60 && size > 26);
    ctx.fillText(name, x + 34, y + 106);
    ctx.font = '700 19px "Manrope Variable", sans-serif';
    ctx.fillStyle = "#4a3a30";
    ctx.fillText(ticket.when, x + 34, y + 146);
    ctx.fillText(ticket.screen, x + 34, y + 176);
    ctx.fillStyle = "#b3243f";
    ctx.font = '800 44px "Syne Variable", sans-serif';
    ctx.fillText("SEAT " + ticket.seats, x + 34, y + 226);
    if (ticket.qr) ctx.drawImage(ticket.qr, cut + 28, y + 36, 174, 174);
    ctx.textAlign = "center";
    ctx.fillStyle = "#4a3a30";
    ctx.font = '700 14px "Manrope Variable", sans-serif';
    ctx.fillText("SCAN AT THE GATE", cut + 115, y + h - 14);
    ctx.restore();
  }

  // The artist's photograph on the LED wall: a slow push-in, a pulse on the beat, and the name on top.
  function drawPhoto(t, beat) {
    const zoom = 1.04 + 0.03 * Math.sin(t * 0.25);
    const ar = photo.width / photo.height;
    let dw = WIDTH * zoom, dh = dw / ar;
    if (dh < HEIGHT * zoom) { dh = HEIGHT * zoom; dw = dh * ar; }
    ctx.drawImage(photo, (WIDTH - dw) / 2 + Math.sin(t * 0.18) * 10, (HEIGHT - dh) * 0.4, dw, dh);
    ctx.fillStyle = `rgba(${c2.join(",")},${0.05 + beat * 0.12})`;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const shade = ctx.createLinearGradient(0, HEIGHT * 0.1, 0, HEIGHT);
    shade.addColorStop(0, "rgba(0,0,0,0)");
    shade.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "rgba(0,0,0,0.7)";
    ctx.shadowBlur = 18;
    let size = 84;
    do {
      ctx.font = `800 ${size}px "Syne Variable", sans-serif`;
      size -= 4;
    } while (ctx.measureText(title.toUpperCase()).width > WIDTH * 0.86 && size > 28);
    ctx.fillText(title.toUpperCase(), WIDTH / 2, HEIGHT * 0.8);
    ctx.shadowBlur = 0;
    ctx.font = '700 20px "Manrope Variable", sans-serif';
    ctx.letterSpacing = "6px";
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.fillText("LIVE AT NARENDRA MODI STADIUM", WIDTH / 2, HEIGHT * 0.8 + 34);
    ctx.letterSpacing = "0px";
    ctx.textAlign = "left";
  }

  // The LED wall behind the stage: laser fans, a pulsing waveform and the band in silhouette.
  function drawConcert(t) {
    const beat = (Math.sin(t * 4.2) * 0.5 + 0.5) ** 3;
    if (photo) return drawPhoto(t, beat);
    const bg = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    bg.addColorStop(0, mix(c0, [0, 0, 0], 0.35));
    bg.addColorStop(1, mix(c0, c1, 0.25 + beat * 0.2));
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 9; i++) {
      const a = -Math.PI / 2 + Math.sin(t * 0.7 + i * 0.9) * 0.9 + (i - 4) * 0.12;
      const x0 = WIDTH * (0.1 + (i / 8) * 0.8);
      const beam = ctx.createLinearGradient(x0, HEIGHT, x0 + Math.cos(a) * HEIGHT * 1.4, HEIGHT + Math.sin(a) * HEIGHT * 1.4);
      const col = i % 2 ? c1 : c2;
      beam.addColorStop(0, `rgba(${col.join(",")},0.55)`);
      beam.addColorStop(1, `rgba(${col.join(",")},0)`);
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(x0 - 10, HEIGHT);
      ctx.lineTo(x0 + Math.cos(a - 0.05) * HEIGHT * 1.6, HEIGHT + Math.sin(a - 0.05) * HEIGHT * 1.6);
      ctx.lineTo(x0 + Math.cos(a + 0.05) * HEIGHT * 1.6, HEIGHT + Math.sin(a + 0.05) * HEIGHT * 1.6);
      ctx.fill();
    }
    ctx.restore();
    // waveform
    ctx.lineWidth = 5;
    ctx.strokeStyle = mix(c2, [255, 255, 255], 0.3);
    ctx.beginPath();
    for (let x = 0; x <= WIDTH; x += 8) {
      const amp = 22 + beat * 38;
      const y = HEIGHT * 0.55 + Math.sin(x * 0.02 + t * 3) * amp * Math.sin(x * 0.004 + t);
      x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
    // the band
    ctx.fillStyle = "#06040a";
    ctx.fillRect(0, HEIGHT * 0.86, WIDTH, HEIGHT * 0.14);
    for (const [fx, h] of [[0.26, 1], [0.42, 0.9], [0.5, 1.15], [0.6, 0.9], [0.76, 1]]) {
      const x = WIDTH * fx;
      const sway = Math.sin(t * 2 + fx * 9) * 4;
      ctx.beginPath();
      ctx.ellipse(x + sway, HEIGHT * 0.86 - 70 * h, 13, 14, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(x - 17 + sway, HEIGHT * 0.86 - 56 * h, 34, 58 * h, 12);
      ctx.fill();
    }
    ctx.textAlign = "center";
    ctx.fillStyle = `rgba(255,255,255,${0.78 + beat * 0.22})`;
    ctx.shadowColor = `rgb(${c1.join(",")})`;
    ctx.shadowBlur = 24 + beat * 30;
    let size = 92;
    do {
      ctx.font = `800 ${size}px "Syne Variable", sans-serif`;
      size -= 4;
    } while (ctx.measureText(title.toUpperCase()).width > WIDTH * 0.84 && size > 30);
    ctx.fillText(title.toUpperCase(), WIDTH / 2, HEIGHT * 0.3);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ctx.font = '700 22px "Manrope Variable", sans-serif';
    ctx.letterSpacing = "6px";
    ctx.fillText("LIVE AT NARENDRA MODI STADIUM", WIDTH / 2, HEIGHT * 0.3 + 38);
    ctx.letterSpacing = "0px";
    ctx.textAlign = "left";
  }

  // A stadium scoreboard: both teams, a running score, the over and a LIVE tag.
  function drawMatch(t) {
    const [home, away] = title.split(/\s+vs\s+/i);
    ctx.fillStyle = mix(c0, [0, 0, 0], 0.2);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const band = ctx.createLinearGradient(0, 0, WIDTH, 0);
    band.addColorStop(0, `rgb(${c1.join(",")})`);
    band.addColorStop(0.5, mix(c1, c2, 0.5));
    band.addColorStop(1, `rgb(${c2.join(",")})`);
    ctx.fillStyle = band;
    ctx.fillRect(0, 0, WIDTH, 10);
    ctx.fillRect(0, HEIGHT - 10, WIDTH, 10);
    const ball = Math.floor(t * 0.6);
    const runs = 118 + Math.floor(ball * 1.7) % 60;
    const wk = 3 + Math.floor(ball / 40) % 4;
    const over = 14 + (Math.floor(ball / 6) % 5);
    const half = WIDTH / 2;
    ctx.textAlign = "center";
    const fit = (txt, w, size, weight = 800) => {
      let z = size;
      do ctx.font = `${weight} ${z--}px "Syne Variable", sans-serif`; while (ctx.measureText(txt).width > w && z > 18);
    };
    ctx.fillStyle = "#ffffff";
    fit((home || title).toUpperCase(), half - 80, 66);
    ctx.fillText((home || title).toUpperCase(), half / 2, HEIGHT * 0.3);
    fit((away || "").toUpperCase(), half - 80, 66);
    ctx.fillText((away || "").toUpperCase(), half + half / 2, HEIGHT * 0.3);
    ctx.fillStyle = `rgb(${c1.join(",")})`;
    ctx.fillRect(half / 2 - 60, HEIGHT * 0.3 + 14, 120, 6);
    ctx.fillStyle = `rgb(${c2.join(",")})`;
    ctx.fillRect(half + half / 2 - 60, HEIGHT * 0.3 + 14, 120, 6);
    ctx.fillStyle = "#ffffff";
    ctx.font = '800 112px "Syne Variable", sans-serif';
    ctx.fillText(`${runs}/${wk}`, half / 2, HEIGHT * 0.68);
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.font = '800 56px "Syne Variable", sans-serif';
    ctx.fillText("yet to bat", half + half / 2, HEIGHT * 0.66);
    ctx.font = '700 26px "Manrope Variable", sans-serif';
    ctx.letterSpacing = "4px";
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.fillText(`OVERS ${over}.${ball % 6}`, half / 2, HEIGHT * 0.84);
    ctx.fillText("NARENDRA MODI STADIUM", half + half / 2, HEIGHT * 0.84);
    ctx.letterSpacing = "0px";
    const live = 0.6 + 0.4 * Math.abs(Math.sin(t * 2));
    ctx.fillStyle = `rgba(229,72,60,${live})`;
    ctx.beginPath();
    ctx.roundRect(WIDTH - 140, 30, 100, 36, 8);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.font = '800 22px "Manrope Variable", sans-serif';
    ctx.fillText("LIVE", WIDTH - 90, 56);
    ctx.fillStyle = "rgba(255,255,255,0.25)";
    ctx.fillRect(half - 1, HEIGHT * 0.12, 2, HEIGHT * 0.8);
    ctx.textAlign = "left";
  }

  function draw(t) {
    if (kind === "match") return drawMatch(t);
    if (kind === "concert") return drawConcert(t);
    const sky = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    sky.addColorStop(0, mix(c0, [0, 0, 0], 0.25));
    sky.addColorStop(0.55, mix(c0, c1, 0.7));
    sky.addColorStop(1, mix(c1, c2, 0.35));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // The sun drifts and breathes.
    const sx = WIDTH * (0.5 + 0.18 * Math.sin(t * 0.09));
    const sy = HEIGHT * (0.46 + 0.03 * Math.sin(t * 0.21));
    const halo = ctx.createRadialGradient(sx, sy, 10, sx, sy, HEIGHT * 0.62);
    halo.addColorStop(0, `rgba(${c2.join(",")},0.75)`);
    halo.addColorStop(1, `rgba(${c2.join(",")},0)`);
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = mix(c2, [255, 255, 255], 0.25);
    ctx.beginPath();
    ctx.arc(sx, sy, HEIGHT * 0.095, 0, Math.PI * 2);
    ctx.fill();

    for (let layer = 0; layer < 4; layer++) ridge(t, layer);

    // A soft shaft of light crossing the picture.
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const shaft = ctx.createLinearGradient(0, 0, WIDTH, 0);
    const pos = ((t * 0.035) % 1.4) - 0.2;
    shaft.addColorStop(Math.max(0, pos - 0.12), "rgba(255,255,255,0)");
    shaft.addColorStop(Math.min(1, Math.max(0, pos)), "rgba(255,240,220,0.13)");
    shaft.addColorStop(Math.min(1, Math.max(0, pos + 0.12)), "rgba(255,255,255,0)");
    ctx.fillStyle = shaft;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.restore();

    // Film grain and a dark edge, like a projected picture.
    ctx.globalAlpha = 0.09;
    ctx.drawImage(grain, -Math.random() * 100, -Math.random() * 100, WIDTH + 100, HEIGHT + 100);
    ctx.globalAlpha = 1;
    const vignette = ctx.createRadialGradient(WIDTH / 2, HEIGHT / 2, HEIGHT * 0.4, WIDTH / 2, HEIGHT / 2, WIDTH * 0.62);
    vignette.addColorStop(0, "rgba(0,0,0,0)");
    vignette.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // The title fades in and out every twelve seconds.
    const cycle = t % 12;
    const fade = cycle < 1.5 ? cycle / 1.5 : cycle < 5 ? 1 : cycle < 6.5 ? (6.5 - cycle) / 1.5 : 0;
    if (fade > 0) {
      ctx.globalAlpha = fade * 0.95;
      ctx.fillStyle = "#fff6e8";
      ctx.textAlign = "center";
      ctx.font = '700 72px "Syne Variable", sans-serif';
      if ("letterSpacing" in ctx) ctx.letterSpacing = "10px";
      ctx.fillText(title.toUpperCase(), WIDTH / 2, HEIGHT * 0.86);
      ctx.globalAlpha = 1;
    }
  }

  const drawFilm = draw;
  function drawAll(t) {
    drawFilm(t);
    if (ticket) drawTicket();
  }
  drawAll(0);
  return { canvas, draw: drawAll, setTicket };
}
