/**
 * Pixel Pop — HD-2D Arena: Magical Land (Enchanted Crystal-Meadow)
 * Self-contained module registering window.PP_ARENAS.magic
 */
(function () {
  'use strict';

  // ── 4×4 Bayer ordered dithering matrix (values 0..15) ──────────────────
  const MAG_BAYER4 = [
    [ 0,  8,  2, 10],
    [12,  4, 14,  6],
    [ 3, 11,  1,  9],
    [15,  7, 13,  5]
  ];

  // Pedestal geometry constants — exact Sunlit Meadow footprint
  const MAG_PAD_SECTOR_CRAG = [
     0,  1,  1,  0, -1,  0,  1,  2,  1,  0,  0, -1,  0,  1,  1,  0,
     1,  2,  1,  0, -1, -1,  0,  1,  1,  0,  1,  2,  1,  0, -1,  0,
     0,  1,  2,  1,  0, -1,  0,  1,  1,  0,  0,  1,  2,  1,  0, -1,
     1,  1,  0, -1,  0,  1,  2,  1,  0,  0, -1,  0,  1,  1,  0,  0
  ];

  const MAG_PAD_BASE_CHIP = [
    0,0,0,0,0,0,0,0,0,0, 0,0,1,0,0,1,1,0,0,1,
    0,0,1,1,0,0,0,1,1,0, 0,1,0,0,1,1,0,0,1,0,
    0,1,1,0,0,1,0,0,1,1, 0,0,1,0,0,1,1,0,0,1,
    0,1,0,0,1,0,0,0,0,0, 0,0,0,0,0,0,0,0,0,0
  ];

  // ── Deterministic PRNG & noise helpers ─────────────────────────────────
  function MAG_clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function MAG_hexRgb(hex) {
    const clean = hex.charCodeAt(0) === 35 ? hex.slice(1) : hex;
    const n = parseInt(clean, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function MAG_rand(seed) {
    let s = seed | 0;
    return function () {
      s = (s + 0x6D2B79F5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function MAG_hash2(x, y) {
    let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
    h = (h ^ (h >>> 13)) | 0;
    h = Math.imul(h, 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  function MAG_smoothNoise(x, y) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = MAG_hash2(xi, yi);
    const b = MAG_hash2(xi + 1, yi);
    const c = MAG_hash2(xi, yi + 1);
    const d = MAG_hash2(xi + 1, yi + 1);
    return (a + (b - a) * u) + ((c - a) + (a - b - c + d) * u) * v;
  }

  function MAG_fbm(x, y) {
    return MAG_smoothNoise(x, y) * 0.56
      + MAG_smoothNoise(x * 2.03 + 11.7, y * 2.07 + 7.3) * 0.30
      + MAG_smoothNoise(x * 4.11 + 23.1, y * 4.05 + 19.8) * 0.14;
  }

  function MAG_setBufPx(data, w, h, x, y, rgb) {
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || ix >= w || iy < 0 || iy >= h) return;
    const i = (iy * w + ix) << 2;
    data[i] = rgb[0];
    data[i + 1] = rgb[1];
    data[i + 2] = rgb[2];
    data[i + 3] = 255;
  }

  function MAG_blendBufPx(data, w, h, x, y, rgb, alpha) {
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || ix >= w || iy < 0 || iy >= h) return;
    const a = MAG_clamp(alpha, 0, 1);
    const inv = 1 - a;
    const i = (iy * w + ix) << 2;
    data[i] = Math.round(data[i] * inv + rgb[0] * a);
    data[i + 1] = Math.round(data[i + 1] * inv + rgb[1] * a);
    data[i + 2] = Math.round(data[i + 2] * inv + rgb[2] * a);
    data[i + 3] = 255;
  }

  function MAG_px(ctx, w, h, x, y, col) {
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || ix >= w || iy < 0 || iy >= h) return;
    ctx.fillStyle = col;
    ctx.fillRect(ix, iy, 1, 1);
  }

  // ── Arcane Sanctuary Rune Circle (center floor) ────────────────────────
  function MAG_drawSanctuary(ctx, w, h, cx, cy, isPortrait) {
    const rx = Math.round(w * (isPortrait ? 0.145 : 0.112));
    const ry = Math.round(h * (isPortrait ? 0.088 : 0.116));
    const x0 = Math.max(0, Math.floor(cx - rx - 6));
    const x1 = Math.min(w - 1, Math.ceil(cx + rx + 6));
    const y0 = Math.max(0, Math.floor(cy - ry - 6));
    const y1 = Math.min(h - 1, Math.ceil(cy + ry + 6));

    // Soft dithered turquoise-amethyst sanctuary aura underneath marble ring
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x - cx) / (rx + 5);
        const dy = (y - cy) / (ry + 4);
        const d = Math.hypot(dx, dy);
        if (d <= 1.0 && d >= 0.72) {
          const b = MAG_BAYER4[y & 3][x & 3] / 16;
          const fade = (1.0 - d) / 0.28;
          if (fade > b * 0.9) {
            MAG_px(ctx, w, h, x, y, fade > 0.55 ? 'rgba(120,232,230,0.28)' : 'rgba(155,106,214,0.24)');
          }
        }
      }
    }

    // Carved pearl-marble & amethyst sanctuary slab ring
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        const d = Math.hypot(dx, dy);
        const b = MAG_BAYER4[y & 3][x & 3];
        const ang = Math.atan2(dy, dx);
        const normAng = (ang + Math.PI) / (Math.PI * 2);

        // Outer dark sel-out lip
        if (d > 0.96 && d <= 1.03) {
          MAG_px(ctx, w, h, x, y, dy > 0.1 ? '#1a0e36' : '#3a2966');
          continue;
        }
        // Main marble ring band
        if (d >= 0.78 && d <= 0.96) {
          const bevel = (dy < 0) ? 0.14 : -0.10;
          const seg = (normAng * 12) % 1;
          const isSeam = seg < 0.045 || seg > 0.955;
          if (isSeam) {
            MAG_px(ctx, w, h, x, y, '#4a3578');
          } else {
            const light = -dx * 0.35 - dy * 0.55 + bevel;
            let col;
            if (light > 0.28) col = b < 10 ? '#f5edff' : '#e6d8fb';
            else if (light > 0.02) col = b < 9 ? '#d4c2f2' : '#baa3e3';
            else if (light > -0.25) col = b < 8 ? '#9a82cc' : '#7a5eb0';
            else col = '#5a448c';
            MAG_px(ctx, w, h, x, y, col);
          }
          continue;
        }
        // Inner carved rune groove with aqua & gold inlays
        if (d >= 0.68 && d < 0.78) {
          const seg = (normAng * 16) % 1;
          const isRune = seg > 0.22 && seg < 0.78 && Math.abs(d - 0.73) < 0.028;
          if (isRune) {
            const idx = Math.floor(normAng * 16);
            MAG_px(ctx, w, h, x, y, (idx & 1) === 0 ? '#78f5ff' : '#ffcf75');
          } else {
            MAG_px(ctx, w, h, x, y, b < 8 ? '#3d286e' : '#2d1c57');
          }
          continue;
        }
        // Inner octagonal compass / star floor
        if (d < 0.68) {
          const star = Math.abs(Math.sin(ang * 4));
          const onStarRay = star < 0.14 && d > 0.18 && d < 0.65;
          const onInnerRing = Math.abs(d - 0.42) < 0.032;
          const onCore = d < 0.18;
          if (onCore) {
            MAG_px(ctx, w, h, x, y, d < 0.09 ? '#e8ffff' : (b < 9 ? '#78e8e6' : '#c894f5'));
          } else if (onInnerRing) {
            MAG_px(ctx, w, h, x, y, b < 10 ? '#f0e2ff' : '#78e8e6');
          } else if (onStarRay) {
            MAG_px(ctx, w, h, x, y, (d < 0.42) ? '#ffe894' : '#ff9ee8');
          } else {
            const tint = (b < 6) ? '#6d45ad' : (d < 0.42 ? '#5d3b9e' : '#4a2e85');
            if ((x + y) % 2 === 0 || d < 0.42) {
              MAG_px(ctx, w, h, x, y, tint);
            }
          }
        }
      }
    }

    // 4 cardinal glowing anchor gems on the outer sanctuary ring
    const gemCols = ['#78f5ff', '#ff8ae2', '#ffe875', '#78f5ff'];
    for (let i = 0; i < 4; i++) {
      const a = i * (Math.PI * 0.5) + Math.PI * 0.25;
      const gx = Math.round(cx + Math.cos(a) * rx * 0.87);
      const gy = Math.round(cy + Math.sin(a) * ry * 0.87);
      MAG_px(ctx, w, h, gx, gy - 1, '#1a0e36');
      MAG_px(ctx, w, h, gx - 1, gy, '#1a0e36');
      MAG_px(ctx, w, h, gx + 1, gy, '#1a0e36');
      MAG_px(ctx, w, h, gx, gy + 1, '#1a0e36');
      MAG_px(ctx, w, h, gx, gy, gemCols[i]);
      MAG_px(ctx, w, h, gx, gy - 1, '#fff6ff');
    }
  }

  // ── Faceted Giant Crystal Spire ────────────────────────────────────────
  function MAG_drawCrystalSpire(ctx, w, h, bx, by, cw, ch, lean, palette) {
    // Ground contact shadow (ellipse)
    const shRx = Math.max(5, Math.round(cw * 1.15));
    const shRy = Math.max(3, Math.round(cw * 0.42));
    for (let sy = -shRy; sy <= shRy; sy++) {
      for (let sx = -shRx; sx <= shRx; sx++) {
        const d = Math.hypot(sx / shRx, sy / shRy);
        if (d <= 1.0) {
          const b = MAG_BAYER4[(by + sy) & 3][(bx + sx) & 3] / 16;
          if ((1.0 - d) * 1.35 > b) {
            MAG_px(ctx, w, h, bx + sx + Math.round(cw * 0.2), by + sy + 1, 'rgba(18,10,42,0.44)');
          }
        }
      }
    }

    // Dithered glowing base bounce
    const glowR = Math.round(cw * 1.45);
    for (let sy = -Math.round(glowR * 0.55); sy <= Math.round(glowR * 0.45); sy++) {
      for (let sx = -glowR; sx <= glowR; sx++) {
        const d = Math.hypot(sx / glowR, sy / (glowR * 0.55));
        if (d <= 1.0) {
          const b = MAG_BAYER4[(by + sy) & 3][(bx + sx) & 3] / 16;
          if ((1.0 - d) * 0.52 > b) {
            MAG_px(ctx, w, h, bx + sx, by + sy, palette.glow);
          }
        }
      }
    }

    // Rasterize faceted hexagonal prism narrowing to a chisel tip
    for (let i = 0; i <= ch; i++) {
      const f = i / Math.max(1, ch);
      const y = by - i;
      const cxRow = bx + lean * f;
      let halfW;
      if (f < 0.68) {
        halfW = (cw * 0.5) * (0.92 + 0.14 * Math.sin(f * Math.PI * 1.2));
      } else {
        const tf = (f - 0.68) / 0.32;
        halfW = (cw * 0.5) * 1.04 * (1 - tf);
      }
      const xL = Math.floor(cxRow - halfW);
      const xR = Math.ceil(cxRow + halfW);
      const ridgeX = cxRow - halfW * 0.18;

      for (let x = xL; x <= xR; x++) {
        const isEdge = (x === xL || x === xR || i === 0 || i === ch);
        if (isEdge) {
          MAG_px(ctx, w, h, x, y, palette.outline);
          continue;
        }
        const b = MAG_BAYER4[y & 3][x & 3];
        if (x < ridgeX) {
          // Sunlit left facet
          if (x === xL + 1 && f > 0.16 && f < 0.90) {
            MAG_px(ctx, w, h, x, y, palette.spec);
          } else {
            MAG_px(ctx, w, h, x, y, (f > 0.55 || b < 9) ? palette.hi : palette.mid);
          }
        } else if (Math.abs(x - ridgeX) <= 0.7 && f > 0.12) {
          // Crisp internal bevel ridge
          MAG_px(ctx, w, h, x, y, palette.spec);
        } else {
          // Deeper right facet
          MAG_px(ctx, w, h, x, y, (f > 0.62 && b < 8) ? palette.mid : palette.shade);
        }
      }
    }

    // Floating tip glint
    const tipX = Math.round(bx + lean);
    const tipY = Math.round(by - ch);
    MAG_px(ctx, w, h, tipX, tipY - 1, '#fff6ff');
    MAG_px(ctx, w, h, tipX - 1, tipY, '#fff6ff');
  }

  // ── Glowing Fairy Mushroom ─────────────────────────────────────────────
  function MAG_drawFairyMushroom(ctx, w, h, bx, by, capR, stemH, capPal) {
    // Contact shadow
    for (let sx = -capR; sx <= capR; sx++) {
      const d = Math.abs(sx) / (capR + 1);
      if (d < 0.95 && ((sx + by) & 1) === 0) {
        MAG_px(ctx, w, h, bx + sx, by + 1, 'rgba(18,10,42,0.45)');
      }
    }

    // Soft dithered glow pool under cap
    const gR = capR + 4;
    for (let sy = -2; sy <= 3; sy++) {
      for (let sx = -gR; sx <= gR; sx++) {
        const d = Math.hypot(sx / gR, sy / 3.2);
        if (d <= 1.0) {
          const b = MAG_BAYER4[(by + sy) & 3][(bx + sx) & 3] / 16;
          if ((1.0 - d) * 0.45 > b) {
            MAG_px(ctx, w, h, bx + sx, by + sy, capPal.glow);
          }
        }
      }
    }

    // Curved pearly stem
    const stemW = Math.max(1, Math.round(capR * 0.34));
    for (let i = 0; i <= stemH; i++) {
      const y = by - i;
      const sway = Math.round(Math.sin((i / Math.max(1, stemH)) * 1.4) * 0.6);
      for (let sx = -stemW; sx <= stemW; sx++) {
        const x = bx + sway + sx;
        if (sx === -stemW || sx === stemW) {
          MAG_px(ctx, w, h, x, y, '#2b1952');
        } else if (sx < 0) {
          MAG_px(ctx, w, h, x, y, '#f4ebff');
        } else {
          MAG_px(ctx, w, h, x, y, i < 2 ? '#b8a2e0' : '#d8c7f5');
        }
      }
    }

    // Luminous gills + dome cap
    const capBaseY = by - stemH;
    const capH = Math.max(3, Math.round(capR * 0.72));
    for (let sy = 0; sy <= capH; sy++) {
      const f = sy / Math.max(1, capH);
      const halfW = Math.round(capR * Math.sqrt(Math.max(0, 1 - f * f * 0.92)));
      const y = capBaseY - sy;
      for (let sx = -halfW; sx <= halfW; sx++) {
        const x = bx + sx;
        if (sy === 0) {
          MAG_px(ctx, w, h, x, y, (sx & 1) === 0 ? capPal.gill : '#fff6ff');
          continue;
        }
        if (sx === -halfW || sx === halfW || sy === capH) {
          MAG_px(ctx, w, h, x, y, '#1d103d');
          continue;
        }
        const shade = -sx / Math.max(1, capR) * 0.45 + f * 0.45;
        const b = MAG_BAYER4[y & 3][x & 3];
        if (shade > 0.42 || (shade > 0.25 && b < 8)) {
          MAG_px(ctx, w, h, x, y, capPal.hi);
        } else if (shade > -0.10) {
          MAG_px(ctx, w, h, x, y, capPal.mid);
        } else {
          MAG_px(ctx, w, h, x, y, capPal.shade);
        }
      }
    }

    // Glowing cap spots
    const spots = [
      [-Math.round(capR * 0.42), Math.round(capH * 0.45)],
      [Math.round(capR * 0.30), Math.round(capH * 0.52)],
      [0, Math.round(capH * 0.72)]
    ];
    for (let i = 0; i < spots.length; i++) {
      const sx = bx + spots[i][0];
      const sy = capBaseY - spots[i][1];
      if (capR >= 4) {
        MAG_px(ctx, w, h, sx, sy, capPal.spot);
        MAG_px(ctx, w, h, sx + 1, sy, capPal.spot);
      } else {
        MAG_px(ctx, w, h, sx, sy, capPal.spot);
      }
    }
  }

  // ── Enchanted Pastel-Lavender Blossom Bough ────────────────────────────
  function MAG_drawBlossomBough(ctx, w, h, startX, startY, side, reach, rand) {
    // Graceful curving woody branch
    const steps = Math.max(14, Math.round(reach * 0.85));
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = startX + side * (t * reach);
      const y = startY + Math.sin(t * Math.PI * 0.9) * (reach * 0.22) - t * 6;
      pts.push([x, y, 1 - t * 0.65]);
      const thick = t < 0.35 ? 2 : 1;
      for (let ty = -thick; ty <= thick; ty++) {
        const col = ty === -thick ? '#5e4282' : (ty === thick ? '#1f103d' : '#3d2861');
        MAG_px(ctx, w, h, Math.round(x), Math.round(y + ty), col);
      }
    }

    // Lush pastel-lavender / sakura / aqua blossom clusters
    const petalCols = ['#f5d6ff', '#e4a8ff', '#ff9ee8', '#c682f2', '#9b6ad6', '#8af5ff'];
    for (let i = 2; i < pts.length; i += 2) {
      const px = pts[i][0];
      const py = pts[i][1];
      const count = 4 + Math.floor(rand() * 5);
      for (let c = 0; c < count; c++) {
        const ang = rand() * Math.PI * 2;
        const rad = 2 + rand() * 8 * pts[i][2];
        const bx = Math.round(px + Math.cos(ang) * rad);
        const by = Math.round(py + Math.sin(ang) * rad * 0.72);
        const rBl = 2 + Math.floor(rand() * 3);
        for (let dy = -rBl; dy <= rBl; dy++) {
          for (let dx = -rBl; dx <= rBl; dx++) {
            const d = Math.hypot(dx, dy);
            if (d <= rBl + 0.15) {
              const b = MAG_BAYER4[(by + dy) & 3][(bx + dx) & 3];
              let col;
              if (d < rBl * 0.52 && dy <= 0) col = b < 10 ? petalCols[0] : petalCols[1];
              else if (dy < 0) col = b < 8 ? petalCols[2] : petalCols[1];
              else if (rand() > 0.96) col = petalCols[5];
              else col = b < 8 ? petalCols[3] : petalCols[4];
              MAG_px(ctx, w, h, bx + dx, by + dy, col);
            }
          }
        }
      }
    }
  }

  // ── Floating Crystal Lantern ───────────────────────────────────────────
  function MAG_drawLantern(ctx, w, h, lx, ly, colCore, colHalo) {
    // Bayer-dithered ambient glow pool on floor/air
    const haloR = 14;
    for (let dy = -haloR; dy <= haloR; dy++) {
      for (let dx = -haloR; dx <= haloR; dx++) {
        const d = Math.hypot(dx, dy) / haloR;
        if (d <= 1.0) {
          const b = MAG_BAYER4[(ly + dy) & 3][(lx + dx) & 3] / 16;
          if ((1.0 - d) * 0.42 > b) {
            MAG_px(ctx, w, h, lx + dx, ly + dy, colHalo);
          }
        }
      }
    }

    // Ornate floating gold filigree cap & bottom tassel
    MAG_px(ctx, w, h, lx, ly - 5, '#ffe894');
    MAG_px(ctx, w, h, lx - 1, ly - 4, '#c89a42');
    MAG_px(ctx, w, h, lx, ly - 4, '#ffe894');
    MAG_px(ctx, w, h, lx + 1, ly - 4, '#c89a42');

    // Diamond crystal body with sel-out
    for (let dy = -3; dy <= 3; dy++) {
      const hw = 3 - Math.abs(dy);
      for (let dx = -hw; dx <= hw; dx++) {
        if (Math.abs(dx) === hw || Math.abs(dy) === 3) {
          MAG_px(ctx, w, h, lx + dx, ly + dy, '#1e1042');
        } else if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) {
          MAG_px(ctx, w, h, lx + dx, ly + dy, '#fffaff');
        } else {
          MAG_px(ctx, w, h, lx + dx, ly + dy, colCore);
        }
      }
    }

    // Base gold ring & floating mote
    MAG_px(ctx, w, h, lx, ly + 4, '#ffe894');
    MAG_px(ctx, w, h, lx, ly + 6, colCore);
  }

  // ── 1. BAKE (static floor + sanctuary + 700+ tufts + perimeter framing) ─
  function MAG_bake(ctx, w, h, state) {
    w = Math.max(240, Math.round(w || 640));
    h = Math.max(240, Math.round(h || 360));
    ctx.imageSmoothingEnabled = false;

    const r = MAG_rand(902711 + w * 31 + h * 17);
    const isPortrait = h > w;
    const cx = w * 0.50;
    const cy = h * 0.54;
    const gladeRx = w * (isPortrait ? 0.50 : 0.48);
    const gladeRy = h * (isPortrait ? 0.44 : 0.45);
    const yVanish = -h * 0.36;

    // Twilight-violet → amethyst → lavender ramp (4×4 Bayer dithered)
    const TURF_PAL = [
      MAG_hexRgb('#1e1345'), // 0 deep twilight outer
      MAG_hexRgb('#2f1f63'), // 1 royal indigo
      MAG_hexRgb('#4a2e85'), // 2 deep amethyst
      MAG_hexRgb('#6d45ad'), // 3 enchanted violet
      MAG_hexRgb('#9b6ad6'), // 4 pastel amethyst
      MAG_hexRgb('#c894f5')  // 5 sunlit lavender
    ];
    const AQUA_GLOW = MAG_hexRgb('#78e8e6');
    const MAGENTA_GLOW = MAG_hexRgb('#e682d6');

    const img = ctx.createImageData(w, h);
    const data = img.data;

    for (let y = 0; y < h; y++) {
      // 2.5D elevated camera (~38° perspective)
      const zPersp = (y - yVanish) / (cy - yVanish);
      const invZ = 1.0 / Math.max(0.40, zPersp);
      const gy = ((y - cy) / gladeRy) * (0.88 + 0.18 * invZ);

      for (let x = 0; x < w; x++) {
        const perspRx = gladeRx * (0.74 + 0.26 * zPersp);
        const gx = (x - cx) / perspRx;
        const rGlade = Math.hypot(gx * 0.94, gy * 0.98);

        const uG = gx * 3.6;
        const vG = gy * 4.5;
        const dapple = MAG_fbm(uG + 4.3, vG + 9.1);
        const swale = Math.sin(uG * 2.1 - vG * 1.4 + Math.cos(vG * 1.9) * 0.85) * 0.075;
        const beamCoord = (x / w) * 0.78 - (y / h) * 0.54;
        const auroraBand = Math.exp(-Math.pow((beamCoord - 0.10) / 0.24, 2)) * 0.15;
        const bladeGrain = (MAG_hash2(x >> 1, y) - 0.5) * 0.14
                         + ((x + y * 3) % 5 === 0 ? 0.055 : 0);

        const lum = 0.94 - Math.pow(rGlade, 1.28) * 0.76
                  + (dapple - 0.5) * 0.34
                  + swale + auroraBand + bladeGrain;

        const bayer = MAG_BAYER4[y & 3][x & 3] / 16;
        const scaled = MAG_clamp(lum, 0.02, 0.999) * 4.95;
        const idx0 = Math.min(4, Math.floor(scaled));
        const frac = scaled - idx0;
        const pick = (frac > bayer) ? Math.min(5, idx0 + 1) : idx0;

        let rgb = TURF_PAL[pick];

        // Luminous pastel-aqua central arcane glow (dithered blend)
        const cDist = Math.hypot((x - cx) / (w * (isPortrait ? 0.24 : 0.21)), (y - cy) / (h * (isPortrait ? 0.17 : 0.22)));
        if (cDist < 1.15) {
          const cf = Math.pow(1.0 - cDist / 1.15, 1.6);
          if (cf * 0.95 > bayer * 0.55) {
            const pIdx = (y * w + x) << 2;
            data[pIdx] = rgb[0];
            data[pIdx + 1] = rgb[1];
            data[pIdx + 2] = rgb[2];
            data[pIdx + 3] = 255;
            MAG_blendBufPx(data, w, h, x, y, AQUA_GLOW, cf * 0.42);
            continue;
          }
        }

        // Subtle warm magenta aurora wash from upper-right
        const mDist = Math.hypot((x - w * 0.85) / (w * 0.46), (y - h * 0.16) / (h * 0.38));
        if (mDist < 1.0) {
          const mf = (1.0 - mDist) * (1.0 - mDist);
          if (mf * 0.65 > bayer * 0.5) {
            const pIdx = (y * w + x) << 2;
            data[pIdx] = rgb[0];
            data[pIdx + 1] = rgb[1];
            data[pIdx + 2] = rgb[2];
            data[pIdx + 3] = 255;
            MAG_blendBufPx(data, w, h, x, y, MAGENTA_GLOW, mf * 0.26);
            continue;
          }
        }

        MAG_setBufPx(data, w, h, x, y, rgb);
      }
    }

    ctx.putImageData(img, 0, 0);

    // Ornate carved pearl-marble & amethyst arcane rune sanctuary in center
    MAG_drawSanctuary(ctx, w, h, cx, cy, isPortrait);

    // ── 700+ crisp 2–5px luminous pixel grass/crystal blades & V-tufts ───
    const bladeDark = ['#2a1a59', '#3d2875', '#523691'];
    const bladeMid  = ['#6f4cc2', '#895fd4', '#5fa8c9'];
    const bladeHi   = ['#c99eff', '#94f7f5', '#f2a8f0', '#b8e8ff'];
    const totalTufts = 760;
    const centerExclRx = w * (isPortrait ? 0.15 : 0.115);
    const centerExclRy = h * (isPortrait ? 0.092 : 0.120);

    for (let i = 0; i < totalTufts; i++) {
      const tx = Math.floor(r() * w);
      const ty = Math.floor(r() * h);
      const cDx = (tx - cx) / centerExclRx;
      const cDy = (ty - cy) / centerExclRy;
      // Keep the carved sanctuary center clean
      if (cDx * cDx + cDy * cDy < 1.05) continue;

      const edgeDist = Math.hypot((tx - cx) / (w * 0.5), (ty - cy) / (h * 0.5));
      const isOuter = edgeDist > 0.72;
      const bH = 2 + Math.floor(r() * (isOuter ? 4 : 3)); // 2..5 px
      const lean = r() < 0.5 ? -1 : 1;
      const isCrystalTuft = r() < 0.14;
      const baseCol = bladeDark[Math.floor(r() * bladeDark.length)];
      const midCol  = bladeMid[Math.floor(r() * bladeMid.length)];
      const tipCol  = isCrystalTuft
        ? (r() < 0.5 ? '#78f5ff' : '#ff8ae2')
        : bladeHi[Math.floor(r() * bladeHi.length)];

      // Left blade
      MAG_px(ctx, w, h, tx, ty, baseCol);
      for (let k = 1; k <= bH; k++) {
        const ox = k === bH ? lean : 0;
        MAG_px(ctx, w, h, tx + ox, ty - k, k === bH ? tipCol : (k > 1 ? midCol : baseCol));
      }
      // Second blade forming V-tuft (~68% of tufts)
      if (r() < 0.68) {
        const h2 = Math.max(2, bH - (r() < 0.5 ? 1 : 0));
        const ox2 = -lean;
        MAG_px(ctx, w, h, tx + ox2, ty, baseCol);
        for (let k = 1; k <= h2; k++) {
          const sx = k === h2 ? ox2 * 2 : ox2;
          MAG_px(ctx, w, h, tx + sx, ty - k, k === h2 ? tipCol : midCol);
        }
      }
    }

    // ── Scattered glowing star-petals ────────────────────────────────────
    const petalCols = ['#ff8ae2', '#78f5ff', '#ffe875', '#fff6ff'];
    const petalCount = 135;
    for (let i = 0; i < petalCount; i++) {
      const px = Math.floor(r() * w);
      const py = Math.floor(r() * h);
      const cDx = (px - cx) / (centerExclRx * 0.85);
      const cDy = (py - cy) / (centerExclRy * 0.85);
      if (cDx * cDx + cDy * cDy < 0.8) continue;

      const col = petalCols[Math.floor(r() * petalCols.length)];
      MAG_px(ctx, w, h, px, py, col);
      if (r() < 0.42) {
        MAG_px(ctx, w, h, px + 1, py, '#fff6ff');
        if (r() < 0.35) {
          MAG_px(ctx, w, h, px, py - 1, col);
        }
      }
    }

    // ── Perimeter Framing (keeps 4-corner/ring hero area 100% open!) ─────
    const cryAqua = { outline: '#142442', shade: '#2c7ea6', mid: '#48c8de', hi: '#8af7ff', spec: '#ecffff', glow: 'rgba(120,245,255,0.22)' };
    const cryMag  = { outline: '#2b0f38', shade: '#7a2c8a', mid: '#c44ec7', hi: '#ff8ae2', spec: '#ffe8fa', glow: 'rgba(255,138,226,0.22)' };
    const cryGold = { outline: '#331d14', shade: '#a66b28', mid: '#e0a843', hi: '#ffe47a', spec: '#fff9d6', glow: 'rgba(255,232,117,0.22)' };

    // Top-left crystal cluster
    MAG_drawCrystalSpire(ctx, w, h, Math.round(w * 0.05), Math.round(h * 0.22), 14, 38, 4, cryAqua);
    MAG_drawCrystalSpire(ctx, w, h, Math.round(w * 0.09), Math.round(h * 0.25), 9, 25, 7, cryMag);
    MAG_drawCrystalSpire(ctx, w, h, Math.round(w * 0.03), Math.round(h * 0.26), 8, 19, -3, cryGold);

    // Top-right crystal cluster
    MAG_drawCrystalSpire(ctx, w, h, Math.round(w * 0.94), Math.round(h * 0.21), 15, 42, -5, cryMag);
    MAG_drawCrystalSpire(ctx, w, h, Math.round(w * 0.89), Math.round(h * 0.23), 10, 26, -7, cryAqua);
    MAG_drawCrystalSpire(ctx, w, h, Math.round(w * 0.97), Math.round(h * 0.25), 8, 21, 2, cryGold);

    // Bottom-left crystal cluster
    MAG_drawCrystalSpire(ctx, w, h, Math.round(w * 0.045), Math.round(h * 0.93), 16, 36, 5, cryMag);
    MAG_drawCrystalSpire(ctx, w, h, Math.round(w * 0.09),  Math.round(h * 0.96), 10, 24, 8, cryAqua);

    // Bottom-right crystal cluster
    MAG_drawCrystalSpire(ctx, w, h, Math.round(w * 0.95), Math.round(h * 0.92), 15, 38, -4, cryAqua);
    MAG_drawCrystalSpire(ctx, w, h, Math.round(w * 0.90), Math.round(h * 0.96), 9, 22, -7, cryGold);

    // Glowing fairy mushrooms nestled near outer edges
    const mushMag  = { hi: '#ff9ee8', mid: '#c94ec7', shade: '#6e287d', gill: '#f7d6ff', spot: '#fff6ff', glow: 'rgba(255,138,226,0.22)' };
    const mushAqua = { hi: '#a3ffff', mid: '#48c8de', shade: '#246c8a', gill: '#e3ffff', spot: '#fff6ff', glow: 'rgba(120,245,255,0.22)' };
    const mushLav  = { hi: '#e6c2ff', mid: '#9b6ad6', shade: '#523285', gill: '#f5edff', spot: '#ffe875', glow: 'rgba(200,148,245,0.22)' };

    MAG_drawFairyMushroom(ctx, w, h, Math.round(w * 0.12), Math.round(h * 0.14), 6, 7, mushMag);
    MAG_drawFairyMushroom(ctx, w, h, Math.round(w * 0.15), Math.round(h * 0.16), 4, 5, mushAqua);
    MAG_drawFairyMushroom(ctx, w, h, Math.round(w * 0.86), Math.round(h * 0.13), 6, 7, mushAqua);
    MAG_drawFairyMushroom(ctx, w, h, Math.round(w * 0.83), Math.round(h * 0.15), 4, 4, mushLav);
    MAG_drawFairyMushroom(ctx, w, h, Math.round(w * 0.04), Math.round(h * 0.52), 5, 6, mushLav);
    MAG_drawFairyMushroom(ctx, w, h, Math.round(w * 0.96), Math.round(h * 0.53), 5, 6, mushMag);
    MAG_drawFairyMushroom(ctx, w, h, Math.round(w * 0.13), Math.round(h * 0.93), 5, 6, mushAqua);
    MAG_drawFairyMushroom(ctx, w, h, Math.round(w * 0.87), Math.round(h * 0.94), 6, 6, mushMag);

    // Pastel-lavender enchanted blossom boughs framing top & outer corners
    MAG_drawBlossomBough(ctx, w, h, -2, Math.round(h * 0.06), 1, Math.round(w * 0.17), r);
    MAG_drawBlossomBough(ctx, w, h, w + 2, Math.round(h * 0.07), -1, Math.round(w * 0.17), r);
    MAG_drawBlossomBough(ctx, w, h, -2, Math.round(h * 0.92), 1, Math.round(w * 0.12), r);
    MAG_drawBlossomBough(ctx, w, h, w + 2, Math.round(h * 0.91), -1, Math.round(w * 0.12), r);

    // Floating crystal lanterns along perimeter
    const lanterns = [
      { x: Math.round(w * 0.14), y: Math.round(h * 0.28), core: '#78f5ff', halo: 'rgba(120,245,255,0.18)', phase: 0.4 },
      { x: Math.round(w * 0.86), y: Math.round(h * 0.27), core: '#ff8ae2', halo: 'rgba(255,138,226,0.18)', phase: 1.9 },
      { x: Math.round(w * 0.09), y: Math.round(h * 0.72), core: '#ffe875', halo: 'rgba(255,232,117,0.18)', phase: 3.1 },
      { x: Math.round(w * 0.91), y: Math.round(h * 0.73), core: '#78f5ff', halo: 'rgba(120,245,255,0.18)', phase: 4.5 },
      { x: Math.round(w * 0.50), y: Math.round(h * 0.09), core: '#ff8ae2', halo: 'rgba(255,138,226,0.16)', phase: 2.6 },
      { x: Math.round(w * 0.50), y: Math.round(h * 0.91), core: '#ffe875', halo: 'rgba(255,232,117,0.16)', phase: 5.2 }
    ];
    for (let i = 0; i < lanterns.length; i++) {
      const ln = lanterns[i];
      MAG_drawLantern(ctx, w, h, ln.x, ln.y, ln.core, ln.halo);
    }

    // ── Store animated arrays on `state` so `render` stays clean & pure ──
    if (state) {
      state.w = w;
      state.h = h;
      state.cx = cx;
      state.cy = cy;
      state.isPortrait = isPortrait;
      state.lanterns = lanterns;

      // 42 swaying luminous grass/crystal fronds
      state.swayFronds = [];
      for (let i = 0; i < 42; i++) {
        let fx, fy;
        // Favor perimeter & open rings, never on sanctuary core
        for (let tries = 0; tries < 8; tries++) {
          fx = Math.round(w * (0.04 + r() * 0.92));
          fy = Math.round(h * (0.06 + r() * 0.88));
          const cd = Math.hypot((fx - cx) / (centerExclRx * 1.15), (fy - cy) / (centerExclRy * 1.15));
          if (cd >= 1.0) break;
        }
        state.swayFronds.push({
          x: fx,
          y: fy,
          h: 4 + Math.floor(r() * 5),
          phase: r() * Math.PI * 2,
          speed: 1.4 + r() * 1.3,
          colBase: r() < 0.5 ? '#5936a3' : '#3a6ea8',
          colTip: r() < 0.34 ? '#78f5ff' : (r() < 0.67 ? '#ff9ee8' : '#ffe894')
        });
      }

      // Drifting pink & aqua fairy wisps / butterflies
      state.wisps = [];
      for (let i = 0; i < 16; i++) {
        const isAqua = (i & 1) === 0;
        state.wisps.push({
          bx: w * (0.10 + r() * 0.80),
          by: h * (0.12 + r() * 0.76),
          rx: 14 + r() * 26,
          ry: 8 + r() * 18,
          sx: 0.35 + r() * 0.45,
          sy: 0.45 + r() * 0.55,
          phase: r() * Math.PI * 2,
          wingSpeed: 7 + r() * 5,
          isButterfly: i < 8,
          col: isAqua ? '#78f5ff' : '#ff8ae2',
          glow: isAqua ? 'rgba(120,245,255,0.22)' : 'rgba(255,138,226,0.22)'
        });
      }

      // Twinkling pixel stardust
      state.stardust = [];
      for (let i = 0; i < 48; i++) {
        state.stardust.push({
          x: Math.round(r() * w),
          y: Math.round(r() * h),
          phase: r() * Math.PI * 2,
          speed: 1.8 + r() * 2.8,
          big: r() < 0.28,
          col: r() < 0.35 ? '#fff6ff' : (r() < 0.68 ? '#78f5ff' : '#ffe875')
        });
      }

      // Gentle diagonal aurora light beams
      state.beams = [
        { offset: 0.12, width: w * 0.11, alpha: 0.055, col: '#78f5ff', speed: 0.22, phase: 0.0 },
        { offset: 0.42, width: w * 0.14, alpha: 0.048, col: '#ff8ae2', speed: 0.18, phase: 2.1 },
        { offset: 0.74, width: w * 0.10, alpha: 0.042, col: '#c894f5', speed: 0.25, phase: 4.3 }
      ];
    }
  }

  // ── 2. RENDER (60 FPS living animations over static bake) ──────────────
  function MAG_render(ctx, staticCv, w, h, dt, t, state) {
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    if (staticCv) {
      ctx.drawImage(staticCv, 0, 0, w, h);
    } else {
      ctx.clearRect(0, 0, w, h);
    }

    const time = Number.isFinite(t) ? t : 0;
    const s = state || {};

    // 1. Gentle diagonal aurora light beams
    const beams = s.beams;
    if (beams && beams.length) {
      ctx.save();
      for (let i = 0; i < beams.length; i++) {
        const bm = beams[i];
        const pulse = 0.65 + 0.35 * Math.sin(time * bm.speed * 2.2 + bm.phase);
        const shift = Math.sin(time * bm.speed + bm.phase) * (w * 0.04);
        const xTop = w * bm.offset + shift;
        ctx.globalAlpha = bm.alpha * pulse;
        ctx.fillStyle = bm.col;
        ctx.beginPath();
        ctx.moveTo(xTop, 0);
        ctx.lineTo(xTop + bm.width, 0);
        ctx.lineTo(xTop + bm.width - h * 0.42, h);
        ctx.lineTo(xTop - h * 0.42, h);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // 2. Pulsing crystal lantern halos
    const lanterns = s.lanterns;
    if (lanterns && lanterns.length) {
      ctx.save();
      for (let i = 0; i < lanterns.length; i++) {
        const ln = lanterns[i];
        const pulse = 0.5 + 0.5 * Math.sin(time * 2.6 + ln.phase);
        const rHalo = Math.round(11 + pulse * 6);
        ctx.globalAlpha = 0.14 + pulse * 0.12;
        ctx.fillStyle = ln.core;
        ctx.beginPath();
        ctx.arc(ln.x, ln.y, rHalo, 0, Math.PI * 2);
        ctx.fill();
        // Crisp inner pulsing pixel glint
        ctx.globalAlpha = 0.55 + pulse * 0.45;
        ctx.fillStyle = '#fffaff';
        ctx.fillRect(ln.x, ln.y, 1, 1);
      }
      ctx.restore();
    }

    // 3. 35+ swaying luminous grass/crystal fronds
    const fronds = s.swayFronds;
    if (fronds && fronds.length) {
      for (let i = 0; i < fronds.length; i++) {
        const fr = fronds[i];
        const sway = Math.sin(time * fr.speed + fr.phase) * 1.4;
        for (let k = 0; k < fr.h; k++) {
          const frac = k / Math.max(1, fr.h - 1);
          const fx = Math.round(fr.x + sway * frac * frac);
          const fy = fr.y - k;
          ctx.fillStyle = k === fr.h - 1 ? fr.colTip : fr.colBase;
          ctx.fillRect(fx, fy, 1, 1);
        }
      }
    }

    // 4. Drifting pink & aqua fairy wisps / butterflies
    const wisps = s.wisps;
    if (wisps && wisps.length) {
      for (let i = 0; i < wisps.length; i++) {
        const wp = wisps[i];
        const x = Math.round(wp.bx + Math.sin(time * wp.sx + wp.phase) * wp.rx);
        const y = Math.round(wp.by + Math.cos(time * wp.sy + wp.phase * 1.3) * wp.ry);

        // Soft halo pixel block
        ctx.fillStyle = wp.glow;
        ctx.fillRect(x - 2, y - 2, 5, 5);

        if (wp.isButterfly) {
          const flap = Math.sin(time * wp.wingSpeed + wp.phase) > 0 ? 1 : 0;
          ctx.fillStyle = wp.col;
          if (flap) {
            ctx.fillRect(x - 2, y - 1, 2, 2);
            ctx.fillRect(x + 1, y - 1, 2, 2);
          } else {
            ctx.fillRect(x - 1, y - 2, 1, 2);
            ctx.fillRect(x + 1, y - 2, 1, 2);
          }
          ctx.fillStyle = '#fffaff';
          ctx.fillRect(x, y, 1, 1);
        } else {
          ctx.fillStyle = wp.col;
          ctx.fillRect(x - 1, y, 3, 1);
          ctx.fillRect(x, y - 1, 1, 3);
          ctx.fillStyle = '#fffaff';
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }

    // 5. Twinkling pixel stardust
    const stars = s.stardust;
    if (stars && stars.length) {
      for (let i = 0; i < stars.length; i++) {
        const st = stars[i];
        const tw = 0.5 + 0.5 * Math.sin(time * st.speed + st.phase);
        if (tw < 0.25) continue;
        ctx.save();
        ctx.globalAlpha = (tw - 0.25) / 0.75;
        ctx.fillStyle = st.col;
        ctx.fillRect(st.x, st.y, 1, 1);
        if (st.big && tw > 0.72) {
          ctx.fillRect(st.x - 1, st.y, 1, 1);
          ctx.fillRect(st.x + 1, st.y, 1, 1);
          ctx.fillRect(st.x, st.y - 1, 1, 1);
          ctx.fillRect(st.x, st.y + 1, 1, 1);
        }
        ctx.restore();
      }
    }
  }

  // ── 3. DRAW PAD (80×40 stationary carved pearl-marble & amethyst) ─────
  function MAG_drawPad(cv, active, isMe, t) {
    if (!cv) return;
    const W = 80, H = 40;
    if (cv.width !== W || cv.height !== H) {
      cv.width = W;
      cv.height = H;
    }
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, W, H);

    const time = Number.isFinite(t) ? t : 0;
    const cx = 39.5;
    const topCy = 13.5;
    const rx = 28.5;
    const ry = 7.8;
    const wallDepth = 10;
    const pulse = 0.5 + 0.5 * Math.sin(time * 4.6);

    const px = (x, y, col) => {
      if (x >= 0 && x < W && y >= 0 && y < H) {
        ctx.fillStyle = col;
        ctx.fillRect(x, y, 1, 1);
      }
    };

    const stoneMetric = (x, y) => {
      const dx = (x - cx) / rx;
      const dy = (y - topCy) / ry;
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      const oct = Math.max(ax, ay, (ax + ay) * 0.736);
      const ell = Math.sqrt(dx * dx + dy * dy);
      const ang = Math.atan2(dy, dx);
      const sec = Math.floor(((ang + Math.PI) / (Math.PI * 2)) * 64) & 63;
      const crag = MAG_PAD_SECTOR_CRAG[sec] * 0.014;
      return ell * 0.36 + oct * 0.64 - crag;
    };

    const topMinY = new Int8Array(W).fill(99);
    const topMaxY = new Int8Array(W).fill(-1);
    let minStoneX = W, maxStoneX = -1;

    for (let y = 4; y <= 23; y++) {
      for (let x = 9; x <= 70; x++) {
        if (stoneMetric(x, y) <= 1.0) {
          if (y < topMinY[x]) topMinY[x] = y;
          if (y > topMaxY[x]) topMaxY[x] = y;
          if (x < minStoneX) minStoneX = x;
          if (x > maxStoneX) maxStoneX = x;
        }
      }
    }

    const botY = new Int8Array(W).fill(-1);
    for (let x = minStoneX; x <= maxStoneX; x++) {
      if (topMaxY[x] < 0) continue;
      const nx = Math.abs((x - cx) / rx);
      const taper = nx > 0.86 ? 3 : (nx > 0.68 ? 2 : (nx > 0.46 ? 1 : 0));
      const chip = (nx < 0.88) ? MAG_PAD_BASE_CHIP[x] : 0;
      botY[x] = Math.min(34, topMaxY[x] + wallDepth - taper + chip);
    }

    // Soft ground contact shadow
    const shCy = 26.2;
    const shRx = 33.5;
    const shRy = 9.4;
    for (let y = 16; y <= 37; y++) {
      for (let x = 5; x <= 74; x++) {
        const dx = (x - cx) / shRx;
        const dy = (y - shCy) / shRy;
        const ax = Math.abs(dx), ay = Math.abs(dy);
        const d = Math.sqrt(dx * dx + dy * dy) * 0.5 + Math.max(ax, ay, (ax + ay) * 0.74) * 0.5;
        if (d <= 0.84) {
          px(x, y, 'rgba(18, 10, 44, 0.52)');
        } else if (d <= 1.0) {
          const b = MAG_BAYER4[y & 3][x & 3];
          const tEdge = (1.0 - d) / 0.16;
          if (tEdge * 16 > b) {
            px(x, y, 'rgba(18, 10, 44, 0.34)');
          }
        }
      }
    }

    for (let x = minStoneX + 1; x <= maxStoneX - 1; x++) {
      const by = botY[x];
      if (by > 0) {
        px(x, by + 1, 'rgba(14, 7, 36, 0.62)');
        if ((x & 1) === 0) px(x, by + 2, 'rgba(18, 10, 44, 0.36)');
      }
    }

    // Active soft golden-magenta rim halo
    if (active) {
      const haloA1 = (0.20 + 0.10 * pulse).toFixed(3);
      const haloA2 = (0.36 + 0.14 * pulse).toFixed(3);
      const colOuter = 'rgba(255, 92, 200, ' + haloA1 + ')';
      const colInner = 'rgba(255, 224, 122, ' + haloA2 + ')';

      for (let y = 2; y <= 38; y++) {
        for (let x = 2; x <= 77; x++) {
          if (x >= minStoneX && x <= maxStoneX && y >= topMinY[x] && y <= botY[x]) continue;

          const dxTop = (x - cx) / (rx + 5.5);
          const dyTop = (y - (topCy + 2.0)) / (ry + 4.2);
          const dTop = dxTop * dxTop + dyTop * dyTop;

          const dxBase = (x - cx) / (rx + 6.5);
          const dyBase = (y - 25.0) / 11.2;
          const dBase = dxBase * dxBase + dyBase * dyBase;

          const d = Math.min(dTop, dBase);
          if (d <= 0.74) {
            px(x, y, colInner);
          } else if (d <= 1.0) {
            const b = MAG_BAYER4[y & 3][x & 3];
            if (((1.0 - d) / 0.26) * 16 > b * 0.85) {
              px(x, y, colOuter);
            }
          }
        }
      }
    }

    // Tiny lavender fairy grass tufts rooted around base
    const drawFairyGrass = (bx, by, lean, h, brightTip) => {
      px(bx, by, '#452b7d');
      for (let i = 1; i <= h; i++) {
        const ox = (i >= h - 1) ? lean : (i > 1 && Math.abs(lean) > 1 ? Math.sign(lean) : 0);
        const col = (i === h)
          ? (brightTip ? '#f5b8ff' : '#c28ef2')
          : (i >= Math.ceil(h * 0.55) ? '#9b6ad6' : '#5e3c9c');
        px(bx + ox, by - i, col);
      }
    };

    // Tiny luminous aqua crystal buds rooted at sides
    const drawCrystalBud = (bx, by, h) => {
      px(bx, by, '#215f8a');
      for (let i = 1; i <= h; i++) {
        px(bx, by - i, i === h ? '#e8ffff' : (i > 1 ? '#78f5ff' : '#40a8cf'));
      }
      if (h >= 3) px(bx + 1, by - 1, '#40a8cf');
    };

    drawFairyGrass(10, 19, -1, 4, true);
    drawCrystalBud(11, 20, 3);
    drawFairyGrass(13, 14, -1, 3, true);
    drawFairyGrass(69, 19, 1, 4, true);
    drawCrystalBud(68, 20, 3);
    drawFairyGrass(66, 14, 1, 3, false);

    // 1px sel-out border
    const borderDark = active ? '#662658' : '#1a0e36';
    const borderSun  = active ? '#873373' : '#2c1957';

    // Faceted front wall (#5a448c / #3a2966 / #211442)
    for (let x = minStoneX; x <= maxStoneX; x++) {
      const startY = topMaxY[x] + 1;
      const endY = botY[x];
      if (topMaxY[x] < 0 || startY > endY) continue;

      const nx = (x - cx) / rx;
      const isOuterSide = (x === minStoneX || x === maxStoneX);
      const facet = (nx < -0.43) ? -1 : (nx > 0.43 ? 1 : 0);
      const isFacetSeamL = (x === 27);
      const isFacetSeamR = (x === 52);

      for (let y = startY; y <= endY; y++) {
        const prevBot = (x > minStoneX) ? botY[x - 1] : -1;
        const nextBot = (x < maxStoneX) ? botY[x + 1] : -1;
        const isSideStep = (prevBot >= 0 && y > prevBot) || (nextBot >= 0 && y > nextBot);

        if (isOuterSide || y === endY || isSideStep) {
          px(x, y, (nx < -0.2 && y < endY) ? borderSun : borderDark);
          continue;
        }

        const span = Math.max(1, endY - startY);
        const vf = (y - startY) / span;
        const b = MAG_BAYER4[y & 3][x & 3];

        let col;
        if (isFacetSeamL) {
          col = (vf < 0.65) ? '#3a2966' : '#211442';
        } else if (isFacetSeamR) {
          col = '#211442';
        } else if (x === 28 && vf < 0.72) {
          col = (vf < 0.38) ? '#7b62b3' : '#5a448c';
        } else if (facet === -1) {
          if (vf < 0.24) col = (b < 7) ? '#7b62b3' : '#5a448c';
          else if (vf < 0.62) col = (b < 10) ? '#5a448c' : '#3a2966';
          else if (vf < 0.84) col = (b < 8) ? '#3a2966' : '#211442';
          else col = '#211442';
        } else if (facet === 0) {
          if (vf === 0 && active) col = '#c978b8';
          else if (vf < 0.24) col = '#5a448c';
          else if (vf < 0.46) col = (b < 8) ? '#5a448c' : '#3a2966';
          else if (vf < 0.70) col = '#3a2966';
          else if (vf < 0.86) col = (b < 7) ? '#3a2966' : '#211442';
          else col = '#211442';
        } else {
          if (vf < 0.22) col = (b < 6) ? '#5a448c' : '#3a2966';
          else if (vf < 0.54) col = (b < 9) ? '#3a2966' : '#2b1c52';
          else col = '#211442';
        }

        px(x, y, col);
      }
    }

    // Subtle carved masonry bevel & runes on front wall
    const midCrackY = topMaxY[45] + 2;
    if (midCrackY + 5 < botY[45]) {
      px(45, midCrackY,     '#211442'); px(44, midCrackY,     '#7b62b3');
      px(45, midCrackY + 1, '#211442'); px(44, midCrackY + 1, '#5a448c');
      px(46, midCrackY + 2, '#211442'); px(45, midCrackY + 2, '#5a448c');
      px(46, midCrackY + 3, '#211442');
    }
    // Center miniature glowing diamond glyph on front wall
    const gY = topMaxY[39] + 5;
    if (gY + 1 < botY[39]) {
      const gCol = active ? (pulse > 0.5 ? '#ffe875' : '#ff8ae2') : (isMe ? '#78f5ff' : '#9a82cc');
      px(39, gY - 1, gCol);
      px(38, gY, gCol);
      px(40, gY, gCol);
      px(39, gY + 1, gCol);
      px(39, gY, active || isMe ? '#fffaff' : '#d4c2f2');
    }

    // Top carved pearl-marble & amethyst face
    const runeR = 0.62;
    for (let y = 4; y <= 23; y++) {
      for (let x = minStoneX; x <= maxStoneX; x++) {
        if (y < topMinY[x] || y > topMaxY[x]) continue;

        const m = stoneMetric(x, y);
        if (m > 1.0) continue;

        const dx = (x - cx) / rx;
        const dy = (y - topCy) / ry;

        const isBackBorder = (y === topMinY[x]) ||
                             (x === minStoneX) ||
                             (x === maxStoneX) ||
                             (y < topMinY[x - 1]) ||
                             (y < topMinY[x + 1]);
        if (isBackBorder) {
          px(x, y, (dx < 0.15 && dy < 0) ? borderSun : borderDark);
          continue;
        }

        const isFrontLip = (y === topMaxY[x]) ||
                           (y > topMaxY[x - 1] && topMaxY[x - 1] >= 0) ||
                           (y > topMaxY[x + 1] && topMaxY[x + 1] >= 0);
        if (isFrontLip) {
          let lipCol;
          if (active) {
            lipCol = (dx < -0.22) ? '#fff2bd' : (dx < 0.35 ? '#f5b8e8' : '#cf82bf');
          } else {
            lipCol = (dx < -0.22) ? '#f5edff' : (dx < 0.36 ? '#e2d3f7' : '#bfa8e0');
          }
          px(x, y, lipCol);
          continue;
        }

        if (y === topMinY[x] + 1) {
          px(x, y, (dx < 0.25) ? '#e2d3f7' : '#bfa8e0');
          continue;
        }

        // Etched arcane rune ring
        const rEll = Math.sqrt(dx * dx + dy * dy);
        if (rEll > 0.25) {
          const grad = Math.hypot(dx / (rEll * rx), dy / (rEll * ry));
          const pxDist = Math.abs(rEll - runeR) / Math.max(1e-4, grad);

          const ang = Math.atan2(dy, dx);
          const normAng = (ang + Math.PI) / (Math.PI * 2);
          const segPos = (normAng * 8) % 1;
          const inRuneArc = (segPos > 0.11 && segPos < 0.89);
          const isRuneTick = Math.abs(segPos - 0.50) < 0.055 && rEll >= runeR - 0.08 && rEll <= runeR + 0.09;

          if (active) {
            if ((inRuneArc && pxDist <= 1.65) || isRuneTick) {
              const wave = 0.5 + 0.5 * Math.sin(ang * 2.0 - time * 3.8);
              const energy = pulse * 0.55 + wave * 0.45;
              if (pxDist <= 0.92 && !isRuneTick) {
                px(x, y, energy > 0.65 ? '#fff7bd' : (energy > 0.32 ? '#ffdf6e' : '#ff6ed4'));
              } else if (pxDist <= 1.32 || isRuneTick) {
                px(x, y, wave > 0.5 ? '#ff7cc8' : '#ffa84a');
              } else {
                px(x, y, (dy < 0.1) ? '#662658' : '#b84292');
              }
              continue;
            }
          } else if (isMe) {
            if (inRuneArc && pxDist <= 1.15) {
              if (pxDist <= 0.78) {
                const glint = -dx * 0.6 - dy * 0.5;
                px(x, y, glint > 0.16 ? '#a8ffff' : (glint > -0.18 ? '#60e0f0' : '#3a9eb8'));
              } else {
                px(x, y, (dx + dy < 0) ? '#725aa8' : '#dfd2f5');
              }
              continue;
            }
          } else {
            if (inRuneArc && pxDist <= 0.78) {
              px(x, y, (dx + dy < 0) ? '#7b62b3' : '#9a82cc');
              continue;
            }
          }
        }

        // Top face pearl-marble & amethyst shading with 4×4 Bayer dithering
        const light = -dx * 0.58 - dy * 0.62;
        const b = MAG_BAYER4[y & 3][x & 3];
        const centerDist2 = (dx * dx) / 0.12 + ((dy - 0.03) * (dy - 0.03)) / 0.13;
        if (centerDist2 < 1.0 && b < 7) {
          px(x, y, '#9a82cc');
        } else if (light > 0.24 || (light > 0.06 && b < 8)) {
          px(x, y, '#f5edff');
        } else if (light > -0.22 || (light > -0.38 && b < 9)) {
          px(x, y, '#d4c2f2');
        } else {
          px(x, y, '#9a82cc');
        }
      }
    }
  }

  // ── Register Arena Contract ────────────────────────────────────────────
  window.PP_ARENAS = window.PP_ARENAS || {};
  window.PP_ARENAS.magic = {
    id: 'magic',
    name: 'Magical Land',
    icon: '✨',
    sanctuaryYFrac: 0.54,
    lights: {
      key: 0xffe0ff,
      keyInt: 2.15,
      hemiSky: 0x9cf7ff,
      hemiGround: 0x623b9e,
      hemiInt: 1.15,
      rim: 0xff7cc8,
      rimInt: 1.35
    },
    scrimOpacity: 0.14,
    bake: MAG_bake,
    render: MAG_render,
    drawPad: MAG_drawPad
  };
})();
