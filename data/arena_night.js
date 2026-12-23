/* ============================================================================
 *  HD-2D Arena: Night Forest (Moonlit Clearing)
 *  Self-contained arena module registered on window.PP_ARENAS.night
 *  Contract: id, name, icon, lights, scrimOpacity, bake, render, drawPad
 * ============================================================================ */
(function () {
  'use strict';

  var NGT_BAYER4 = [
    [0,  8,  2, 10],
    [12, 4, 14,  6],
    [3, 11,  1,  9],
    [15, 7, 13,  5]
  ];

  // Deep midnight-indigo -> pine-teal -> silver-emerald -> crisp moonlit center
  var NGT_TURF_RAMP = [
    [8,  16, 34],   // #081022
    [15, 31, 56],   // #0f1f38
    [23, 51, 77],   // #17334d
    [32, 75, 94],   // #204b5e
    [46, 110, 115], // #2e6e73
    [79, 150, 138], // #4f968a
    [124, 196, 173] // #7cc4ad
  ];

  // Warm amber lantern light pool ramp blended via Bayer dithering
  var NGT_AMBER_RAMP = [
    [72, 46, 20],
    [122, 76, 24],
    [176, 112, 32],
    [224, 154, 48],
    [252, 206, 98]
  ];

  function NGT_rng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function NGT_clamp(v, a, b) {
    return v < a ? a : (v > b ? b : v);
  }

  function NGT_pxRect(ctx, x, y, w, h, col) {
    ctx.fillStyle = col;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  function NGT_rgb(c) {
    return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')';
  }

  function NGT_mixRgb(a, b, t) {
    var k = NGT_clamp(t, 0, 1);
    return [
      Math.round(a[0] + (b[0] - a[0]) * k),
      Math.round(a[1] + (b[1] - a[1]) * k),
      Math.round(a[2] + (b[2] - a[2]) * k)
    ];
  }

  function NGT_clearDist(x, y, cx, cy, rx, ry) {
    var dx = (x - cx) / rx;
    var dy = (y - cy) / ry;
    var ang = Math.atan2(dy, dx);
    var wob = Math.sin(ang * 3 + 0.6) * 0.045 + Math.cos(ang * 5 - 0.8) * 0.03 + Math.sin(ang * 7 + 1.9) * 0.015;
    return Math.hypot(dx, dy) + wob;
  }

  function NGT_drawGroundDither(ctx, w, h, cx, cy, rx, ry, lanterns, pSize) {
    var gw = Math.max(1, Math.ceil(w / pSize));
    var gh = Math.max(1, Math.ceil(h / pSize));
    var offCv = null;
    if (typeof document !== 'undefined' && document.createElement) {
      offCv = document.createElement('canvas');
      offCv.width = gw;
      offCv.height = gh;
    }
    var gctx = offCv ? offCv.getContext('2d') : null;
    if (!gctx || typeof gctx.createImageData !== 'function') {
      // Fallback for ultra-minimal mock contexts
      var grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, Math.max(rx, ry));
      grad.addColorStop(0, '#7cc4ad');
      grad.addColorStop(0.32, '#4f968a');
      grad.addColorStop(0.56, '#204b5e');
      grad.addColorStop(0.8, '#0f1f38');
      grad.addColorStop(1, '#081022');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      return;
    }

    var img = gctx.createImageData(gw, gh);
    var data = img.data;
    var maxIdx = NGT_TURF_RAMP.length - 1;
    var invRx = 1 / rx;
    var invRy = 1 / ry;

    for (var gy = 0; gy < gh; gy++) {
      var wy = (gy + 0.5) * pSize;
      var byRow = NGT_BAYER4[gy & 3];
      for (var gx = 0; gx < gw; gx++) {
        var wx = (gx + 0.5) * pSize;
        var bayer = byRow[gx & 3] / 16 - 0.5;

        // Slightly offset moonlit center pool for subtle elevated directional light
        var d = NGT_clearDist(wx, wy, cx, cy - h * 0.015, rx, ry);
        // Subtle organic patch variation
        var patch = Math.sin(wx * 0.019 + Math.cos(wy * 0.023)) * 0.05 +
                    Math.cos(wy * 0.031 - wx * 0.013) * 0.04;
        var moonFocus = Math.exp(-((wx - cx) * (wx - cx) * invRx * invRx * 4.2 +
                                   (wy - (cy - h * 0.02)) * (wy - (cy - h * 0.02)) * invRy * invRy * 4.8));

        var turfVal = (1.06 - d * 1.02) + patch + moonFocus * 0.24;
        var scaled = NGT_clamp(turfVal, 0, 1) * maxIdx + bayer * 0.92;
        var idx = NGT_clamp(Math.round(scaled), 0, maxIdx);
        var col = NGT_TURF_RAMP[idx];

        // Warm amber Bayer-dithered lantern ground light pools
        var warm = 0;
        for (var li = 0; li < lanterns.length; li++) {
          var l = lanterns[li];
          var ldx = (wx - l.x) / l.poolRx;
          var ldy = (wy - (l.y + l.poolOffY)) / l.poolRy;
          var ld2 = ldx * ldx + ldy * ldy;
          if (ld2 < 1.25) {
            var lw = Math.pow(NGT_clamp(1 - ld2 / 1.25, 0, 1), 1.45);
            if (lw > warm) warm = lw;
          }
        }

        if (warm > 0.03) {
          var wStep = warm * (NGT_AMBER_RAMP.length - 1) + bayer * 0.85;
          var wIdx = NGT_clamp(Math.round(wStep), 0, NGT_AMBER_RAMP.length - 1);
          var blend = NGT_clamp(warm * 0.86 + bayer * 0.28, 0, 0.84);
          col = NGT_mixRgb(col, NGT_AMBER_RAMP[wIdx], blend);
        }

        // Gentle moonlight corner vignette for depth
        var vig = NGT_clamp((Math.hypot((wx - cx) / (w * 0.62), (wy - cy) / (h * 0.62)) - 0.72) * 0.85, 0, 0.58);
        if (vig > 0) {
          col = NGT_mixRgb(col, [5, 10, 22], vig);
        }

        var pi = (gy * gw + gx) * 4;
        data[pi] = col[0];
        data[pi + 1] = col[1];
        data[pi + 2] = col[2];
        data[pi + 3] = 255;
      }
    }

    gctx.putImageData(img, 0, 0);
    var prevSmooth = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(offCv, 0, 0, w, h);
    ctx.imageSmoothingEnabled = prevSmooth;
  }

  function NGT_drawRunicFlagstone(ctx, cx, cy, rx, ry, p, rand) {
    // 2.5D foreshortened circular clearing floor directly beneath the central 3D Puffer
    var steps = 42;
    var outerR = rx * 1.08;
    var outerRy = ry * 1.08;

    // Soft mossy recessed bed
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy + p, outerR, outerRy, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#0c1b29';
    ctx.fill();

    // Outer moss border speckles
    for (var m = 0; m < 64; m++) {
      var ma = (m / 64) * Math.PI * 2 + (rand() - 0.5) * 0.1;
      var mr = 0.94 + rand() * 0.22;
      var mx = cx + Math.cos(ma) * rx * mr;
      var my = cy + Math.sin(ma) * ry * mr;
      NGT_pxRect(ctx, mx, my, p * (1 + (rand() > 0.5 ? 1 : 0)), p, rand() > 0.45 ? '#2c6e69' : '#4a9484');
    }

    // Ring of weathered moonlit wedge flagstones
    var slabCount = 12;
    for (var i = 0; i < slabCount; i++) {
      var a0 = (i / slabCount) * Math.PI * 2 + 0.045;
      var a1 = ((i + 1) / slabCount) * Math.PI * 2 - 0.045;
      var rIn = 0.48 + (rand() - 0.5) * 0.025;
      var rOut = 0.96 + (rand() - 0.5) * 0.04;
      var midA = (a0 + a1) * 0.5;
      // Moonlit upper-left bevel bias
      var lit = -Math.cos(midA) * 0.45 - Math.sin(midA) * 0.65;
      var baseCol = lit > 0.35 ? '#7591a8' : (lit > -0.15 ? '#556e87' : '#3d516b');
      var hiCol = lit > 0.2 ? '#b3d0e6' : '#85a4bd';
      var shCol = '#25334a';

      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a0) * rx * rIn, cy + Math.sin(a0) * ry * rIn);
      ctx.lineTo(cx + Math.cos(a0) * rx * rOut, cy + Math.sin(a0) * ry * rOut);
      ctx.lineTo(cx + Math.cos(a1) * rx * rOut, cy + Math.sin(a1) * ry * rOut);
      ctx.lineTo(cx + Math.cos(a1) * rx * rIn, cy + Math.sin(a1) * ry * rIn);
      ctx.closePath();
      ctx.fillStyle = shCol;
      ctx.fill();

      // Main slightly lifted stone face
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a0) * rx * rIn, cy + Math.sin(a0) * ry * rIn - p * 0.7);
      ctx.lineTo(cx + Math.cos(a0) * rx * rOut, cy + Math.sin(a0) * ry * rOut - p * 0.7);
      ctx.lineTo(cx + Math.cos(a1) * rx * rOut, cy + Math.sin(a1) * ry * rOut - p * 0.7);
      ctx.lineTo(cx + Math.cos(a1) * rx * rIn, cy + Math.sin(a1) * ry * rIn - p * 0.7);
      ctx.closePath();
      ctx.fillStyle = baseCol;
      ctx.fill();

      // Moonlit edge glint pixels
      var gx = cx + Math.cos(midA) * rx * ((rIn + rOut) * 0.5);
      var gy = cy + Math.sin(midA) * ry * ((rIn + rOut) * 0.5) - p * 0.7;
      NGT_pxRect(ctx, cx + Math.cos(a0 + 0.06) * rx * (rOut - 0.05), cy + Math.sin(a0 + 0.06) * ry * (rOut - 0.05) - p * 0.7, p * 2, p, hiCol);

      // Etched carved moon-rune glyph pixel mark on each stone
      var runeCol = (i % 2 === 0) ? '#9ae8ff' : '#c9f5ff';
      NGT_pxRect(ctx, gx - p * 0.5, gy - p * 0.5, p, p, runeCol);
      if (i % 3 === 0) {
        NGT_pxRect(ctx, gx + p * 0.7, gy - p * 1.2, p, p, '#75d6f5');
      } else {
        NGT_pxRect(ctx, gx - p * 1.3, gy + p * 0.6, p, p, '#75d6f5');
      }

      // Moss specks creeping into joints
      if (rand() > 0.3) {
        NGT_pxRect(ctx, cx + Math.cos(a0) * rx * (rIn + 0.22), cy + Math.sin(a0) * ry * (rIn + 0.22), p, p, '#438c82');
      }
    }

    // Inner mortar groove & glowing carved silver-cyan rune ring
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 0.49, ry * 0.49, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#142236';
    ctx.fill();

    // Central moonlit medallion slab
    ctx.beginPath();
    ctx.ellipse(cx, cy - p * 0.8, rx * 0.44, ry * 0.44, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#68839c';
    ctx.fill();

    // Upper-left crisp silver moonlit bevel
    ctx.beginPath();
    ctx.ellipse(cx - p * 0.5, cy - p * 1.2, rx * 0.39, ry * 0.38, 0, Math.PI * 0.85, Math.PI * 1.95);
    ctx.strokeStyle = '#c4dff2';
    ctx.lineWidth = Math.max(1.5, p * 0.9);
    ctx.stroke();

    // Central etched crescent & compass dots
    for (var s = 0; s < steps; s++) {
      if (s % 2 === 0) {
        var sa = (s / steps) * Math.PI * 2;
        var sx = cx + Math.cos(sa) * rx * 0.33;
        var sy = cy - p * 0.8 + Math.sin(sa) * ry * 0.33;
        NGT_pxRect(ctx, sx, sy, p * 0.9, p * 0.9, s % 6 === 0 ? '#d9f8ff' : '#7ddff5');
      }
    }
    // Inner crescent glyph
    for (var c = 0; c < 14; c++) {
      var ca = Math.PI * 0.35 + (c / 13) * Math.PI * 1.3;
      NGT_pxRect(ctx, cx + Math.cos(ca) * rx * 0.14 - p * 0.5, cy - p * 0.8 + Math.sin(ca) * ry * 0.14, p, p, '#d6f5ff');
    }

    // Subtle stone grain pixels
    for (var g = 0; g < 36; g++) {
      var ga = rand() * Math.PI * 2;
      var gr = rand() * 0.40;
      NGT_pxRect(ctx, cx + Math.cos(ga) * rx * gr, cy - p * 0.8 + Math.sin(ga) * ry * gr, p, p, rand() > 0.5 ? '#8ca8bf' : '#4a6078');
    }

    ctx.restore();
  }

  function NGT_drawGrassTuft(ctx, x, y, p, hPx, colBase, colTip, lean) {
    var bh = Math.max(2, hPx);
    // Crisp V-tuft made of 2–3 pixel-stepped curved blades
    NGT_pxRect(ctx, x, y, p, p, colBase);
    NGT_pxRect(ctx, x - p * (0.4 + lean * 0.3), y - p, p, p, colBase);
    if (bh >= 3) {
      NGT_pxRect(ctx, x - p * (0.9 + lean * 0.6), y - p * 2, p, p, colTip);
    }
    if (bh >= 4) {
      NGT_pxRect(ctx, x + p * (0.6 - lean * 0.2), y - p, p, p, colBase);
      NGT_pxRect(ctx, x + p * (1.2 - lean * 0.5), y - p * 2, p, p, colTip);
      NGT_pxRect(ctx, x + p * (1.6 - lean * 0.6), y - p * 3, p, p, colTip);
    } else {
      NGT_pxRect(ctx, x + p * (0.8 - lean * 0.2), y - p, p, p, colTip);
    }
    if (bh >= 5) {
      NGT_pxRect(ctx, x - p * 0.2, y - p * 3, p, p, colTip);
    }
  }

  function NGT_drawMossyRoot(ctx, x0, y0, ang, len, p, rand) {
    var segs = Math.max(5, Math.floor(len / (p * 3.5)));
    var cx = x0, cy = y0;
    var a = ang;
    for (var i = 0; i < segs; i++) {
      var t = i / segs;
      var thick = Math.max(1, Math.round((1 - t * 0.72) * 3.2)) * p;
      // Dark shadow base
      NGT_pxRect(ctx, cx, cy + thick * 0.45, thick * 1.15, thick * 0.65, '#09111f');
      // Bark mid
      NGT_pxRect(ctx, cx, cy, thick * 1.1, thick * 0.7, '#1e2b3d');
      // Moonlit upper bark rim
      NGT_pxRect(ctx, cx, cy - p * 0.4, thick * 0.9, p, '#4f6d85');
      // Occasional moss patch
      if (rand() > 0.52) {
        NGT_pxRect(ctx, cx + (rand() - 0.5) * thick, cy - p * 0.5, p * 1.5, p, rand() > 0.4 ? '#357d73' : '#5eb39f');
      }
      a += (rand() - 0.5) * 0.35;
      cx += Math.cos(a) * p * 3.2;
      cy += Math.sin(a) * p * 2.1;
    }
  }

  function NGT_drawMushroomCluster(ctx, x, y, p, isCoral, rand) {
    var count = 2 + (rand() > 0.5 ? 1 : 0);
    for (var i = 0; i < count; i++) {
      var mx = x + (i - 0.5) * p * 3.2 + (rand() - 0.5) * p;
      var my = y + (rand() - 0.5) * p * 1.5;
      var tall = (i === 0 ? 3 : 2) * p;
      // Soft faint glow base
      NGT_pxRect(ctx, mx - p * 1.5, my - p, p * 4, p * 2.5, isCoral ? 'rgba(255,115,105,0.20)' : 'rgba(56,232,245,0.22)');
      // Stem
      NGT_pxRect(ctx, mx, my - tall + p, p, tall, isCoral ? '#d9bfb8' : '#b8e8eb');
      // Cap
      var capW = (i === 0 ? 3 : 2) * p;
      NGT_pxRect(ctx, mx - capW * 0.35, my - tall, capW, p * 1.1, isCoral ? '#ff6f61' : '#26d6e6');
      NGT_pxRect(ctx, mx - capW * 0.15, my - tall - p * 0.7, Math.max(p, capW * 0.65), p, isCoral ? '#ffb3a8' : '#96faff');
      NGT_pxRect(ctx, mx, my - tall - p * 0.7, p, p, isCoral ? '#fff0ed' : '#e0ffff');
    }
  }

  function NGT_drawBoulder(ctx, x, y, r, p, rand) {
    var rw = r * 1.35;
    var rh = r * 0.78;
    // Soft ground contact shadow
    ctx.beginPath();
    ctx.ellipse(x + p, y + rh * 0.52, rw * 1.08, rh * 0.44, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(4,9,20,0.62)';
    ctx.fill();

    // Chiseled polygon rock outline
    var pts = [
      [x - rw * 0.85, y + rh * 0.35],
      [x - rw * 0.92, y - rh * 0.15],
      [x - rw * 0.52, y - rh * 0.88],
      [x + rw * 0.12, y - rh * 1.02],
      [x + rw * 0.75, y - rh * 0.52],
      [x + rw * 0.94, y + rh * 0.18],
      [x + rw * 0.55, y + rh * 0.55],
      [x - rw * 0.35, y + rh * 0.58]
    ];

    function poly(offsetY, col) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1] + offsetY);
      for (var k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1] + offsetY);
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();
    }

    // 1px sel-out base
    ctx.save();
    poly(0, '#090e1c');
    ctx.clip();
    // Main slate body
    ctx.fillStyle = '#29384f';
    ctx.fillRect(x - rw, y - rh * 1.1, rw * 2, rh * 2);
    // Shaded lower-right face
    ctx.fillStyle = '#182236';
    ctx.beginPath();
    ctx.moveTo(x - rw * 0.2, y + rh * 0.6);
    ctx.lineTo(x + rw * 0.3, y - rh * 0.35);
    ctx.lineTo(x + rw, y - rh * 0.1);
    ctx.lineTo(x + rw, y + rh * 0.7);
    ctx.closePath();
    ctx.fill();
    // Moonlit top-left facet
    ctx.fillStyle = '#4e6782';
    ctx.beginPath();
    ctx.moveTo(x - rw, y - rh * 0.1);
    ctx.lineTo(x - rw * 0.5, y - rh * 0.95);
    ctx.lineTo(x + rw * 0.25, y - rh * 1.05);
    ctx.lineTo(x + rw * 0.1, y - rh * 0.25);
    ctx.closePath();
    ctx.fill();
    // Crisp silver-blue moonlight rim pixels
    for (var rx = -0.5; rx < 0.25; rx += 0.16) {
      NGT_pxRect(ctx, x + rw * rx, y - rh * (0.95 - Math.abs(rx) * 0.2), p * 1.6, p, '#a9d0eb');
    }
    NGT_pxRect(ctx, x - rw * 0.55, y - rh * 0.7, p * 1.4, p, '#d6f2ff');
    // Draping moss pixels along upper shoulder
    for (var m = 0; m < 6; m++) {
      var mx = x - rw * 0.45 + rand() * rw * 0.85;
      var my = y - rh * 0.55 + rand() * rh * 0.4;
      NGT_pxRect(ctx, mx, my, p * (1.2 + rand()), p * 1.1, rand() > 0.45 ? '#357d73' : '#65b8a4');
    }
    ctx.restore();
  }

  function NGT_drawTwilightPine(ctx, x, baseY, scale, p, rand) {
    var trunkW = Math.max(4, Math.round(7 * scale));
    var trunkH = Math.round(28 * scale);
    // Ground contact shadow
    ctx.beginPath();
    ctx.ellipse(x + p, baseY + p, 24 * scale, 9 * scale, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(4,9,20,0.68)';
    ctx.fill();

    // Trunk
    NGT_pxRect(ctx, x - trunkW * 0.5, baseY - trunkH, trunkW, trunkH, '#111626');
    NGT_pxRect(ctx, x - trunkW * 0.5, baseY - trunkH, Math.max(p, trunkW * 0.35), trunkH, '#2c3d54');

    // Layered jagged pine boughs (4 tiers, deep indigo -> pine teal -> silver-blue moonlight rim)
    var tiers = 4;
    for (var t = 0; t < tiers; t++) {
      var ty = baseY - trunkH * 0.52 - t * 18 * scale;
      var tw = (38 - t * 7.2) * scale;
      var th = (28 - t * 3.0) * scale;

      // Dark outer silhouette layer
      ctx.beginPath();
      ctx.moveTo(x, ty - th);
      ctx.lineTo(x + tw * 0.55, ty - th * 0.32);
      ctx.lineTo(x + tw * 0.38, ty - th * 0.25);
      ctx.lineTo(x + tw, ty + p * 2);
      ctx.lineTo(x + tw * 0.35, ty + p);
      ctx.lineTo(x, ty + p * 4);
      ctx.lineTo(x - tw * 0.38, ty + p);
      ctx.lineTo(x - tw, ty + p * 2);
      ctx.lineTo(x - tw * 0.38, ty - th * 0.25);
      ctx.lineTo(x - tw * 0.55, ty - th * 0.32);
      ctx.closePath();
      ctx.fillStyle = '#081022';
      ctx.fill();

      // Mid pine-teal bough body
      ctx.beginPath();
      ctx.moveTo(x, ty - th + p * 1.5);
      ctx.lineTo(x + tw * 0.86, ty);
      ctx.lineTo(x, ty + p * 2);
      ctx.lineTo(x - tw * 0.86, ty);
      ctx.closePath();
      ctx.fillStyle = t >= 2 ? '#1f4759' : '#143045';
      ctx.fill();

      // Moonlit upper-left pine needle highlight wedge
      ctx.beginPath();
      ctx.moveTo(x, ty - th + p * 1.5);
      ctx.lineTo(x - tw * 0.78, ty - p * 0.5);
      ctx.lineTo(x - tw * 0.1, ty - p * 1.2);
      ctx.closePath();
      ctx.fillStyle = t >= 2 ? '#397385' : '#265369';
      ctx.fill();

      // Crisp silver-blue moonlight rim pixels along the left & crest edge
      var rimSteps = Math.max(4, Math.floor(tw / (p * 2.2)));
      for (var r = 0; r < rimSteps; r++) {
        var frac = r / rimSteps;
        var rx = x - tw * 0.85 * frac;
        var ry = (ty - th + p * 1.5) + (th - p * 1.5) * frac;
        var rcol = frac < 0.38 ? '#d6f2ff' : (frac < 0.72 ? '#8ccbff' : '#5798bd');
        NGT_pxRect(ctx, rx, ry, p * (1.2 + (rand() > 0.6 ? 0.6 : 0)), p * 1.2, rcol);
      }
      // Subtle right-side faint rim glint near top
      NGT_pxRect(ctx, x + p * 1.2, ty - th + p * 3.2, p * 1.4, p, '#8ccbff');
    }
  }

  function NGT_drawOakBough(ctx, x, y, dir, scale, p, rand) {
    // Sweeping gnarled overhanging branch framing upper corners
    var segs = 7;
    var bx = x, by = y;
    for (var i = 0; i < segs; i++) {
      var t = i / segs;
      var bw = Math.max(3, Math.round((1 - t * 0.6) * 11 * scale));
      NGT_pxRect(ctx, bx, by + bw * 0.45, bw * 1.4, bw * 0.7, '#090e1c');
      NGT_pxRect(ctx, bx, by, bw * 1.35, bw * 0.65, '#1d273b');
      NGT_pxRect(ctx, bx, by - p * 0.5, bw * 1.1, p, '#56738c');
      bx += dir * (13 - i * 0.8) * scale;
      by += (6.5 + Math.sin(i * 1.1) * 4) * scale;
    }

    // Lush indigo-emerald oak foliage clusters with silver moonlight rims
    for (var c = 0; c < 6; c++) {
      var lx = x + dir * (18 + c * 14) * scale + (rand() - 0.5) * 10 * scale;
      var ly = y + (4 + Math.sin(c * 1.2) * 12 + c * 3.5) * scale;
      var lr = (16 - c * 1.1 + rand() * 5) * scale;
      ctx.beginPath();
      ctx.arc(lx, ly + p, lr, 0, Math.PI * 2);
      ctx.fillStyle = '#081022';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(lx, ly, lr * 0.88, 0, Math.PI * 2);
      ctx.fillStyle = c % 2 === 0 ? '#153147' : '#1f495c';
      ctx.fill();
      // Moonlight rim dots along top edge
      for (var d = 0; d < 6; d++) {
        var da = -Math.PI * 0.85 + rand() * Math.PI * 0.75;
        NGT_pxRect(ctx, lx + Math.cos(da) * lr * 0.72, ly + Math.sin(da) * lr * 0.72, p * 1.6, p * 1.1, d % 2 === 0 ? '#8ccbff' : '#d6f2ff');
      }
    }
  }

  function NGT_drawCampLantern(ctx, l, p) {
    var x = l.x;
    var y = l.y;
    var dir = l.armDir; // +1 arms right, -1 arms left

    // Ground contact shadow
    ctx.beginPath();
    ctx.ellipse(x + p, y + p, p * 5.2, p * 2.1, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(18,10,4,0.58)';
    ctx.fill();

    // Weathered timber vertical post
    var postH = p * 14;
    NGT_pxRect(ctx, x - p * 1.4, y - postH, p * 2.8, postH, '#1a1210');
    NGT_pxRect(ctx, x - p * 1.0, y - postH, p * 1.6, postH, '#4a3222');
    // Warm amber bounce light on inner side facing the lantern
    NGT_pxRect(ctx, x + (dir > 0 ? p * 0.4 : -p * 1.0), y - postH * 0.85, p * 0.7, postH * 0.55, '#c78a3a');
    // Cool moonlit glint on outer post shoulder
    NGT_pxRect(ctx, x + (dir > 0 ? -p * 1.0 : p * 0.4), y - postH, p * 0.6, postH * 0.4, '#6d8aa6');

    // Crossbeam overhang & iron brace
    var armLen = p * 5.5;
    NGT_pxRect(ctx, dir > 0 ? x - p : x - armLen, y - postH, armLen + p, p * 1.8, '#2b1e16');
    NGT_pxRect(ctx, dir > 0 ? x - p : x - armLen, y - postH, armLen + p, p * 0.7, '#755336');

    // Hanging lantern coordinates
    var lx = x + dir * (armLen - p * 0.8);
    var ly = y - postH + p * 3.6;

    // Chain link
    NGT_pxRect(ctx, lx - p * 0.3, y - postH + p * 1.6, p * 0.7, p * 2.0, '#3a4252');

    // Warm static inner glow aura behind cage
    ctx.beginPath();
    ctx.arc(lx, ly + p * 1.6, p * 4.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,180,64,0.18)';
    ctx.fill();

    // Wrought-iron top cap & bottom base
    NGT_pxRect(ctx, lx - p * 1.8, ly - p * 0.5, p * 3.6, p * 1.0, '#141924');
    NGT_pxRect(ctx, lx - p * 1.2, ly - p * 1.2, p * 2.4, p * 0.8, '#2e384d');
    NGT_pxRect(ctx, lx - p * 1.7, ly + p * 3.0, p * 3.4, p * 1.0, '#141924');

    // Glowing warm amber glass core
    NGT_pxRect(ctx, lx - p * 1.3, ly + p * 0.4, p * 2.6, p * 2.7, '#ff9421');
    NGT_pxRect(ctx, lx - p * 0.9, ly + p * 0.8, p * 1.8, p * 1.9, '#ffd257');
    NGT_pxRect(ctx, lx - p * 0.45, ly + p * 1.2, p * 0.9, p * 1.1, '#fff8c4');

    // Iron cage side bars
    NGT_pxRect(ctx, lx - p * 1.5, ly + p * 0.4, p * 0.5, p * 2.7, '#1a202e');
    NGT_pxRect(ctx, lx + p * 1.0, ly + p * 0.4, p * 0.5, p * 2.7, '#1a202e');

    l.bulbX = lx;
    l.bulbY = ly + p * 1.6;
  }

  function NGT_bake(ctx, w, h, state) {
    var st = state || {};
    var rand = NGT_rng(90421);
    var p = Math.max(2, Math.min(3, Math.round(Math.min(w, h) / 260)));
    var cx = w * 0.5;
    var cy = h * 0.54;
    var rx = w * 0.44;
    var ry = h * 0.40;

    // 4 cozy warm amber timber camp lanterns framing the wide open hero ring
    var lanterns = [
      { x: w * 0.175, y: h * 0.285, armDir:  1, poolRx: w * 0.125, poolRy: h * 0.115, poolOffY: h * 0.04, phase: 0.0, bulbX: 0, bulbY: 0 },
      { x: w * 0.825, y: h * 0.285, armDir: -1, poolRx: w * 0.125, poolRy: h * 0.115, poolOffY: h * 0.04, phase: 1.8, bulbX: 0, bulbY: 0 },
      { x: w * 0.145, y: h * 0.775, armDir:  1, poolRx: w * 0.130, poolRy: h * 0.115, poolOffY: h * 0.02, phase: 3.4, bulbX: 0, bulbY: 0 },
      { x: w * 0.855, y: h * 0.775, armDir: -1, poolRx: w * 0.130, poolRy: h * 0.115, poolOffY: h * 0.02, phase: 5.1, bulbX: 0, bulbY: 0 }
    ];

    // 1. 4x4 Bayer ordered dither floor with warm amber lantern pools
    NGT_drawGroundDither(ctx, w, h, cx, cy, rx, ry, lanterns, p);

    // 2. Central moonlit carved runic flagstone clearing right under the 3D Puffer
    var stoneRx = Math.min(w * 0.165, h * 0.28);
    var stoneRy = stoneRx * 0.56;
    NGT_drawRunicFlagstone(ctx, cx, cy, stoneRx, stoneRy, p, rand);

    // 3. Mossy dark roots radiating slightly inward from perimeter trees
    var roots = [
      [w * 0.04, h * 0.22, 0.42, w * 0.11],
      [w * 0.06, h * 0.54, 0.08, w * 0.09],
      [w * 0.96, h * 0.24, Math.PI - 0.42, w * 0.11],
      [w * 0.95, h * 0.56, Math.PI - 0.1, w * 0.09],
      [w * 0.25, h * 0.96, -1.25, h * 0.16],
      [w * 0.75, h * 0.95, -1.9, h * 0.16],
      [w * 0.34, h * 0.04, 1.35, h * 0.13],
      [w * 0.66, h * 0.04, 1.78, h * 0.13]
    ];
    for (var ri = 0; ri < roots.length; ri++) {
      NGT_drawMossyRoot(ctx, roots[ri][0], roots[ri][1], roots[ri][2], roots[ri][3], p, rand);
    }

    // 4. 820 crisp 2–5px individual moonlit pixel grass blades & V-tufts
    var grassCols = ['#12263d', '#1c3c52', '#285866', '#3d7e7c', '#63ab99', '#8fd1b8'];
    var warmCols = ['#6e5628', '#9c7834', '#cca147'];
    var tuftCount = 820;
    for (var gi = 0; gi < tuftCount; gi++) {
      var gx = rand() * w;
      var gy = rand() * h;
      var sd = Math.hypot((gx - cx) / (stoneRx * 0.95), (gy - cy) / (stoneRy * 0.95));
      if (sd < 0.88) continue; // Keep stone medallion clean
      var d = NGT_clearDist(gx, gy, cx, cy, rx, ry);
      var nearLantern = false;
      for (var nl = 0; nl < lanterns.length; nl++) {
        if (Math.hypot((gx - lanterns[nl].x) / (lanterns[nl].poolRx * 0.75), (gy - (lanterns[nl].y + lanterns[nl].poolOffY)) / (lanterns[nl].poolRy * 0.75)) < 1) {
          nearLantern = true;
          break;
        }
      }
      var colBase, colTip;
      if (nearLantern && rand() > 0.35) {
        var wi = Math.floor(rand() * (warmCols.length - 1));
        colBase = warmCols[wi];
        colTip = warmCols[wi + 1];
      } else {
        var zone = NGT_clamp(Math.floor((1.05 - d) * 4.8 + (rand() - 0.5) * 1.1), 0, grassCols.length - 2);
        colBase = grassCols[zone];
        colTip = grassCols[zone + 1];
      }
      var hPx = 2 + Math.floor(rand() * 4); // 2-5 px
      NGT_drawGrassTuft(ctx, gx, gy, Math.max(1.5, p * 0.75), hPx, colBase, colTip, (rand() - 0.5) * 0.8);
    }

    // 5. Fallen silver-blue leaves resting on turf & around flagstones
    var leafCols = ['#4d7c9e', '#7fb2d1', '#b7def5', '#d9f2ff'];
    for (var lf = 0; lf < 92; lf++) {
      var lx = rand() * w;
      var ly = rand() * h;
      var ld = Math.hypot((lx - cx) / (stoneRx * 0.52), (ly - cy) / (stoneRy * 0.52));
      if (ld < 0.75) continue;
      NGT_pxRect(ctx, lx, ly, p * 1.2, p * 0.8, leafCols[Math.floor(rand() * 2)]);
      if (rand() > 0.38) {
        NGT_pxRect(ctx, lx + p * 0.6, ly - p * 0.4, p * 0.8, p * 0.6, leafCols[2 + (rand() > 0.5 ? 1 : 0)]);
      }
    }

    // 6. Tiny bioluminescent cyan & coral mushroom clusters near edges & stone border
    for (var mc = 0; mc < 26; mc++) {
      var ma = rand() * Math.PI * 2;
      var md = mc < 6 ? (0.34 + rand() * 0.09) : (0.76 + rand() * 0.24);
      var mx = cx + Math.cos(ma) * rx * md;
      var my = cy + Math.sin(ma) * ry * md;
      if (mx < p * 4 || mx > w - p * 4 || my < p * 4 || my > h - p * 4) continue;
      NGT_drawMushroomCluster(ctx, mx, my, Math.max(1.5, p * 0.8), mc % 3 === 0, rand);
    }

    // 7. Mossy night boulders around perimeter (leaving wide 4-corner/ring hero area 100% open)
    var boulders = [
      [w * 0.085, h * 0.39, 17],
      [w * 0.915, h * 0.41, 18],
      [w * 0.295, h * 0.075, 16],
      [w * 0.705, h * 0.072, 15],
      [w * 0.075, h * 0.68, 15],
      [w * 0.925, h * 0.69, 16],
      [w * 0.355, h * 0.935, 14],
      [w * 0.645, h * 0.938, 15]
    ];
    for (var bi = 0; bi < boulders.length; bi++) {
      NGT_drawBoulder(ctx, boulders[bi][0], boulders[bi][1], boulders[bi][2] * (p / 2), p, rand);
    }

    // 8. Towering dark-indigo twilight pines with silver-blue moonlight rim highlights
    var pines = [
      [w * 0.04, h * 0.16, 1.35],
      [w * 0.12, h * 0.09, 1.15],
      [w * 0.21, h * 0.06, 0.95],
      [w * 0.79, h * 0.06, 0.95],
      [w * 0.88, h * 0.09, 1.15],
      [w * 0.96, h * 0.16, 1.35],
      [w * 0.025, h * 0.34, 1.1],
      [w * 0.975, h * 0.34, 1.1],
      [w * 0.02, h * 0.88, 1.25],
      [w * 0.98, h * 0.88, 1.25]
    ];
    for (var pi = 0; pi < pines.length; pi++) {
      NGT_drawTwilightPine(ctx, pines[pi][0], pines[pi][1], pines[pi][2] * (p / 2), p, rand);
    }

    // 9. Ancient oak boughs framing top-left and top-right edges
    NGT_drawOakBough(ctx, 0, h * 0.03, 1, p / 2 * 1.1, p, rand);
    NGT_drawOakBough(ctx, w, h * 0.03, -1, p / 2 * 1.1, p, rand);

    // 10. Cozy warm amber timber camp lanterns (drawn last in bake so posts stand crisp)
    for (var li = 0; li < lanterns.length; li++) {
      NGT_drawCampLantern(ctx, lanterns[li], p);
    }

    // Store animated arrays cleanly on state for pure 60 FPS render()
    var swayingTufts = [];
    for (var si = 0; si < 48; si++) {
      var sa = rand() * Math.PI * 2;
      var sdist = 0.28 + rand() * 0.64;
      var sx = cx + Math.cos(sa) * rx * sdist;
      var sy = cy + Math.sin(sa) * ry * sdist;
      if (Math.hypot((sx - cx) / (stoneRx * 0.96), (sy - cy) / (stoneRy * 0.96)) < 0.92) continue;
      swayingTufts.push({
        x: sx,
        y: sy,
        h: 3 + Math.floor(rand() * 3),
        phase: rand() * Math.PI * 2,
        speed: 1.5 + rand() * 1.4,
        base: rand() > 0.5 ? '#2d6b6d' : '#3f8a82',
        tip: rand() > 0.45 ? '#87d4bc' : '#b2ebdb'
      });
    }

    var fireflies = [];
    for (var fi = 0; fi < 44; fi++) {
      var isAqua = fi % 3 === 1;
      fireflies.push({
        bx: cx + (rand() - 0.5) * w * 0.84,
        by: cy + (rand() - 0.5) * h * 0.78,
        ax: 14 + rand() * 34,
        ay: 10 + rand() * 26,
        fx: 0.22 + rand() * 0.38,
        fy: 0.28 + rand() * 0.44,
        phase: rand() * Math.PI * 2,
        pulseSpd: 1.4 + rand() * 2.2,
        isAqua: isAqua,
        size: rand() > 0.72 ? p * 1.35 : p * 0.95
      });
    }

    var moonbeams = [
      { x: w * 0.26, w: w * 0.11, alpha: 0.065, speed: 0.42, phase: 0.0 },
      { x: w * 0.44, w: w * 0.16, alpha: 0.085, speed: 0.35, phase: 1.4 },
      { x: w * 0.62, w: w * 0.10, alpha: 0.055, speed: 0.48, phase: 2.7 },
      { x: w * 0.34, w: w * 0.07, alpha: 0.050, speed: 0.52, phase: 4.1 },
      { x: w * 0.74, w: w * 0.08, alpha: 0.045, speed: 0.38, phase: 5.2 }
    ];

    var twinkles = [];
    for (var ti = 0; ti < 18; ti++) {
      var ta = rand() * Math.PI * 2;
      var tr = ti < 10 ? (0.14 + rand() * 0.8) : (1.1 + rand() * 1.6);
      twinkles.push({
        x: cx + Math.cos(ta) * stoneRx * tr,
        y: cy + Math.sin(ta) * stoneRy * tr,
        phase: rand() * Math.PI * 2,
        speed: 1.8 + rand() * 2.4
      });
    }

    st.pixelSize = p;
    st.lanterns = lanterns;
    st.swayingTufts = swayingTufts;
    st.fireflies = fireflies;
    st.moonbeams = moonbeams;
    st.twinkles = twinkles;
  }

  function NGT_render(ctx, staticCv, w, h, dt, t, state) {
    var st = state || {};
    var time = t || 0;
    var p = st.pixelSize || Math.max(2, Math.min(3, Math.round(Math.min(w, h) / 260)));

    ctx.drawImage(staticCv, 0, 0, w, h);

    // 1. Gentle diagonal silver-blue moonbeams filtering from upper-left
    var beams = st.moonbeams || [];
    for (var bi = 0; bi < beams.length; bi++) {
      var b = beams[bi];
      var wave = 0.65 + 0.35 * Math.sin(time * b.speed + b.phase);
      var bx = b.x + Math.sin(time * 0.18 + b.phase) * 14;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(bx - b.w * 0.5, 0);
      ctx.lineTo(bx + b.w * 0.5, 0);
      ctx.lineTo(bx + b.w * 0.95 + h * 0.24, h);
      ctx.lineTo(bx - b.w * 0.15 + h * 0.24, h);
      ctx.closePath();
      ctx.fillStyle = 'rgba(176, 226, 255, ' + (b.alpha * wave).toFixed(4) + ')';
      ctx.fill();
      ctx.restore();
    }

    // 2. Warm breathing amber lantern flicker halos & floating ember specks
    var lanterns = st.lanterns || [];
    for (var li = 0; li < lanterns.length; li++) {
      var l = lanterns[li];
      var lx = l.bulbX || l.x;
      var ly = l.bulbY || (l.y - p * 10);
      var flick = 0.84 + 0.12 * Math.sin(time * 5.2 + l.phase) + 0.05 * Math.cos(time * 13.7 + l.phase * 2.1);

      var outerR = p * 18 * flick;
      ctx.beginPath();
      ctx.arc(lx, ly, outerR, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 168, 54, ' + (0.11 * flick).toFixed(4) + ')';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(lx, ly, p * 8.5 * flick, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 208, 96, ' + (0.19 * flick).toFixed(4) + ')';
      ctx.fill();

      // Tiny warm ember drifting up from lantern
      var emberProg = (time * 0.45 + l.phase * 0.3) % 1;
      var ex = lx + Math.sin(time * 3.1 + l.phase) * p * 2.5;
      var ey = ly - p * 2 - emberProg * p * 12;
      ctx.globalAlpha = (1 - emberProg) * 0.85;
      NGT_pxRect(ctx, ex, ey, p * 0.8, p * 0.8, '#ffe694');
      ctx.globalAlpha = 1;
    }

    // 3. 36+ swaying moonlit pixel grass tufts
    var tufts = st.swayingTufts || [];
    for (var si = 0; si < tufts.length; si++) {
      var tf = tufts[si];
      var lean = Math.sin(time * tf.speed + tf.phase) * 1.15;
      NGT_drawGrassTuft(ctx, tf.x, tf.y, p * 0.8, tf.h, tf.base, tf.tip, lean);
    }

    // 4. Tiny dew / carved rune starlight twinkles
    var twinkles = st.twinkles || [];
    for (var ti = 0; ti < twinkles.length; ti++) {
      var tw = twinkles[ti];
      var a = Math.sin(time * tw.speed + tw.phase);
      if (a > 0.35) {
        ctx.globalAlpha = (a - 0.35) * 1.25;
        NGT_pxRect(ctx, tw.x, tw.y, p, p, '#dcfaff');
        ctx.globalAlpha = 1;
      }
    }

    // 5. 35+ warm pulsing golden-yellow & electric-aqua fireflies drifting across the glade
    var fireflies = st.fireflies || [];
    for (var fi = 0; fi < fireflies.length; fi++) {
      var f = fireflies[fi];
      var fx = f.bx + Math.sin(time * f.fx + f.phase) * f.ax;
      var fy = f.by + Math.cos(time * f.fy + f.phase * 1.3) * f.ay;
      var pulse = 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(time * f.pulseSpd + f.phase), 1.6);
      var glowCol = f.isAqua ? '105, 247, 255' : '255, 224, 96';
      var coreCol = f.isAqua ? '#e0ffff' : '#fff7c2';
      var midCol = f.isAqua ? '#61f5ff' : '#ffd84d';

      // Soft stepped halo
      ctx.beginPath();
      ctx.arc(fx, fy, f.size * (3.2 + pulse * 1.4), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(' + glowCol + ',' + (pulse * 0.22).toFixed(4) + ')';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(fx, fy, f.size * 1.8, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(' + glowCol + ',' + (pulse * 0.42).toFixed(4) + ')';
      ctx.fill();

      // Crisp pixel core
      ctx.globalAlpha = 0.55 + pulse * 0.45;
      NGT_pxRect(ctx, fx - f.size * 0.6, fy - f.size * 0.6, f.size * 1.2, f.size * 1.2, midCol);
      NGT_pxRect(ctx, fx - f.size * 0.3, fy - f.size * 0.3, f.size * 0.6, f.size * 0.6, coreCol);
      ctx.globalAlpha = 1;
    }
  }

  function NGT_drawPad(cv, active, isMe, t) {
    if (!cv) return;
    if (cv.width !== 80 || cv.height !== 40) {
      cv.width = 80;
      cv.height = 40;
    }
    var ctx = cv.getContext('2d');
    if (!ctx) return;

    var w = 80, h = 40;
    ctx.clearRect(0, 0, w, h);

    // Exact Sunlit Meadow footprint — ZERO movement / lift across active & t
    var cx = 39.5;
    var topCy = 13.5;
    var rx = 28.5;
    var ry = 7.8;
    var wallDepth = 10;
    var time = t || 0;
    var pulse = 0.5 + 0.5 * Math.sin(time * 4.2);

    var selOut = active ? '#5e3810' : '#090e1c';

    // 1. Soft ground contact shadow
    ctx.beginPath();
    ctx.ellipse(cx, topCy + wallDepth + 2.5, rx + 4.5, ry + 1.8, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(4, 8, 18, 0.56)';
    ctx.fill();

    // Active warm amber ground aura beneath pedestal
    if (active) {
      ctx.beginPath();
      ctx.ellipse(cx, topCy + wallDepth + 1.8, rx + 6.5, ry + 3.0, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 168, 48, ' + (0.20 + pulse * 0.14).toFixed(3) + ')';
      ctx.fill();
    }

    // 2. 1px sel-out silhouette for stone body
    ctx.beginPath();
    ctx.ellipse(cx, topCy + wallDepth, rx + 1, ry + 1, 0, 0, Math.PI);
    ctx.lineTo(cx - rx - 1, topCy);
    ctx.ellipse(cx, topCy, rx + 1, ry + 1, 0, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = selOut;
    ctx.fill();

    // 3. Chiseled basalt & silver-slate front wall (#3a4861 / #263047 / #151b2b)
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, topCy + wallDepth, rx, ry, 0, 0, Math.PI);
    ctx.lineTo(cx - rx, topCy);
    ctx.ellipse(cx, topCy, rx, ry, 0, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    // Base mid front wall
    ctx.fillStyle = '#263047';
    ctx.fillRect(cx - rx, topCy, rx * 2, wallDepth + ry + 1);

    // Lower deep shadow band
    ctx.fillStyle = '#151b2b';
    ctx.beginPath();
    ctx.ellipse(cx, topCy + wallDepth, rx + 1, ry + 0.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(cx - rx, topCy + wallDepth - 3.5, rx * 2, 5);

    // Upper chiseled wall bevel band
    ctx.fillStyle = '#3a4861';
    ctx.fillRect(cx - rx, topCy + 2, rx * 2, 5);

    // Subtle vertical carved stone block joints
    var joints = [-20, -10, 0, 10, 20];
    for (var j = 0; j < joints.length; j++) {
      var jx = Math.round(cx + joints[j]);
      ctx.fillStyle = selOut;
      ctx.fillRect(jx, topCy + 4, 1, wallDepth + 5);
      // Tiny lit block edge beside joint
      ctx.fillStyle = '#4e617d';
      ctx.fillRect(jx + 1, topCy + 5, 1, wallDepth - 1);
    }

    // Center slight moonlit glint on front stone block
    ctx.fillStyle = '#536785';
    ctx.fillRect(Math.round(cx - 8), topCy + 7, 6, 1);
    ctx.restore();

    // 4. Top carved stone surface (#aec2db rim, #7b8fa8 hi, #586b85 mid)
    ctx.beginPath();
    ctx.ellipse(cx, topCy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#586b85';
    ctx.fill();

    // Highlighted moonlit upper-left bevel ring
    ctx.beginPath();
    ctx.ellipse(cx - 0.6, topCy - 0.5, rx - 1.2, ry - 0.9, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#7b8fa8';
    ctx.fill();

    // Crisp silver-moonlit top edge rim (#aec2db)
    ctx.beginPath();
    ctx.ellipse(cx, topCy, rx - 0.4, ry - 0.4, 0, Math.PI * 0.92, Math.PI * 2.08);
    ctx.strokeStyle = '#aec2db';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Inner recessed stone face
    ctx.beginPath();
    ctx.ellipse(cx, topCy + 0.3, rx - 3.6, ry - 1.7, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#4f627d';
    ctx.fill();

    // Subtle stone grain pixels
    var grains = [[-14, -1], [-5, 2], [9, -2], [17, 1], [-18, 2], [3, -3], [12, 3]];
    for (var g = 0; g < grains.length; g++) {
      ctx.fillStyle = g % 2 === 0 ? '#7b8fa8' : '#3a4861';
      ctx.fillRect(Math.round(cx + grains[g][0]), Math.round(topCy + grains[g][1]), 1, 1);
    }

    // 5. State-specific carved top ring (zero movement!)
    if (active) {
      // Soft warm amber halo along top rim
      ctx.beginPath();
      ctx.ellipse(cx, topCy + 0.2, rx - 1.2, ry - 0.6, 0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 180, 56, ' + (0.45 + pulse * 0.40).toFixed(3) + ')';
      ctx.lineWidth = 2.6;
      ctx.stroke();

      // Pulsing molten-gold lantern-rune ring
      ctx.beginPath();
      ctx.ellipse(cx, topCy + 0.2, rx - 3.0, ry - 1.4, 0, 0, Math.PI * 2);
      ctx.strokeStyle = pulse > 0.5 ? '#ffe380' : '#ffba38';
      ctx.lineWidth = 1.3;
      ctx.stroke();

      // Carved glowing pixel rune pips around the ring
      for (var rp = 0; rp < 12; rp++) {
        var ra = (rp / 12) * Math.PI * 2;
        var rpx = Math.round(cx + Math.cos(ra) * (rx - 3.0));
        var rpy = Math.round(topCy + 0.2 + Math.sin(ra) * (ry - 1.4));
        ctx.fillStyle = rp % 2 === 0 ? '#fff6c2' : '#ff9924';
        ctx.fillRect(rpx, rpy, 1, 1);
      }
    } else if (isMe) {
      // Cool moon-cyan inlay along inner rim
      var calm = 0.5 + 0.5 * Math.sin(time * 2.6);
      ctx.beginPath();
      ctx.ellipse(cx, topCy + 0.2, rx - 3.1, ry - 1.5, 0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(90, 232, 255, ' + (0.58 + calm * 0.34).toFixed(3) + ')';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      // Subtle cyan corner glint pixels
      ctx.fillStyle = '#d1fcff';
      ctx.fillRect(Math.round(cx - rx + 3), Math.round(topCy), 2, 1);
      ctx.fillRect(Math.round(cx + rx - 5), Math.round(topCy), 2, 1);
    } else {
      // Subtle carved slate ring groove
      ctx.beginPath();
      ctx.ellipse(cx, topCy + 0.2, rx - 3.3, ry - 1.6, 0, 0, Math.PI * 2);
      ctx.strokeStyle = '#36465e';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }

    // 6. Deep moonlit emerald moss blades hugging base
    var mossTufts = [
      [14, 24], [17, 26], [23, 28], [31, 30], [49, 30], [58, 28], [63, 26], [66, 24]
    ];
    for (var mt = 0; mt < mossTufts.length; mt++) {
      var mx = mossTufts[mt][0];
      var my = mossTufts[mt][1];
      ctx.fillStyle = '#1c4f4c';
      ctx.fillRect(mx, my, 2, 2);
      ctx.fillStyle = mt % 2 === 0 ? '#52ad93' : '#2d786b';
      ctx.fillRect(mx, my - 1, 1, 2);
      ctx.fillStyle = '#86d4b8';
      ctx.fillRect(mx + 1, my - 2, 1, 1);
    }

    // 7. 3 tiny glowing cyan mushroom pixels hugging the pedestal base
    var shrooms = [[20, 26], [56, 27], [61, 25]];
    for (var ms = 0; ms < shrooms.length; ms++) {
      var sx = shrooms[ms][0];
      var sy = shrooms[ms][1];
      ctx.fillStyle = '#b6e8eb'; // stem
      ctx.fillRect(sx, sy, 1, 2);
      ctx.fillStyle = '#3be8f5'; // glowing cyan cap
      ctx.fillRect(sx - 1, sy - 1, 3, 1);
      ctx.fillStyle = '#c4ffff'; // top glint
      ctx.fillRect(sx, sy - 1, 1, 1);
    }
  }

  window.PP_ARENAS = window.PP_ARENAS || {};
  window.PP_ARENAS.night = {
    id: 'night',
    name: 'Night Forest',
    icon: '🌙',
    sanctuaryYFrac: 0.54,
    lights: {
      key: 0xcce8ff,
      keyInt: 1.95,
      hemiSky: 0x7cb8ff,
      hemiGround: 0x1a3b42,
      hemiInt: 1.05,
      rim: 0xffc05c,
      rimInt: 1.45
    },
    scrimOpacity: 0.16,
    bake: NGT_bake,
    render: NGT_render,
    drawPad: NGT_drawPad
  };
})();
