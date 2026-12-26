/**
 * PIXEL POP — HD-2D Pixel-Art Arena Preview Renderer
 * Self-contained module exporting window.PP_ARENA_PREVIEWS = { renderOne, renderAll }
 *
 * Renders crisp 160×88 offscreen-cached HD-2D pixel-art dioramas for:
 *   - 'meadow' : Sunlit Living Meadow
 *   - 'magic'  : Magical Land (Crystal-Meadow)
 *   - 'night'  : Night Forest (Moonlit Clearing)
 *   - 'random' : 3-way diagonal split of Meadow / Magic / Night + golden '?' medallion
 *
 * Never touches global arenaStaticCanvas; caches each 160×88 offscreen canvas in a Map.
 */
(function (root) {
  'use strict';

  var PREVIEW_W = 160;
  var PREVIEW_H = 88;
  // 3× staging resolution (>= 240 in both axes) so PP_ARENAS.magic.bake (which clamps
  // min 240×240) and PP_ARENAS.night.bake preserve exact 160:88 landscape proportions.
  var STAGE_W = 480;
  var STAGE_H = 264;

  // 4×4 Bayer ordered dithering matrix (values 0..15)
  var BAYER4 = [
    [ 0,  8,  2, 10],
    [12,  4, 14,  6],
    [ 3, 11,  1,  9],
    [15,  7, 13,  5]
  ];

  // Internal cache: Map<string, { canvas: HTMLCanvasElement, sig: string }>
  var previewCache = new Map();

  // ── Math, PRNG & Pixel Helpers ─────────────────────────────────────────
  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function hexRgb(hex) {
    var clean = hex.charCodeAt(0) === 35 ? hex.slice(1) : hex;
    var n = parseInt(clean, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function makeRand(seed) {
    var s = seed | 0;
    return function () {
      s = (s + 0x6D2B79F5) | 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hash2(x, y) {
    var h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
    h = (h ^ (h >>> 13)) | 0;
    h = Math.imul(h, 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  function smoothNoise(x, y) {
    var xi = Math.floor(x);
    var yi = Math.floor(y);
    var xf = x - xi;
    var yf = y - yi;
    var u = xf * xf * (3 - 2 * xf);
    var v = yf * yf * (3 - 2 * yf);
    var a = hash2(xi, yi);
    var b = hash2(xi + 1, yi);
    var c = hash2(xi, yi + 1);
    var d = hash2(xi + 1, yi + 1);
    return (a + (b - a) * u) + ((c - a) + (a - b - c + d) * u) * v;
  }

  function fbm(x, y) {
    return smoothNoise(x, y) * 0.56
      + smoothNoise(x * 2.03 + 11.7, y * 2.07 + 7.3) * 0.30
      + smoothNoise(x * 4.11 + 23.1, y * 4.05 + 19.8) * 0.14;
  }

  function setBufPx(data, w, h, x, y, rgb) {
    var ix = x | 0;
    var iy = y | 0;
    if (ix < 0 || ix >= w || iy < 0 || iy >= h) return;
    var i = (iy * w + ix) << 2;
    data[i] = rgb[0];
    data[i + 1] = rgb[1];
    data[i + 2] = rgb[2];
    data[i + 3] = 255;
  }

  function blendBufPx(data, w, h, x, y, rgb, alpha) {
    var ix = x | 0;
    var iy = y | 0;
    if (ix < 0 || ix >= w || iy < 0 || iy >= h) return;
    var a = clamp(alpha, 0, 1);
    var inv = 1 - a;
    var i = (iy * w + ix) << 2;
    data[i] = Math.round(data[i] * inv + rgb[0] * a);
    data[i + 1] = Math.round(data[i + 1] * inv + rgb[1] * a);
    data[i + 2] = Math.round(data[i + 2] * inv + rgb[2] * a);
    data[i + 3] = 255;
  }

  function px(ctx, x, y, col) {
    var ix = Math.round(x);
    var iy = Math.round(y);
    if (ix < 0 || ix >= PREVIEW_W || iy < 0 || iy >= PREVIEW_H) return;
    ctx.fillStyle = col;
    ctx.fillRect(ix, iy, 1, 1);
  }

  function pxRect(ctx, x, y, w, h, col) {
    ctx.fillStyle = col;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  function createOffscreen(w, h) {
    if (typeof document === 'undefined' || !document.createElement) return null;
    var cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    return cv;
  }

  function getLiveArena(id) {
    var arenas = root && root.PP_ARENAS;
    if (!arenas || !arenas[id] || typeof arenas[id].bake !== 'function') return null;
    return arenas[id];
  }

  // ── Shared Diorama Sprites (Puffer, Pedestal, Sparkle, Crystal, Pine) ──

  /**
   * Draws a crisp glowing pixel-art Puffer silhouette centered on the sanctuary.
   * theme: 'meadow' | 'magic' | 'night'
   */
  function drawMiniPuffer(ctx, cx, cy, theme) {
    var auraOuter = theme === 'magic'
      ? 'rgba(120, 245, 255, 0.24)'
      : (theme === 'night' ? 'rgba(110, 232, 255, 0.24)' : 'rgba(110, 244, 240, 0.26)');
    var auraInner = theme === 'magic'
      ? 'rgba(235, 160, 255, 0.34)'
      : (theme === 'night' ? 'rgba(255, 214, 96, 0.28)' : 'rgba(255, 232, 118, 0.36)');
    var outline = theme === 'magic'
      ? '#1a0e36'
      : (theme === 'night' ? '#091124' : '#1b2c3b');
    var topSpec = theme === 'magic' ? '#e8ffff' : '#d8ffff';
    var bodyHi  = theme === 'magic' ? '#82f5ff' : (theme === 'night' ? '#7deeff' : '#6beff5');
    var bodyMid = theme === 'magic' ? '#4ec4e6' : (theme === 'night' ? '#3cb3d4' : '#35bed6');
    var belly   = theme === 'magic' ? '#ffe8a8' : '#fff0a6';
    var bellySh = theme === 'magic' ? '#e0b36a' : '#e8bd61';
    var spineCol = theme === 'magic' ? '#ffe875' : '#ffdf6b';
    var cheekCol = '#ff88b8';

    // Soft dithered floor aura around Puffer
    for (var ay = -9; ay <= 9; ay++) {
      for (var ax = -12; ax <= 12; ax++) {
        var d = Math.hypot(ax / 12, ay / 8.5);
        if (d <= 1.0) {
          var b = BAYER4[(cy + ay) & 3][(cx + ax) & 3] / 16;
          if (d < 0.58 && (1 - d) > b * 0.6) {
            px(ctx, cx + ax, cy + ay + 1, auraInner);
          } else if ((1 - d) * 1.15 > b) {
            px(ctx, cx + ax, cy + ay + 1, auraOuter);
          }
        }
      }
    }

    // Ground contact shadow right under Puffer
    for (var sy = -2; sy <= 2; sy++) {
      for (var sx = -6; sx <= 6; sx++) {
        if ((sx * sx) / 36 + (sy * sy) / 4.2 <= 1.0) {
          px(ctx, cx + sx, cy + 5 + sy, 'rgba(12, 18, 28, 0.45)');
        }
      }
    }

    // Cute spiky puffer spines radiating at 8 points
    var spines = [
      [0, -6], [-4, -5], [4, -5],
      [-6, -1], [6, -1], [-5, 3], [5, 3], [0, 5]
    ];
    for (var i = 0; i < spines.length; i++) {
      px(ctx, cx + spines[i][0], cy + spines[i][1], outline);
      px(ctx, cx + Math.round(spines[i][0] * 0.85), cy + Math.round(spines[i][1] * 0.85), spineCol);
    }
    // Bright top crown spine & side fin tips
    px(ctx, cx, cy - 6, '#fff8cc');
    px(ctx, cx - 6, cy - 1, '#fff4b8');
    px(ctx, cx + 6, cy - 1, '#fff4b8');

    // Plump oval body (radius 5×4.3) with crisp 1px dark sel-out border
    for (var py = -5; py <= 5; py++) {
      for (var pxOff = -6; pxOff <= 6; pxOff++) {
        var dm = Math.hypot(pxOff / 5.1, py / 4.2);
        if (dm <= 1.16 && dm > 0.92) {
          px(ctx, cx + pxOff, cy + py, outline);
        } else if (dm <= 0.92) {
          var col;
          if (py >= 1) {
            col = (py >= 3 || pxOff > 2) ? bellySh : belly;
          } else if (py <= -2 && pxOff <= 1) {
            col = (py === -3 && pxOff >= -2 && pxOff <= 0) ? topSpec : bodyHi;
          } else {
            col = (pxOff < 1 && py < 1) ? bodyHi : bodyMid;
          }
          px(ctx, cx + pxOff, cy + py, col);
        }
      }
    }

    // Little fluttering side fins
    px(ctx, cx - 6, cy + 1, bodyHi);
    px(ctx, cx + 6, cy + 1, bodyMid);

    // Expressive pixel eyes with white glint + rosy cheeks
    px(ctx, cx - 2, cy - 1, '#14192b');
    px(ctx, cx + 2, cy - 1, '#14192b');
    px(ctx, cx - 2, cy - 2, '#ffffff');
    px(ctx, cx + 2, cy - 2, '#ffffff');
    px(ctx, cx - 3, cy + 1, cheekCol);
    px(ctx, cx + 3, cy + 1, cheekCol);
    // Tiny smile pixel
    px(ctx, cx, cy + 1, '#995b30');
  }

  /**
   * Draws a miniature carved limestone pedestal (~14×9 px) for the Meadow ring.
   */
  function drawMiniPedestal(ctx, cx, cy, isActive) {
    var rx = 6.5;
    var ry = 2.6;
    var wallH = 3;

    // Ground contact shadow
    for (var sy = -2; sy <= 3; sy++) {
      for (var sx = -8; sx <= 8; sx++) {
        var sd = Math.hypot(sx / 7.8, (sy - 1.5) / 3.2);
        if (sd <= 1.0) {
          px(ctx, cx + sx, cy + wallH + sy, 'rgba(18, 46, 24, 0.40)');
        }
      }
    }

    // Optional soft golden active aura
    if (isActive) {
      for (var hy = -4; hy <= 6; hy++) {
        for (var hx = -9; hx <= 9; hx++) {
          var hd = Math.hypot(hx / 8.8, (hy - 1) / 5.2);
          if (hd <= 1.0 && hd > 0.65) {
            var hb = BAYER4[(cy + hy) & 3][(cx + hx) & 3] / 16;
            if ((1 - hd) * 2.2 > hb) {
              px(ctx, cx + hx, cy + hy, 'rgba(255, 224, 102, 0.42)');
            }
          }
        }
      }
    }

    var border = isActive ? '#6e4914' : '#333b2e';

    // Stone front wall
    for (var wx = -7; wx <= 7; wx++) {
      var nx = wx / rx;
      if (Math.abs(nx) > 1.04) continue;
      var edgeY = Math.round(Math.sqrt(Math.max(0, 1 - Math.min(1, nx * nx))) * ry);
      var bot = edgeY + wallH;
      for (var wy = edgeY; wy <= bot; wy++) {
        if (Math.abs(nx) > 0.90 || wy === bot) {
          px(ctx, cx + wx, cy + wy, border);
        } else {
          var wCol = wx < -2 ? '#a6997a' : (wx < 3 ? '#877a5f' : '#695f4a');
          if (wy === bot - 1) wCol = '#5c5340';
          px(ctx, cx + wx, cy + wy, wCol);
        }
      }
    }

    // Limestone top ellipse face
    for (var ty = -3; ty <= 3; ty++) {
      for (var tx = -7; tx <= 7; tx++) {
        var td = Math.hypot(tx / rx, ty / ry);
        if (td <= 1.15 && td > 0.90) {
          px(ctx, cx + tx, cy + ty, border);
        } else if (td <= 0.90) {
          var light = -tx * 0.14 - ty * 0.30;
          var col;
          if (isActive && td > 0.56 && td < 0.80) {
            col = light > 0 ? '#fff2a6' : '#ffca45';
          } else if (light > 0.25) {
            col = '#f7f1dc';
          } else if (light > -0.20) {
            col = '#dfd6ba';
          } else {
            col = '#bfb393';
          }
          px(ctx, cx + tx, cy + ty, col);
        }
      }
    }

    // Tiny rooted grass blades hugging pedestal base
    px(ctx, cx - 6, cy + wallH, '#2c7d3b');
    px(ctx, cx - 7, cy + wallH - 1, '#65c956');
    px(ctx, cx + 6, cy + wallH, '#2c7d3b');
    px(ctx, cx + 7, cy + wallH - 1, '#8de367');
  }

  /**
   * Draws a 4-point pixel sparkle / fairy star glint.
   */
  function drawSparkle(ctx, x, y, armCol, big) {
    px(ctx, x, y, '#ffffff');
    px(ctx, x - 1, y, armCol);
    px(ctx, x + 1, y, armCol);
    px(ctx, x, y - 1, armCol);
    px(ctx, x, y + 1, armCol);
    if (big) {
      px(ctx, x - 2, y, armCol);
      px(ctx, x + 2, y, armCol);
      px(ctx, x, y - 2, armCol);
      px(ctx, x, y + 2, armCol);
    }
  }

  /**
   * Draws a crisp faceted pixel-art crystal spire (for Magical Land).
   */
  function drawMiniCrystal(ctx, bx, by, cw, ch, lean, pal) {
    // Ground bounce glow
    for (var gy = -3; gy <= 2; gy++) {
      for (var gx = -cw; gx <= cw; gx++) {
        var gd = Math.hypot(gx / Math.max(2, cw), gy / 3);
        if (gd <= 1.0 && (BAYER4[(by + gy) & 3][(bx + gx) & 3] & 3) === 0) {
          px(ctx, bx + gx, by + gy, pal.glow);
        }
      }
    }
    for (var i = 0; i <= ch; i++) {
      var f = i / Math.max(1, ch);
      var y = by - i;
      var cxRow = bx + lean * f;
      var halfW = f < 0.65
        ? (cw * 0.5) * (0.92 + 0.10 * Math.sin(f * Math.PI))
        : (cw * 0.5) * (1 - (f - 0.65) / 0.35);
      var xL = Math.floor(cxRow - halfW);
      var xR = Math.ceil(cxRow + halfW);
      var ridge = cxRow - halfW * 0.15;
      for (var x = xL; x <= xR; x++) {
        if (x === xL || x === xR || i === 0 || i === ch) {
          px(ctx, x, y, pal.outline);
        } else if (x < ridge) {
          px(ctx, x, y, (x === xL + 1 && f > 0.25) ? pal.spec : pal.hi);
        } else if (Math.abs(x - ridge) <= 0.6) {
          px(ctx, x, y, pal.spec);
        } else {
          px(ctx, x, y, f > 0.6 ? pal.mid : pal.shade);
        }
      }
    }
    px(ctx, Math.round(bx + lean), Math.round(by - ch - 1), '#ffffff');
  }

  /**
   * Draws a crisp silver-rimmed dark twilight pine tree (for Night Forest).
   */
  function drawMiniNightPine(ctx, x, baseY, scale) {
    var tiers = 3;
    // Trunk
    pxRect(ctx, x - 1, baseY - Math.round(5 * scale), 3, Math.round(5 * scale), '#0c1324');
    px(ctx, x - 1, baseY - Math.round(4 * scale), '#2a3d57');

    for (var t = 0; t < tiers; t++) {
      var ty = Math.round(baseY - (3 + t * 5.2) * scale);
      var tw = Math.round((11 - t * 2.4) * scale);
      var th = Math.round((8.5 - t * 1.1) * scale);

      for (var row = 0; row <= th; row++) {
        var frac = row / Math.max(1, th);
        var halfW = Math.round(tw * frac);
        var py = ty - th + row;
        for (var dx = -halfW; dx <= halfW; dx++) {
          var isEdge = (dx === -halfW || dx === halfW || row === th);
          if (dx === -halfW && row < th) {
            // Crisp silver-blue moonlight left rim!
            px(ctx, x + dx, py, frac < 0.45 ? '#dff5ff' : '#85c8f5');
          } else if (dx === -halfW + 1 && row > 0 && row < th) {
            px(ctx, x + dx, py, '#38728a');
          } else if (isEdge) {
            px(ctx, x + dx, py, '#070e1f');
          } else if (dx < 0) {
            px(ctx, x + dx, py, t >= 1 ? '#1c475c' : '#133147');
          } else {
            px(ctx, x + dx, py, '#0c1e33');
          }
        }
      }
      // Crest moonlight tip pixel
      px(ctx, x, ty - th, '#e6f8ff');
    }
  }

  /**
   * Draws a lush pixel-art bush/tree canopy cluster in corners (for Meadow).
   */
  function drawCanopyCluster(ctx, cx, cy, r, rand) {
    var lobes = [
      [0, 0, r],
      [-r * 0.62, r * 0.18, r * 0.72],
      [r * 0.64, r * 0.22, r * 0.68],
      [-r * 0.25, -r * 0.45, r * 0.66],
      [r * 0.35, -r * 0.38, r * 0.60]
    ];
    // Soft ground drop shadow
    for (var sy = -Math.ceil(r); sy <= Math.ceil(r + 3); sy++) {
      for (var sx = -Math.ceil(r * 1.4); sx <= Math.ceil(r * 1.4); sx++) {
        var sd = Math.hypot(sx / (r * 1.35), (sy - 2.5) / (r * 0.95));
        if (sd <= 1.0 && (BAYER4[(cy + sy) & 3][(cx + sx) & 3] & 1) === 0) {
          px(ctx, cx + sx, cy + sy, 'rgba(15, 48, 25, 0.40)');
        }
      }
    }
    // Layered scalloped canopy lobes
    for (var i = 0; i < lobes.length; i++) {
      var lx = cx + lobes[i][0];
      var ly = cy + lobes[i][1];
      var lr = lobes[i][2];
      var ir = Math.ceil(lr + 1);
      for (var dy = -ir; dy <= ir; dy++) {
        for (var dx = -ir; dx <= ir; dx++) {
          var d = Math.hypot(dx / lr, dy / (lr * 0.88));
          if (d <= 1.12 && d > 0.90) {
            px(ctx, lx + dx, ly + dy, '#123d23');
          } else if (d <= 0.90) {
            var shade = -dx / lr * 0.55 - dy / lr * 0.65;
            var b = BAYER4[(Math.round(ly + dy)) & 3][(Math.round(lx + dx)) & 3];
            var col;
            if (shade > 0.42 && b < 11) col = '#9ef06e';
            else if (shade > 0.10 || (shade > -0.08 && b < 8)) col = '#65c956';
            else if (shade > -0.34 || (shade > -0.50 && b < 9)) col = '#3c9644';
            else col = '#1e5c31';
            px(ctx, lx + dx, ly + dy, col);
          }
        }
      }
    }
    // Scattered sunlit leaf highlight dots
    for (var k = 0; k < 6; k++) {
      var rx = cx + (rand() - 0.65) * r * 1.3;
      var ry = cy + (rand() - 0.7) * r * 1.0;
      px(ctx, rx, ry, k < 2 ? '#d4fa87' : '#8de367');
    }
  }

  /**
   * Draws a warm wooden lantern post with amber glow halo (for Meadow).
   */
  function drawMeadowLantern(ctx, x, baseY, armDir) {
    var postH = 14;
    var lx = x + armDir * 5;
    var ly = baseY - postH + 3;

    // Warm dithered amber light pool on grass below
    for (var gy = -5; gy <= 5; gy++) {
      for (var gx = -11; gx <= 11; gx++) {
        var gd = Math.hypot(gx / 11, gy / 5);
        if (gd <= 1.0) {
          var gb = BAYER4[(baseY + gy) & 3][(lx + gx) & 3] / 16;
          if ((1 - gd) * 0.85 > gb) {
            px(ctx, lx + gx, baseY + gy + 1, gd < 0.45 ? 'rgba(255, 224, 112, 0.34)' : 'rgba(255, 196, 76, 0.22)');
          }
        }
      }
    }

    // Soft radial amber halo around hanging lantern flame
    for (var hy = -7; hy <= 7; hy++) {
      for (var hx = -7; hx <= 7; hx++) {
        var hd = Math.hypot(hx / 7, hy / 7);
        if (hd <= 1.0) {
          var hb = BAYER4[(ly + hy) & 3][(lx + hx) & 3] / 16;
          if (hd < 0.48) {
            px(ctx, lx + hx, ly + hy, 'rgba(255, 226, 115, 0.42)');
          } else if ((1 - hd) * 1.25 > hb) {
            px(ctx, lx + hx, ly + hy, 'rgba(255, 184, 58, 0.26)');
          }
        }
      }
    }

    // Contact shadow at post base
    pxRect(ctx, x - 2, baseY, 5, 2, 'rgba(20, 42, 20, 0.48)');

    // Wooden post (dark outline + rich timber + warm inner bounce)
    pxRect(ctx, x - 1, baseY - postH, 3, postH + 1, '#2b1b12');
    pxRect(ctx, x, baseY - postH + 1, 1, postH - 1, '#7a4f2d');
    px(ctx, x + (armDir > 0 ? 1 : -1), baseY - postH + 4, '#c78c44');
    px(ctx, x + (armDir > 0 ? 1 : -1), baseY - postH + 5, '#c78c44');

    // Crossbeam arm
    var armX = armDir > 0 ? x - 1 : x - 5;
    pxRect(ctx, armX, baseY - postH, 7, 2, '#2b1b12');
    pxRect(ctx, armX + 1, baseY - postH, 5, 1, '#9c6b3d');

    // Chain + hanging lantern iron cap & warm amber glass core
    px(ctx, lx, baseY - postH + 2, '#3d332c');
    pxRect(ctx, lx - 2, ly - 1, 5, 1, '#241c1a');
    pxRect(ctx, lx - 1, ly, 3, 3, '#ff9d26');
    px(ctx, lx, ly + 1, '#fff6bd');
    px(ctx, lx, ly, '#ffd959');
    pxRect(ctx, lx - 1, ly + 3, 3, 1, '#241c1a');
  }

  // ── 1. MEADOW ARENA PREVIEW (160×88) ───────────────────────────────────
  function renderMeadow(ctx) {
    var w = PREVIEW_W;
    var h = PREVIEW_H;
    var cx = 80;
    var cy = 48;
    var rand = makeRand(5052026);

    // 1. Lush sunlit emerald grass clearing with 4×4 Bayer ordered dithering
    //    Includes exact brief palette stops (#47a849, #65c956, #8de367)
    var grassPal = [
      hexRgb('#256e39'),
      hexRgb('#358a42'),
      hexRgb('#47a849'),
      hexRgb('#65c956'),
      hexRgb('#8de367'),
      hexRgb('#b8f279'),
      hexRgb('#dcf89b')
    ];
    var sunWash = hexRgb('#ffe885');

    if (typeof ctx.createImageData === 'function') {
      var img = ctx.createImageData(w, h);
      var data = img.data;
      var maxIdx = grassPal.length - 1;

      for (var y = 0; y < h; y++) {
        var gy = (y - cy) / (h * 0.47);
        for (var x = 0; x < w; x++) {
          var gx = (x - cx) / (w * 0.49);
          var rGlade = Math.hypot((gx + 0.06) * 0.94, (gy + 0.05) * 0.98);
          var dapple = fbm(gx * 3.1 + 6.4, gy * 3.8 + 4.1);
          var beamCoord = (x / w) * 0.80 - (y / h) * 0.50;
          var sunBand = Math.exp(-Math.pow((beamCoord - 0.14) / 0.28, 2)) * 0.14;
          var grain = (hash2(x >> 1, y) - 0.5) * 0.10;

          var lum = 0.94 - Math.pow(rGlade, 1.28) * 0.68
            + (dapple - 0.5) * 0.28
            + sunBand + grain;

          var bayer = BAYER4[y & 3][x & 3] / 16;
          var scaled = clamp(lum, 0.02, 0.999) * (maxIdx - 0.05);
          var i0 = Math.min(maxIdx - 1, Math.floor(scaled));
          var pick = (scaled - i0 > bayer) ? Math.min(maxIdx, i0 + 1) : i0;
          setBufPx(data, w, h, x, y, grassPal[pick]);

          // Subtle golden-hour upper-left sunlight wash
          var sd = Math.hypot(x / (w * 0.66), y / (h * 0.72));
          if (sd < 1.0) {
            var sf = (1 - sd) * (1 - sd);
            if (sf * 0.70 > bayer * 0.45) {
              blendBufPx(data, w, h, x, y, sunWash, sf * 0.20);
            }
          }
        }
      }
      ctx.putImageData(img, 0, 0);
    } else {
      ctx.fillStyle = '#65c956';
      ctx.fillRect(0, 0, w, h);
    }

    // 2. Crisp miniature grass tufts scattered across meadow
    var tuftBase = ['#2d7d3f', '#3d9946', '#47a849'];
    var tuftTip  = ['#8de367', '#b8f279', '#dcf89b'];
    for (var gi = 0; gi < 95; gi++) {
      var tx = Math.floor(8 + rand() * (w - 16));
      var ty = Math.floor(8 + rand() * (h - 14));
      if (Math.hypot((tx - cx) / 22, (ty - cy) / 13) < 1.0) continue;
      var bc = tuftBase[gi % tuftBase.length];
      var tc = tuftTip[gi % tuftTip.length];
      px(ctx, tx, ty, bc);
      px(ctx, tx - 1, ty - 1, tc);
      if ((gi & 1) === 0) px(ctx, tx + 1, ty - 1, tc);
    }

    // 3. Warm sunlit central clearing + carved limestone sanctuary circle
    var rx = 19;
    var ry = 11;
    // Soft earthen border flecks
    for (var ef = 0; ef < 22; ef++) {
      var ea = (ef / 22) * Math.PI * 2 + (rand() - 0.5) * 0.2;
      var er = 0.96 + rand() * 0.24;
      px(ctx, cx + Math.cos(ea) * rx * er, cy + Math.sin(ea) * ry * er, ef % 2 === 0 ? '#c4b082' : '#9c875e');
    }

    for (var sy = -ry - 2; sy <= ry + 2; sy++) {
      for (var sx = -rx - 2; sx <= rx + 2; sx++) {
        var dx = sx / rx;
        var dy = sy / ry;
        var d = Math.hypot(dx, dy);
        if (d > 1.06) continue;
        var b = BAYER4[(cy + sy) & 3][(cx + sx) & 3];
        var ang = Math.atan2(dy, dx);
        var seg = (((ang + Math.PI) / (Math.PI * 2)) * 10) % 1;

        if (d > 0.96) {
          // Outer dark sel-out stone lip
          px(ctx, cx + sx, cy + sy, dy > 0.15 ? '#2d3b28' : '#5e664b');
        } else if (d >= 0.72) {
          // Carved limestone outer sanctuary ring
          var isSeam = seg < 0.06 || seg > 0.94;
          if (isSeam) {
            px(ctx, cx + sx, cy + sy, '#7c735a');
          } else {
            var lit = -dx * 0.42 - dy * 0.58;
            var scol;
            if (lit > 0.26) scol = b < 10 ? '#faf4e1' : '#ede4c7';
            else if (lit > -0.10) scol = b < 9 ? '#dfd5b4' : '#cfc29d';
            else scol = b < 8 ? '#b8ab86' : '#9c8f6d';
            px(ctx, cx + sx, cy + sy, scol);
          }
        } else if (d >= 0.62) {
          // Recessed carved inner groove with gold/aqua accents
          var isAccent = seg > 0.30 && seg < 0.70;
          px(ctx, cx + sx, cy + sy, isAccent ? (Math.floor(((ang + Math.PI) / (Math.PI * 2)) * 10) % 2 === 0 ? '#78f2ec' : '#ffe070') : '#6e6650');
        } else {
          // Warm central sanctuary medallion stones
          var litIn = -dx * 0.35 - dy * 0.45;
          var inCol = d < 0.26
            ? '#d9faee'
            : (litIn > 0.1 ? '#efe7cc' : (b < 8 ? '#d6cba9' : '#bfb38e'));
          px(ctx, cx + sx, cy + sy, inCol);
        }
      }
    }

    // 4. Four miniature stone pedestals arranged around the ring
    drawMiniPedestal(ctx, 47, 29, false);
    drawMiniPedestal(ctx, 113, 29, true);   // Active golden ring highlight!
    drawMiniPedestal(ctx, 45, 65, false);
    drawMiniPedestal(ctx, 115, 65, false);

    // 5. Scattered pastel wildflowers (pink, gold, aqua)
    var flowers = [
      [33, 52, '#ff8ec6', '#ffd6eb'], [36, 55, '#ffe066', '#fff8c2'],
      [56, 73, '#ff8ec6', '#ffd6eb'], [61, 75, '#6ff2ff', '#d4fcff'],
      [101, 74, '#ffe066', '#fff8c2'], [125, 53, '#ff8ec6', '#ffd6eb'],
      [129, 50, '#6ff2ff', '#d4fcff'], [63, 18, '#ffe066', '#fff8c2'],
      [96, 17, '#ff8ec6', '#ffd6eb'], [99, 20, '#6ff2ff', '#d4fcff'],
      [27, 68, '#ffe066', '#fff8c2'], [133, 66, '#ff8ec6', '#ffd6eb'],
      [78, 77, '#6ff2ff', '#d4fcff'], [84, 75, '#ffe066', '#fff8c2'],
      [32, 24, '#6ff2ff', '#d4fcff'], [126, 23, '#ffe066', '#fff8c2']
    ];
    for (var fi = 0; fi < flowers.length; fi++) {
      var fl = flowers[fi];
      px(ctx, fl[0], fl[1] + 1, '#266b36');
      px(ctx, fl[0] - 1, fl[1], fl[2]);
      px(ctx, fl[0] + 1, fl[1], fl[2]);
      px(ctx, fl[0], fl[1] - 1, fl[2]);
      px(ctx, fl[0], fl[1], fl[3]);
    }

    // 6. Two warm wooden lantern posts with amber glow halos
    drawMeadowLantern(ctx, 22, 46, 1);
    drawMeadowLantern(ctx, 138, 46, -1);

    // 7. Tiny glowing aqua/gold pixel Puffer silhouette in the center
    drawMiniPuffer(ctx, cx, cy - 2, 'meadow');

    // 8. Lush shaded tree/bush canopy corners
    drawCanopyCluster(ctx, 7, 5, 13, rand);
    drawCanopyCluster(ctx, 153, 5, 13, rand);
    drawCanopyCluster(ctx, 6, 84, 12, rand);
    drawCanopyCluster(ctx, 154, 84, 12, rand);

    // Subtle sunlit firefly / pollen sparkles in clearing
    drawSparkle(ctx, 64, 34, '#fff4a6', false);
    drawSparkle(ctx, 97, 36, '#8ff7ff', false);
    drawSparkle(ctx, 80, 22, '#fff4a6', false);
  }

  // ── 2. MAGICAL LAND ARENA PREVIEW (160×88) ─────────────────────────────
  function renderMagicFallback(ctx) {
    var w = PREVIEW_W;
    var h = PREVIEW_H;
    var cx = 80;
    var cy = 48;
    var rand = makeRand(902711);

    var turfPal = [
      hexRgb('#1e1345'),
      hexRgb('#2f1f63'),
      hexRgb('#4a2e85'),
      hexRgb('#6d45ad'),
      hexRgb('#9b6ad6'),
      hexRgb('#c894f5')
    ];
    var aquaGlow = hexRgb('#78e8e6');
    var magGlow  = hexRgb('#e682d6');

    if (typeof ctx.createImageData === 'function') {
      var img = ctx.createImageData(w, h);
      var data = img.data;
      var maxIdx = turfPal.length - 1;

      for (var y = 0; y < h; y++) {
        var gy = (y - cy) / (h * 0.45);
        for (var x = 0; x < w; x++) {
          var gx = (x - cx) / (w * 0.48);
          var rGlade = Math.hypot(gx * 0.94, gy * 0.98);
          var dapple = fbm(gx * 3.4 + 4.3, gy * 4.2 + 9.1);
          var lum = 0.94 - Math.pow(rGlade, 1.26) * 0.78 + (dapple - 0.5) * 0.30;
          var bayer = BAYER4[y & 3][x & 3] / 16;
          var scaled = clamp(lum, 0.02, 0.999) * (maxIdx - 0.05);
          var i0 = Math.min(maxIdx - 1, Math.floor(scaled));
          var pick = (scaled - i0 > bayer) ? Math.min(maxIdx, i0 + 1) : i0;
          setBufPx(data, w, h, x, y, turfPal[pick]);

          // Center pastel-aqua arcane wash
          var cDist = Math.hypot((x - cx) / (w * 0.24), (y - cy) / (h * 0.25));
          if (cDist < 1.0) {
            var cf = (1 - cDist) * (1 - cDist);
            if (cf * 0.90 > bayer * 0.50) {
              blendBufPx(data, w, h, x, y, aquaGlow, cf * 0.44);
            }
          }
          // Upper-right warm magenta aurora wash
          var mDist = Math.hypot((x - w * 0.84) / (w * 0.44), (y - h * 0.16) / (h * 0.40));
          if (mDist < 1.0) {
            var mf = (1 - mDist) * (1 - mDist);
            if (mf * 0.65 > bayer * 0.48) {
              blendBufPx(data, w, h, x, y, magGlow, mf * 0.28);
            }
          }
        }
      }
      ctx.putImageData(img, 0, 0);
    } else {
      ctx.fillStyle = '#4a2e85';
      ctx.fillRect(0, 0, w, h);
    }

    // Scattered star-petals & luminous grass tufts
    var petals = ['#ff8ae2', '#78f5ff', '#ffe875', '#fff6ff'];
    for (var i = 0; i < 65; i++) {
      var sx = Math.floor(6 + rand() * (w - 12));
      var sy = Math.floor(6 + rand() * (h - 12));
      if (Math.hypot((sx - cx) / 21, (sy - cy) / 13) < 1.0) continue;
      px(ctx, sx, sy, petals[i % petals.length]);
    }

    // Carved pearl-marble & amethyst center sanctuary base
    for (var sy2 = -12; sy2 <= 12; sy2++) {
      for (var sx2 = -20; sx2 <= 20; sx2++) {
        var d = Math.hypot(sx2 / 19, sy2 / 11);
        if (d > 1.05) continue;
        if (d > 0.95) {
          px(ctx, cx + sx2, cy + sy2, '#1a0e36');
        } else if (d >= 0.74) {
          px(ctx, cx + sx2, cy + sy2, (-sx2 - sy2 > 0) ? '#ebe0ff' : '#9a82cc');
        } else {
          px(ctx, cx + sx2, cy + sy2, d < 0.36 ? '#78e8e6' : '#4a2e85');
        }
      }
    }
  }

  function overlayMagicHighlights(ctx) {
    var cx = 80;
    var cy = 48;

    // 1. Glowing cyan/violet center rune ring highlights
    var rx = 19;
    var ry = 11;
    // Soft glowing outer aura around rune ring
    for (var ay = -ry - 4; ay <= ry + 4; ay++) {
      for (var ax = -rx - 5; ax <= rx + 5; ax++) {
        var ad = Math.hypot(ax / (rx + 4), ay / (ry + 3));
        if (ad <= 1.0 && ad >= 0.74) {
          var ab = BAYER4[(cy + ay) & 3][(cx + ax) & 3] / 16;
          if ((1 - ad) * 3.0 > ab) {
            px(ctx, cx + ax, cy + ay, ((ax + ay) & 1) === 0 ? 'rgba(120, 245, 255, 0.32)' : 'rgba(200, 148, 245, 0.30)');
          }
        }
      }
    }

    // Crisp luminous cyan/violet/gold rune ring pixels
    var steps = 36;
    for (var s = 0; s < steps; s++) {
      var a = (s / steps) * Math.PI * 2;
      var rpx = Math.round(cx + Math.cos(a) * rx * 0.80);
      var rpy = Math.round(cy + Math.sin(a) * ry * 0.80);
      var rCol = (s % 3 === 0) ? '#78f5ff' : (s % 3 === 1 ? '#e2a8ff' : '#ffe875');
      px(ctx, rpx, rpy, rCol);
    }
    // 4 glowing cardinal anchor gems on sanctuary ring
    var gems = [
      [cx - 14, cy - 6, '#78f5ff'],
      [cx + 14, cy - 6, '#ff8ae2'],
      [cx - 14, cy + 6, '#ffe875'],
      [cx + 14, cy + 6, '#78f5ff']
    ];
    for (var gi = 0; gi < gems.length; gi++) {
      var gm = gems[gi];
      px(ctx, gm[0], gm[1] - 1, '#ffffff');
      px(ctx, gm[0] - 1, gm[1], gm[2]);
      px(ctx, gm[0] + 1, gm[1], gm[2]);
      px(ctx, gm[0], gm[1], '#ffffff');
    }

    // 2. Crisp luminous crystal spires in corners so it reads unmistakably magical at 160×88
    var cryAqua = { outline: '#142442', shade: '#2c7ea6', mid: '#48c8de', hi: '#8af7ff', spec: '#ecffff', glow: 'rgba(120,245,255,0.34)' };
    var cryMag  = { outline: '#2b0f38', shade: '#7a2c8a', mid: '#c44ec7', hi: '#ff8ae2', spec: '#ffe8fa', glow: 'rgba(255,138,226,0.34)' };
    var cryGold = { outline: '#331d14', shade: '#a66b28', mid: '#e0a843', hi: '#ffe47a', spec: '#fff9d6', glow: 'rgba(255,232,117,0.32)' };

    drawMiniCrystal(ctx, 12, 26, 7, 19, 2, cryAqua);
    drawMiniCrystal(ctx, 21, 29, 5, 13, 4, cryMag);
    drawMiniCrystal(ctx, 148, 25, 7, 20, -2, cryMag);
    drawMiniCrystal(ctx, 139, 28, 5, 13, -3, cryAqua);
    drawMiniCrystal(ctx, 10, 84, 8, 18, 2, cryMag);
    drawMiniCrystal(ctx, 19, 86, 5, 12, 4, cryGold);
    drawMiniCrystal(ctx, 150, 84, 8, 19, -2, cryAqua);
    drawMiniCrystal(ctx, 141, 86, 5, 12, -3, cryGold);

    // Floating side crystal lantern glints
    drawSparkle(ctx, 28, 46, '#78f5ff', true);
    drawSparkle(ctx, 132, 46, '#ff8ae2', true);

    // 3. Tiny glowing Puffer silhouette in center
    drawMiniPuffer(ctx, cx, cy - 2, 'magic');

    // 4. Bright fairy sparkles & stardust across the glade
    drawSparkle(ctx, 46, 22, '#78f5ff', true);
    drawSparkle(ctx, 114, 21, '#ffe875', true);
    drawSparkle(ctx, 52, 68, '#ff8ae2', false);
    drawSparkle(ctx, 110, 67, '#78f5ff', false);
    drawSparkle(ctx, 80, 14, '#ff8ae2', true);
    drawSparkle(ctx, 64, 34, '#ffe875', false);
    drawSparkle(ctx, 98, 35, '#78f5ff', false);
    drawSparkle(ctx, 36, 62, '#ffe875', false);
    drawSparkle(ctx, 124, 62, '#ff8ae2', false);
  }

  function renderMagic(ctx) {
    var live = getLiveArena('magic');
    var usedLive = false;

    if (live) {
      var stage = createOffscreen(STAGE_W, STAGE_H);
      var sctx = stage && stage.getContext && stage.getContext('2d');
      if (sctx) {
        try {
          sctx.imageSmoothingEnabled = false;
          live.bake(sctx, STAGE_W, STAGE_H, {});
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(stage, 0, 0, PREVIEW_W, PREVIEW_H);
          usedLive = true;
        } catch (_) {
          usedLive = false;
        }
      }
    }

    if (!usedLive) {
      renderMagicFallback(ctx);
    }

    overlayMagicHighlights(ctx);
    return usedLive;
  }

  // ── 3. NIGHT FOREST ARENA PREVIEW (160×88) ─────────────────────────────
  function renderNightFallback(ctx) {
    var w = PREVIEW_W;
    var h = PREVIEW_H;
    var cx = 80;
    var cy = 48;

    var turfRamp = [
      hexRgb('#081022'),
      hexRgb('#0f1f38'),
      hexRgb('#17334d'),
      hexRgb('#204b5e'),
      hexRgb('#2e6e73'),
      hexRgb('#4f968a'),
      hexRgb('#7cc4ad')
    ];
    var amberRgb = hexRgb('#f2b646');

    var lanterns = [
      { x: 28, y: 27 },
      { x: 132, y: 27 },
      { x: 24, y: 68 },
      { x: 136, y: 68 }
    ];

    if (typeof ctx.createImageData === 'function') {
      var img = ctx.createImageData(w, h);
      var data = img.data;
      var maxIdx = turfRamp.length - 1;

      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          var dx = (x - cx) / (w * 0.44);
          var dy = (y - (cy - 1)) / (h * 0.42);
          var d = Math.hypot(dx, dy);
          var patch = Math.sin(x * 0.08 + Math.cos(y * 0.09)) * 0.05;
          var moonFocus = Math.exp(-(dx * dx * 3.8 + dy * dy * 4.2));
          var val = (1.04 - d * 1.04) + patch + moonFocus * 0.22;

          var bayer = BAYER4[y & 3][x & 3] / 16;
          var scaled = clamp(val, 0, 0.999) * maxIdx;
          var i0 = Math.min(maxIdx - 1, Math.floor(scaled));
          var pick = (scaled - i0 > bayer) ? Math.min(maxIdx, i0 + 1) : i0;
          setBufPx(data, w, h, x, y, turfRamp[pick]);

          // Warm amber dithered lantern pools
          var warm = 0;
          for (var li = 0; li < lanterns.length; li++) {
            var ld = Math.hypot((x - lanterns[li].x) / 22, (y - (lanterns[li].y + 3)) / 12);
            if (ld < 1.0) {
              var lw = (1 - ld) * (1 - ld);
              if (lw > warm) warm = lw;
            }
          }
          if (warm > 0.05 && warm * 0.92 > bayer * 0.55) {
            blendBufPx(data, w, h, x, y, amberRgb, warm * 0.55);
          }
        }
      }
      ctx.putImageData(img, 0, 0);
    } else {
      ctx.fillStyle = '#0f1f38';
      ctx.fillRect(0, 0, w, h);
    }

    // Subtle diagonal silver-blue moonbeam
    ctx.save();
    ctx.fillStyle = 'rgba(176, 226, 255, 0.08)';
    ctx.beginPath();
    ctx.moveTo(58, 0);
    ctx.lineTo(94, 0);
    ctx.lineTo(116, h);
    ctx.lineTo(74, h);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Central moonlit carved runic flagstone medallion
    for (var sy = -11; sy <= 11; sy++) {
      for (var sx = -20; sx <= 20; sx++) {
        var sd = Math.hypot(sx / 19, sy / 10.5);
        if (sd > 1.05) continue;
        if (sd > 0.94) {
          px(ctx, cx + sx, cy + sy, '#0b1626');
        } else if (sd >= 0.48) {
          var lit = -sx * 0.04 - sy * 0.07;
          px(ctx, cx + sx, cy + sy, lit > 0.25 ? '#7c99b0' : (lit > -0.15 ? '#546e87' : '#384c66'));
        } else {
          px(ctx, cx + sx, cy + sy, sd > 0.42 ? '#142236' : '#68849e');
        }
      }
    }
  }

  function overlayNightHighlights(ctx) {
    var cx = 80;
    var cy = 48;

    // 1. Silver-rimmed dark twilight pines framing perimeter corners
    drawMiniNightPine(ctx, 11, 22, 1.05);
    drawMiniNightPine(ctx, 24, 15, 0.80);
    drawMiniNightPine(ctx, 149, 22, 1.05);
    drawMiniNightPine(ctx, 136, 15, 0.80);
    drawMiniNightPine(ctx, 8, 84, 1.00);
    drawMiniNightPine(ctx, 152, 84, 1.00);

    // 2. Crisp warm amber camp lantern pools & glowing lantern flames
    var lanterns = [
      { x: 29, y: 24, dir:  1 },
      { x: 131, y: 24, dir: -1 },
      { x: 25, y: 66, dir:  1 },
      { x: 135, y: 66, dir: -1 }
    ];
    for (var li = 0; li < lanterns.length; li++) {
      var l = lanterns[li];
      var bx = l.x + l.dir * 3;
      var by = l.y - 5;

      // Ground warm amber pool glow
      for (var py = -4; py <= 5; py++) {
        for (var pxOff = -11; pxOff <= 11; pxOff++) {
          var pd = Math.hypot(pxOff / 11, py / 5);
          if (pd <= 1.0) {
            var pb = BAYER4[(l.y + py) & 3][(bx + pxOff) & 3] / 16;
            if ((1 - pd) * 0.85 > pb) {
              px(ctx, bx + pxOff, l.y + py + 2, pd < 0.48 ? 'rgba(255, 206, 94, 0.34)' : 'rgba(235, 148, 42, 0.22)');
            }
          }
        }
      }

      // Lantern flame halo
      for (var hy = -6; hy <= 6; hy++) {
        for (var hx = -6; hx <= 6; hx++) {
          var hd = Math.hypot(hx / 6, hy / 6);
          if (hd <= 1.0) {
            var hb = BAYER4[(by + hy) & 3][(bx + hx) & 3] / 16;
            if (hd < 0.45) {
              px(ctx, bx + hx, by + hy, 'rgba(255, 224, 108, 0.44)');
            } else if ((1 - hd) * 1.2 > hb) {
              px(ctx, bx + hx, by + hy, 'rgba(255, 168, 52, 0.26)');
            }
          }
        }
      }

      // Timber post + iron lantern flame core
      pxRect(ctx, l.x, l.y - 8, 2, 9, '#2e1f17');
      pxRect(ctx, l.dir > 0 ? l.x : l.x - 3, l.y - 8, 5, 1, '#5e402a');
      pxRect(ctx, bx - 1, by - 1, 3, 3, '#ff9421');
      px(ctx, bx, by, '#fff8c4');
    }

    // 3. Subtle silver-cyan carved moon-rune ring glints in center
    for (var s = 0; s < 16; s++) {
      var a = (s / 16) * Math.PI * 2;
      px(ctx, Math.round(cx + Math.cos(a) * 14), Math.round(cy + Math.sin(a) * 7.8), s % 2 === 0 ? '#a8f0ff' : '#65c9e8');
    }

    // 4. Glowing center Puffer silhouette
    drawMiniPuffer(ctx, cx, cy - 2, 'night');

    // 5. Warm amber & aqua firefly glow clusters drifting over the moonlit clearing
    var fireflies = [
      [48, 36, false, true], [54, 32, false, false], [44, 42, true, false],
      [112, 34, false, true], [118, 40, false, false], [107, 29, true, false],
      [56, 66, false, true], [63, 70, false, false], [49, 72, true, false],
      [104, 65, false, true], [111, 70, true, false], [97, 73, false, false],
      [78, 17, false, true], [86, 21, true, false], [68, 22, false, false],
      [39, 53, false, false], [122, 52, false, true]
    ];
    for (var fi = 0; fi < fireflies.length; fi++) {
      var ff = fireflies[fi];
      var fx = ff[0];
      var fy = ff[1];
      var isAqua = ff[2];
      var isBig = ff[3];
      var haloCol = isAqua ? 'rgba(97, 245, 255, 0.30)' : 'rgba(255, 216, 77, 0.34)';
      var midCol  = isAqua ? '#61f5ff' : '#ffd84d';
      var coreCol = isAqua ? '#e6ffff' : '#fff9cc';

      var hr = isBig ? 3 : 2;
      for (var dy = -hr; dy <= hr; dy++) {
        for (var dx = -hr; dx <= hr; dx++) {
          if (dx * dx + dy * dy <= hr * hr) {
            px(ctx, fx + dx, fy + dy, haloCol);
          }
        }
      }
      if (isBig) {
        px(ctx, fx - 1, fy, midCol);
        px(ctx, fx + 1, fy, midCol);
        px(ctx, fx, fy - 1, midCol);
        px(ctx, fx, fy + 1, midCol);
      }
      px(ctx, fx, fy, coreCol);
    }
  }

  function renderNight(ctx) {
    var live = getLiveArena('night');
    var usedLive = false;

    if (live) {
      var stage = createOffscreen(STAGE_W, STAGE_H);
      var sctx = stage && stage.getContext && stage.getContext('2d');
      if (sctx) {
        try {
          sctx.imageSmoothingEnabled = false;
          live.bake(sctx, STAGE_W, STAGE_H, {});
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(stage, 0, 0, PREVIEW_W, PREVIEW_H);
          usedLive = true;
        } catch (_) {
          usedLive = false;
        }
      }
    }

    if (!usedLive) {
      renderNightFallback(ctx);
    }

    overlayNightHighlights(ctx);
    return usedLive;
  }

  // ── 4. RANDOM ARENA PREVIEW (3-Way Diagonal Split + Golden '?' Crest) ──
  function drawCrispDiagonalDivider(ctx, xTop, xBot) {
    var h = PREVIEW_H;
    for (var y = 0; y < h; y++) {
      var x = Math.round(xTop + (xBot - xTop) * (y / (h - 1)));
      // Crisp 2px dark-plum framing + 2px luminous gold core
      px(ctx, x - 2, y, '#241136');
      px(ctx, x - 1, y, y < h * 0.45 ? '#fff2a6' : '#ffd859');
      px(ctx, x,     y, y < h * 0.35 ? '#ffd859' : '#e69f24');
      px(ctx, x + 1, y, '#241136');
    }
  }

  function drawRandomMedallion(ctx, cx, cy) {
    var r = 13;

    // Soft golden outer glow halo
    for (var gy = -r - 4; gy <= r + 4; gy++) {
      for (var gx = -r - 4; gx <= r + 4; gx++) {
        var gd = Math.hypot(gx, gy) / (r + 4);
        if (gd <= 1.0 && gd > 0.72) {
          var gb = BAYER4[(cy + gy) & 3][(cx + gx) & 3] / 16;
          if ((1 - gd) * 3.1 > gb) {
            px(ctx, cx + gx, cy + gy, 'rgba(255, 218, 92, 0.34)');
          }
        }
      }
    }

    // Crisp dark-plum circular/octagonal medallion with golden rim
    for (var dy = -r - 1; dy <= r + 1; dy++) {
      for (var dx = -r - 1; dx <= r + 1; dx++) {
        var d = Math.hypot(dx, dy);
        if (d > r + 0.5) continue;
        if (d > r - 0.6) {
          // Outer dark-plum outline
          px(ctx, cx + dx, cy + dy, '#150824');
        } else if (d > r - 2.2) {
          // Gold bezel rim (lit upper-left, warm gold lower-right)
          var lit = -dx - dy;
          px(ctx, cx + dx, cy + dy, lit > 4 ? '#fff6bd' : (lit > -4 ? '#ffd859' : '#d6881c'));
        } else if (d > r - 3.2) {
          // Inner recessed plum groove
          px(ctx, cx + dx, cy + dy, '#432066');
        } else {
          // Dark-plum medallion interior with subtle radial depth
          var b = BAYER4[(cy + dy) & 3][(cx + dx) & 3];
          var innerCol = (d < 6.5 && b < 9) ? '#361a54' : (d < 8.5 ? '#281240' : '#1e0d30');
          px(ctx, cx + dx, cy + dy, innerCol);
        }
      }
    }

    // Crisp pixel-art golden '?' crest (9×13 bitmap)
    var qGlyph = [
      '..#####..',
      '.#######.',
      '##.....##',
      '##.....##',
      '......##.',
      '.....##..',
      '....##...',
      '...##....',
      '...##....',
      '.........',
      '...##....',
      '...##....'
    ];
    var ox = cx - 4;
    var oy = cy - 6;

    // 1px dark drop shadow
    for (var ry = 0; ry < qGlyph.length; ry++) {
      var row = qGlyph[ry];
      for (var rx = 0; rx < row.length; rx++) {
        if (row.charAt(rx) === '#') {
          px(ctx, ox + rx + 1, oy + ry + 1, '#10051c');
        }
      }
    }
    // Shaded golden '?' pixels
    for (var ry2 = 0; ry2 < qGlyph.length; ry2++) {
      var row2 = qGlyph[ry2];
      for (var rx2 = 0; rx2 < row2.length; rx2++) {
        if (row2.charAt(rx2) === '#') {
          var qCol = ry2 <= 1
            ? '#fff9cc'
            : (ry2 <= 4 ? '#ffe066' : (ry2 <= 8 ? '#ffbf36' : (ry2 === 10 ? '#fff2a6' : '#f29f24')));
          px(ctx, ox + rx2, oy + ry2, qCol);
        }
      }
    }

    // Tiny golden crest glints on medallion rim
    drawSparkle(ctx, cx + 10, cy - 9, '#ffe875', false);
    drawSparkle(ctx, cx - 10, cy + 9, '#ffe875', false);
  }

  function renderRandom(ctx) {
    var w = PREVIEW_W;
    var h = PREVIEW_H;
    var meadowCv = getCachedCanvas('meadow');
    var magicCv  = getCachedCanvas('magic');
    var nightCv  = getCachedCanvas('night');

    // Parallel diagonal split coordinates (meadow left, magic center, night right)
    var x1Top = 64, x1Bot = 40;
    var x2Top = 120, x2Bot = 96;

    ctx.imageSmoothingEnabled = false;

    // Left slice: Meadow
    if (meadowCv) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(x1Top, 0);
      ctx.lineTo(x1Bot, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(meadowCv, 0, 0, w, h);
      ctx.restore();
    }

    // Center slice: Magical Land
    if (magicCv) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x1Top, 0);
      ctx.lineTo(x2Top, 0);
      ctx.lineTo(x2Bot, h);
      ctx.lineTo(x1Bot, h);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(magicCv, 0, 0, w, h);
      ctx.restore();
    }

    // Right slice: Night Forest
    if (nightCv) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x2Top, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w, h);
      ctx.lineTo(x2Bot, h);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(nightCv, 0, 0, w, h);
      ctx.restore();
    }

    // Crisp 2px dark-plum + gold diagonal divider lines
    drawCrispDiagonalDivider(ctx, x1Top, x1Bot);
    drawCrispDiagonalDivider(ctx, x2Top, x2Bot);

    // Centered pixel-art golden '?' crest in a dark-plum medallion
    drawRandomMedallion(ctx, Math.round(w * 0.5), Math.round(h * 0.5));
  }

  // ── Cache Management & Public API ──────────────────────────────────────
  function normalizeArenaId(arenaId) {
    var id = String(arenaId || 'meadow').trim().toLowerCase();
    if (id === 'meadow' || id === 'magic' || id === 'night' || id === 'random') {
      return id;
    }
    return 'meadow';
  }

  function currentSig(id) {
    if (id === 'magic') return getLiveArena('magic') ? 'live' : 'fb';
    if (id === 'night') return getLiveArena('night') ? 'live' : 'fb';
    if (id === 'random') {
      return (getLiveArena('magic') ? '1' : '0') + ':' + (getLiveArena('night') ? '1' : '0');
    }
    return 'static';
  }

  function getCachedCanvas(arenaId) {
    var id = normalizeArenaId(arenaId);
    var sig = currentSig(id);
    var entry = previewCache.get(id);
    if (entry && entry.sig === sig && entry.canvas) {
      return entry.canvas;
    }

    var off = createOffscreen(PREVIEW_W, PREVIEW_H);
    if (!off) return null;
    var offCtx = off.getContext && off.getContext('2d');
    if (!offCtx) return null;

    offCtx.imageSmoothingEnabled = false;
    offCtx.clearRect(0, 0, PREVIEW_W, PREVIEW_H);

    if (id === 'meadow') {
      renderMeadow(offCtx);
    } else if (id === 'magic') {
      renderMagic(offCtx);
    } else if (id === 'night') {
      renderNight(offCtx);
    } else if (id === 'random') {
      renderRandom(offCtx);
    }

    previewCache.set(id, { canvas: off, sig: sig });
    return off;
  }

  /**
   * Renders a single cached 160×88 HD-2D arena preview onto `canvas`.
   */
  function renderOne(canvas, arenaId) {
    if (!canvas || typeof canvas.getContext !== 'function') return false;
    var ctx = canvas.getContext('2d');
    if (!ctx) return false;

    if (!canvas.width || !canvas.height) {
      canvas.width = PREVIEW_W;
      canvas.height = PREVIEW_H;
    }

    var cached = getCachedCanvas(arenaId);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (cached) {
      ctx.drawImage(cached, 0, 0, canvas.width, canvas.height);
      return true;
    }

    // Ultra-minimal fallback when offscreen canvas creation is unavailable
    var id = normalizeArenaId(arenaId);
    if (id === 'meadow') renderMeadow(ctx);
    else if (id === 'magic') renderMagic(ctx);
    else if (id === 'night') renderNight(ctx);
    else renderRandom(ctx);
    return true;
  }

  /**
   * Finds every `canvas[data-arena-preview]` inside `rootEl || document`
   * and renders the corresponding cached preview into each canvas.
   */
  function renderAll(rootEl) {
    var container = rootEl || (typeof document !== 'undefined' ? document : null);
    if (!container || typeof container.querySelectorAll !== 'function') return 0;

    var nodes = container.querySelectorAll('canvas[data-arena-preview]');
    var count = 0;
    for (var i = 0; i < nodes.length; i++) {
      var cv = nodes[i];
      var aid = (cv.dataset && cv.dataset.arenaPreview)
        || (typeof cv.getAttribute === 'function' ? cv.getAttribute('data-arena-preview') : null)
        || 'meadow';
      if (renderOne(cv, aid)) count++;
    }
    return count;
  }

  var api = {
    renderOne: renderOne,
    renderAll: renderAll
  };

  if (root) {
    root.PP_ARENA_PREVIEWS = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
