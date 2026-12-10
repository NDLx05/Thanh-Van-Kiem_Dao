(function (TK) {
  'use strict';

  function makeCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    var ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    return c;
  }

  // Indexed Pixel Buffer supporting Selective Colored Outlines (sel-out) & Hue-Shifted 4-tone shading + rim light
  function PixelBuf(w, h) {
    this.w = w;
    this.h = h;
    this.mat = new Uint8Array(w * h);
    this.tone = new Uint8Array(w * h);
    this.prio = new Uint8Array(w * h);
  }

  PixelBuf.prototype.clear = function () {
    this.mat.fill(0);
    this.tone.fill(0);
    this.prio.fill(0);
  };

  PixelBuf.prototype.set = function (x, y, matId, tone, prio) {
    var xi = x | 0;
    var yi = y | 0;
    if (xi < 0 || xi >= this.w || yi < 0 || yi >= this.h) return;
    var idx = yi * this.w + xi;
    var pr = prio === undefined ? 1 : prio;
    if (this.mat[idx] !== 0 && pr < this.prio[idx]) return;
    this.mat[idx] = matId;
    this.tone[idx] = tone === undefined ? 2 : tone;
    this.prio[idx] = pr;
  };

  PixelBuf.prototype.rect = function (x, y, w, h, matId, tone, prio) {
    var x0 = Math.round(x);
    var y0 = Math.round(y);
    var x1 = x0 + Math.round(w);
    var y1 = y0 + Math.round(h);
    for (var yy = y0; yy < y1; yy++) {
      for (var xx = x0; xx < x1; xx++) {
        this.set(xx, yy, matId, tone, prio);
      }
    }
  };

  PixelBuf.prototype.ellipse = function (cx, cy, rx, ry, matId, tone, prio) {
    var x0 = Math.floor(cx - rx);
    var x1 = Math.ceil(cx + rx);
    var y0 = Math.floor(cy - ry);
    var y1 = Math.ceil(cy + ry);
    for (var y = y0; y <= y1; y++) {
      for (var x = x0; x <= x1; x++) {
        var nx = (x - cx) / (rx || 1);
        var ny = (y - cy) / (ry || 1);
        if (nx * nx + ny * ny <= 1.0) {
          this.set(x, y, matId, tone, prio);
        }
      }
    }
  };

  PixelBuf.prototype.line = function (x0, y0, x1, y1, matId, tone, prio, thickness) {
    var steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    var t = thickness || 1;
    for (var i = 0; i <= steps; i++) {
      var px = x0 + ((x1 - x0) * i) / steps;
      var py = y0 + ((y1 - y0) * i) / steps;
      if (t <= 1) {
        this.set(Math.round(px), Math.round(py), matId, tone, prio);
      } else {
        this.rect(Math.round(px - t * 0.5), Math.round(py - t * 0.5), t, t, matId, tone, prio);
      }
    }
  };

  PixelBuf.prototype.stampGrid = function (ox, oy, rows, legend, prio, flipX) {
    var h = rows.length;
    for (var y = 0; y < h; y++) {
      var row = rows[y];
      var w = row.length;
      for (var x = 0; x < w; x++) {
        var ch = row[x];
        if (ch === '.' || ch === ' ') continue;
        var spec = legend[ch];
        if (!spec) continue;
        var dx = flipX ? (ox + (w - 1 - x)) : (ox + x);
        this.set(dx, oy + y, spec[0], spec[1], spec[2] !== undefined ? spec[2] : prio);
      }
    }
  };

  var _rampRgbCache = typeof WeakMap === 'function' ? new WeakMap() : null;
  var _bakeImgCache = {};

  function hexToRgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function getRampRgb(ramps) {
    if (_rampRgbCache && _rampRgbCache.has(ramps)) return _rampRgbCache.get(ramps);
    var rgbCache = {};
    for (var mk in ramps) {
      if (Object.prototype.hasOwnProperty.call(ramps, mk)) {
        var list = ramps[mk];
        var out = new Array(list.length);
        for (var i = 0; i < list.length; i++) out[i] = hexToRgb(list[i]);
        rgbCache[mk] = out;
      }
    }
    if (_rampRgbCache) _rampRgbCache.set(ramps, rgbCache);
    return rgbCache;
  }

  // Bake PixelBuf into target ctx at (ox, oy) with automatic Selective Outlines + Top-Left Rim-Light
  PixelBuf.prototype.bakeTo = function (ctx, ox, oy, ramps, opts) {
    var w = this.w;
    var h = this.h;
    var mat = this.mat;
    var tone = this.tone;
    var imgKey = w + 'x' + h;
    var img = _bakeImgCache[imgKey];
    if (!img) {
      img = ctx.createImageData(w, h);
      _bakeImgCache[imgKey] = img;
    } else {
      img.data.fill(0);
    }
    var data = img.data;
    var rimRgb = opts && opts.rimRgb ? opts.rimRgb : null;
    var emissiveMats = opts && opts.emissiveMats ? opts.emissiveMats : null;
    var rgbCache = (opts && opts.rgbCache) ? opts.rgbCache : getRampRgb(ramps);

    // 4-neighbor check to place selective colored outline INSIDE/AROUND silhouette cleanly
    for (var y = 0; y < h; y++) {
      var rowBase = y * w;
      for (var x = 0; x < w; x++) {
        var idx = rowBase + x;
        var m = mat[idx];
        var pIdx = idx * 4;
        if (m !== 0) {
          var ramp = rgbCache[m] || rgbCache[1];
          var tn = tone[idx];
          if (tn < 0) tn = 0;
          else if (tn >= ramp.length) tn = ramp.length - 1;
          var col = ramp[tn];

          // Top-left rim light detection for key silhouette faces
          var isTopEdge = (y === 0 || mat[idx - w] === 0);
          var isLeftEdge = (x === 0 || mat[idx - 1] === 0);
          if (rimRgb && (isTopEdge || isLeftEdge) && (!emissiveMats || !emissiveMats[m]) && tn >= 2) {
            data[pIdx] = Math.min(255, Math.round(col[0] * 0.62 + rimRgb[0] * 0.38));
            data[pIdx + 1] = Math.min(255, Math.round(col[1] * 0.62 + rimRgb[1] * 0.38));
            data[pIdx + 2] = Math.min(255, Math.round(col[2] * 0.62 + rimRgb[2] * 0.38));
          } else {
            data[pIdx] = col[0];
            data[pIdx + 1] = col[1];
            data[pIdx + 2] = col[2];
          }
          data[pIdx + 3] = 255;
        } else {
          // Empty pixel: check 4-neighbors for selective colored outline (sel-out)
          var nUp = y > 0 ? mat[idx - w] : 0;
          var nDn = y < h - 1 ? mat[idx + w] : 0;
          var nLf = x > 0 ? mat[idx - 1] : 0;
          var nRt = x < w - 1 ? mat[idx + 1] : 0;
          var neighborMat = nUp || nLf || nDn || nRt;
          if (neighborMat !== 0) {
            var oRamp = rgbCache[neighborMat] || rgbCache[1];
            // Selective outline: top-left lit outlines use slightly softer mid-dark tone (index 1 if emissive/bright, else index 0)
            var isLitSide = (nDn !== 0 || nRt !== 0) && !(nUp !== 0 && nLf !== 0);
            var outIdx = (emissiveMats && emissiveMats[neighborMat]) ? 1 : 0;
            var oc = oRamp[outIdx < oRamp.length ? outIdx : oRamp.length - 1];
            // Lighten slightly on top-left sel-out edge for modern crispness
            var lift = isLitSide ? 14 : 0;
            data[pIdx] = Math.min(255, oc[0] + lift);
            data[pIdx + 1] = Math.min(255, oc[1] + lift);
            data[pIdx + 2] = Math.min(255, oc[2] + lift);
            data[pIdx + 3] = 255;
          }
        }
      }
    }

    // Destination atlas cells [ox, oy, w, h] are strictly disjoint on freshly allocated canvases
    ctx.putImageData(img, ox, oy);
  };

  // --- MODERN HUE-SHIFTED PALETTE RAMPS (WANDERING SWORD / HD-2D XIANXIA INSPIRED) ---
  // Material IDs for Player:
  // 1=Hair, 2=Skin, 3=Eye, 4=InnerTunic(ivory), 5=OuterRobe(teal-azure), 6=GoldTrim/Guard, 7=NavySash/Boots,
  // 8=SwordBlade, 9=Ribbon/JadePendant, 10=Crown/RealmTrim, 11=MetallicArmor(Cân Cốt), 12=OuterCape
  var RAMPS_PLAYER_BASE = {
    1:  ['#131729', '#1f2847', '#354570', '#5c74a8'], // Sculpted midnight-indigo hair
    2:  ['#7d4b44', '#c9886b', '#f2bd9b', '#ffe3c9'], // Warm peach skin with warm shadow
    3:  ['#101a2e', '#1a7582', '#4ae3e8', '#ffffff'], // Expressive lash + luminous jade-cyan iris
    4:  ['#687894', '#a8b9d1', '#e6eef8', '#ffffff'], // Crisp ivory silk inner robe & wide sleeves
    5:  ['#153d4d', '#24667a', '#3d94a6', '#7bd3db'], // Signature Thanh Vân teal-azure outer robe
    6:  ['#6b4416', '#b87f24', '#f0be4d', '#fff2a6'], // Antique gold embroidery, sash clasp & guard
    7:  ['#141b2e', '#24304d', '#3a4c73', '#5c74a6'], // Dark navy waist sash, wrist cuffs & boots
    8:  ['#185e6b', '#33b5bd', '#8ff7f2', '#ffffff'], // Luminous cyan-jade Thanh Vân Spirit Sword
    9:  ['#155761', '#279ca8', '#68e3ed', '#dcfcff'], // Flowing mạt ngạch silk ribbon & jade ring
    10: ['#1c5c63', '#339c9e', '#73e8db', '#e6fffb'], // Jade-gold hair crown & realm trim
    11: ['#2d3a52', '#617699', '#a6bddb', '#f0f7ff'], // Cân Cốt silver-jade pauldrons & bracers
    12: ['#10263b', '#1b415e', '#2d668a', '#579cc2']  // Flowing Kim Vân Phi Phong outer cape
  };

  var RAMPS_PLAYER_TRANS = {
    1:  ['#80604c', '#cfa97e', '#fff0bf', '#ffffff'], // Radiant platinum-white hair (Kiếm Thánh)
    2:  ['#754240', '#cf8d74', '#fad0b1', '#fff3e3'],
    3:  ['#61121c', '#cc2941', '#ffe86b', '#ffffff'], // Blazing golden eyes
    4:  ['#7d5b49', '#cfc0ab', '#fff6e0', '#ffffff'], // Platinum-silk battle tunic
    5:  ['#691823', '#b32d3b', '#f0a630', '#fff099'], // Imperial crimson-gold robe
    6:  ['#570c1e', '#a81e3b', '#ff4769', '#ffe073'], // Scarlet-gold sash & guard
    7:  ['#330e17', '#5e1b2c', '#943045', '#cc566c'],
    8:  ['#781b21', '#e0482b', '#ffd04d', '#ffffff'], // Thái Hư Kim Kiếm blade
    9:  ['#610c23', '#c42748', '#ff4d70', '#ffea99'], // Blazing crimson-gold silk
    10: ['#753912', '#d48020', '#ffe05c', '#fffce3'], // Celestial sun crown
    11: ['#5c2810', '#ab651d', '#f5c24c', '#fffbe0'], // Divine golden armor trim
    12: ['#4d0919', '#941530', '#e03152', '#ff7d91']  // Crimson imperial cloak
  };

  var REALM_ACCENTS = [
    { // 0: Luyện Khí (Teal-Cyan Jade)
      ramp9:  ['#155761', '#279ca8', '#68e3ed', '#dcfcff'],
      ramp10: ['#1c5c63', '#339c9e', '#73e8db', '#e6fffb'],
      ramp5:  null,
      ramp12: null,
      rim: [104, 227, 237]
    },
    { // 1: Trúc Cơ (Emerald-Jade)
      ramp9:  ['#125c49', '#21ad82', '#4effb8', '#d9fff0'],
      ramp10: ['#175740', '#29a373', '#4effb8', '#e3fff4'],
      ramp5:  ['#13404a', '#21707c', '#38a3ad', '#78e0de'],
      ramp12: ['#0e2b38', '#194a5c', '#2b788a', '#57b5bd'],
      rim: [78, 255, 184]
    },
    { // 2: Kim Đan (Azure-Teal + Imperial Gold)
      ramp9:  ['#6e4613', '#bd8322', '#ffd954', '#fff5bf'],
      ramp10: ['#664310', '#c78c24', '#ffd954', '#fffbe0'],
      ramp5:  ['#133a54', '#226487', '#3b94b8', '#78d4ed'],
      ramp12: ['#162647', '#264273', '#3d69a6', '#75a3e0'],
      rim: [255, 217, 84]
    },
    { // 3: Nguyên Anh (Violet + Gold Silk)
      ramp9:  ['#451c6e', '#823bc4', '#c782ff', '#f3dbff'],
      ramp10: ['#411969', '#7d3bbf', '#c782ff', '#f7e6ff'],
      ramp5:  ['#1d2c59', '#314b8f', '#4f73bf', '#8cb0f2'],
      ramp12: ['#22184a', '#3e297a', '#6343ab', '#9d79e0'],
      rim: [199, 130, 255]
    },
    { // 4: Hóa Thần (Celestial White-Gold Sovereign)
      ramp9:  ['#4a7599', '#8cd9f5', '#fff4b8', '#ffffff'],
      ramp10: ['#6e4d16', '#cf9c2f', '#ffef9e', '#ffffff'],
      ramp5:  ['#334d73', '#6185b3', '#b8d7f5', '#ffffff'],
      ramp12: ['#1d3257', '#31548a', '#5282bd', '#9ed0ff'],
      rim: [255, 244, 184]
    }
  ];

  // --- HAND-PIXELLED THANH VÂN KIẾM TIÊN TEMPLATES (WANDERING SWORD STYLE) ---
  var P_HEAD_DOWN = [
    '....hhHHHhh....',
    '..hhHkkHkkHhh..',
    '.hHHkkHHHkkHHh.',
    '.hHHhHHHHHhHHh.',
    'hHHhHsfSfsHhHHh',
    'hHhhSffSffShhHh',
    'hHhheeffffeehHh',
    'hHhsEySffSyEsHh',
    'hHhSEySffSyESHh',
    'hHhsSSffffSSsHh',
    '.hHhsSffffSsHh.',
    '.hHhhssSSsshhH.',
    '..hh..ssss..hh.'
  ];

  var P_HEAD_DOWN_BLINK = [
    '....hhHHHhh....',
    '..hhHkkHkkHhh..',
    '.hHHkkHHHkkHHh.',
    '.hHHhHHHHHhHHh.',
    'hHHhHsfSfsHhHHh',
    'hHhhSffSffShhHh',
    'hHhhsffffffshHh',
    'hHhsSSffffSSsHh',
    'hHheeeSffSeeeHh',
    'hHhsSSffffSSsHh',
    '.hHhsSffffSsHh.',
    '.hHhhssSSsshhH.',
    '..hh..ssss..hh.'
  ];

  var P_HEAD_UP = [
    '....hhHHHhh....',
    '..hhHkkHkkHhh..',
    '.hHHkkHHHkkHHh.',
    '.hHHHHHHHHHHHh.',
    'hHHHkHHHHHkHHHh',
    'hHHHHHHHHHHHHHh',
    'hHHhHHHkHHHhHHh',
    'hHHhHHHHHHHhHHh',
    'hHHhHHHkHHHhHHh',
    'hHHhHHHHHHHhHHh',
    '.hHhHHHHHHHhHh.',
    '.hHhhHHHHHhhHh.',
    '..hhhHHHHHhhh..'
  ];

  // Right-facing 3/4 profile head (mirrored via flipX for left!)
  var P_HEAD_RIGHT = [
    '...hhHHHhh....',
    '.hhHkkHkkHhh..',
    'hHHkkHHHkkHHh.',
    'hHHhHHHHHhHHHh',
    'hHHhHHhHsfSfHh',
    'hHHhHHhSffSfh.',
    'hHHhHHhSfeefS.',
    'hHHhHhsSfyEfS.',
    'hHHhHhSSfyEfS.',
    'hHHhHhsSSfffS.',
    '.hHhHhhssSSfs.',
    '.hHhHHh..sss..',
    '..hhHHh.......'
  ];

  var P_HEAD_RIGHT_BLINK = [
    '...hhHHHhh....',
    '.hhHkkHkkHhh..',
    'hHHkkHHHkkHHh.',
    'hHHhHHHHHhHHHh',
    'hHHhHHhHsfSfHh',
    'hHHhHHhSffSfh.',
    'hHHhHHhSfffff.',
    'hHHhHhsSffffS.',
    'hHHhHhSSffeee.',
    'hHHhHhsSSfffS.',
    '.hHhHhhssSSfs.',
    '.hHhHHh..sss..',
    '..hhHHh.......'
  ];

  // Layered Daoist torso: gold-trimmed teal vest + ivory crossed Y-collar + wide white sleeves + navy/gold sash
  var P_TORSO_DOWN = [
    '....GTTIWITTG....',
    '...GTTaWWWaTTG...',
    '..iWWTTWIGTTWWi..',
    '.iWWWTTIWGTTWWWi.',
    '.IWWWTtGIGtTWWWI.',
    'iWWWWttIGGttWWWWi',
    'iWWWIttWGWttIWWWi',
    'tIWddDDGYGDDddWIt',
    'tdDddDDGYGDDddDdt',
    '.sS..DDgGgDD..Ss.',
    '.ss..tTWIWTt..ss.'
  ];

  var P_TORSO_UP = [
    '....GTTTTTTTG....',
    '...GTTaaTaaTTG...',
    '..iWWTTTTTTTWWi..',
    '.iWWWTTaaTTTWWWi.',
    '.IWWWTTTTTTTWWWI.',
    'iWWWWtTTTTTtWWWWi',
    'iWWWItTTTTTtIWWWi',
    'tIWddDDDDDDDddWIt',
    'tdDddDDGYGDDddDdt',
    '.sS..DDDDDDD..Ss.',
    '.ss..tTTTTTt..ss.'
  ];

  var P_TORSO_RIGHT = [
    '...GTTIWTG...',
    '..GTTaWWWTG..',
    '.iWWTTWIGTG..',
    'iWWWTtIWGTt..',
    'iWWWWtIGGTt..',
    'IWWWItWGGtt..',
    'tIWddDDGYG...',
    'tdDddDDGYG...',
    '.sS..DDgGD...',
    '.ss..tTWIWt..'
  ];

  // Flared split hanfu skirt: ivory center panel with gold cloud detail + teal outer panels with gold trim
  var P_SKIRT_DOWN = [
    '...tTTIWWITTTt...',
    '..tTTaIWWITaTTt..',
    '..tTTaIWWITaTTt..',
    '.tTTTaIWWITaTTTt.',
    '.tTTTaIWGGTaTTTt.',
    '.tTTt.IGWI.tTTt..',
    '.GGGG.IGGI.GGGG..'
  ];

  var P_SKIRT_UP = [
    '...tTTTTTTTTTt...',
    '..tTTaaTTaaTTTt..',
    '..tTTaTTTTaTTTt..',
    '.tTTTaTTTTaTTTTt.',
    '.tTTTaTTTTaTTTTt.',
    '.tTTt.tTTt.tTTt..',
    '.GGGG.GGGG.GGGG..'
  ];

  var P_SKIRT_RIGHT = [
    '..tTTIWWTTt..',
    '.tTTaIWWTTTt.',
    '.tTTaIWWTTt..',
    'tTTTaIWGGTTt.',
    'tTTTaIGWITTt.',
    'tTTt.IGG.tTt.',
    'GGGG.GGG.GGG.'
  ];

  // --- MASTER-CRAFTED THANH VÂN KIẾM TIÊN BUILDER (48x56, footAnchor=(24,51)) ---
  function drawPlayerFrame(buf, dir, anim, frame, realmIdx, isTrans, branch) {
    var bob = 0;
    var leanX = 0;
    var legL = 0, legR = 0;
    var sway = (frame % 2 === 0) ? 0 : -1;
    var blink = (anim === 'idle' && frame === 2);
    var br = branch || 'none';

    if (anim === 'idle') {
      bob = (frame === 1 || frame === 2) ? 1 : 0;
      sway = frame < 2 ? 0 : -1;
    } else if (anim === 'run') {
      var strides = [[-2, 2], [-1, 1], [1, -1], [2, -2], [1, -1], [-1, 1]];
      var st = strides[frame % 6];
      legL = st[0];
      legR = st[1];
      bob = (frame === 1 || frame === 4) ? -1 : 0;
      sway = -2 + (frame % 3);
      if (dir === 'right') leanX = 1;
      else if (dir === 'left') leanX = -1;
    } else if (anim === 'fly') {
      bob = (frame === 1 || frame === 2) ? -1 : 0;
      sway = -2 - (frame % 2);
    } else if (anim === 'dash') {
      bob = 2;
      sway = -4;
      if (dir === 'right') leanX = 2;
      else if (dir === 'left') leanX = -2;
    } else if (anim === 'hurt') {
      bob = 1;
      sway = 2;
      if (dir === 'right') leanX = -2;
      else if (dir === 'left') leanX = 2;
    } else if (anim === 'death') {
      var cy = 41 + frame;
      buf.ellipse(24, cy + 3, 13, 5, realmIdx >= 4 ? 4 : 5, 2, 2);
      if (realmIdx >= 2 || isTrans) buf.ellipse(26, cy + 4, 10, 4, 12, 1, 1);
      buf.ellipse(15, cy + 2, 5, 4, 2, 2, 3);
      buf.ellipse(13, cy + 1, 5, 3, 1, 2, 4);
      buf.rect(11, cy, 4, 1, 10, 3, 5);
      buf.line(25, cy + 5, 38, cy + 6, 8, 2, 4, 1);
      buf.rect(24, cy + 4, 2, 3, 6, 3, 5);
      return;
    }

    var cx = 24 + leanX;
    var hy = (anim === 'fly' ? 10 : 12) + bob;
    var isAtk = anim.indexOf('attack') === 0;
    var isSwordLong = (br === 'kiemy' || isTrans || realmIdx >= 3);
    var robeMat = (realmIdx >= 4 && !isTrans) ? 4 : 5;

    var LEG = {
      h: [1, 1], H: [1, 2], k: [1, 3],
      s: [2, 1], S: [2, 2], f: [2, 3],
      e: [3, 0], E: [3, 2], y: [3, 3],
      i: [4, 1], I: [4, 2], W: [4, 3],
      t: [robeMat, 1], T: [robeMat, 2], a: [robeMat, 3],
      g: [6, 1], G: [6, 2], Y: [6, 3],
      d: [7, 1], D: [7, 2], b: [7, 3],
      r: [9, 1], R: [9, 2], C: [9, 3],
      c: [10, 1], Q: [10, 2], Z: [10, 3]
    };

    // --- 1. ORNATE XIANXIA FLYING SWORD UNDER FEET (anim === 'fly') ---
    if (anim === 'fly') {
      var glowT = (frame % 2 === 0) ? 3 : 2;
      var flySpan = realmIdx >= 3 || isTrans ? 18 : (realmIdx >= 1 ? 16 : 14);
      if (dir === 'left' || dir === 'right') {
        var fDir = dir === 'right' ? 1 : -1;
        buf.line(cx - fDir * flySpan, 49, cx + fDir * flySpan, 49, 8, glowT, 6, 2);
        buf.line(cx - fDir * (flySpan - 2), 49, cx + fDir * (flySpan - 1), 49, 8, 3, 6, 1);
        buf.set(cx + fDir * (flySpan + 1), 49, 8, 3, 6);
        buf.set(cx + fDir * (flySpan + 2), 49, 8, 3, 6);
        // Gold wing-shaped crossguard + jade pommel
        buf.rect(cx - fDir * (flySpan - 2), 47, 2, 5, 6, 3, 6);
        buf.set(cx - fDir * (flySpan - 3), 46, 6, 3, 6);
        buf.set(cx - fDir * (flySpan - 3), 52, 6, 3, 6);
        buf.set(cx - fDir * (flySpan + 1), 49, 9, 3, 6);
      } else {
        buf.line(cx - flySpan, 49, cx + flySpan, 49, 8, glowT, 6, 2);
        buf.line(cx - (flySpan - 2), 49, cx + (flySpan - 2), 49, 8, 3, 6, 1);
        buf.rect(cx - (flySpan - 1), 47, 2, 5, 6, 3, 6);
        buf.set(cx - flySpan - 1, 49, 9, 3, 6);
        buf.set(cx + flySpan + 1, 49, 8, 3, 6);
        buf.rect(cx - 2, 48, 5, 3, 6, 3, 6);
      }
    }

    // --- 2. FLOWING HAIR, RIBBONS & CAPE BEHIND SILHOUETTE ---
    var hairLen = realmIdx >= 3 || isTrans ? 20 : (realmIdx >= 1 ? 16 : 13);
    var capeLen = realmIdx >= 4 || isTrans ? 24 : 20;
    var rPrio = (dir === 'up') ? 6 : 1;

    if (dir === 'down' || dir === 'up') {
      // Kim Vân Phi Phong cape (Kim Đan 2+ / Trans)
      if (realmIdx >= 2 || isTrans) {
        var cw = (realmIdx >= 4 || isTrans) ? 8 : 7;
        for (var cyi = 0; cyi < capeLen; cyi += 3) {
          var spread = Math.floor(cyi * 0.16);
          var cShift = Math.round((sway * cyi) / capeLen);
          buf.rect(cx - cw - spread + cShift, hy + 12 + cyi, (cw + spread) * 2 + 1, 4, 12, cyi > 12 ? 1 : 2, rPrio);
        }
        buf.rect(cx - cw - 3 + sway, hy + 12 + capeLen - 2, (cw + 3) * 2 + 1, 2, 10, 3, rPrio);
      }
      // Flowing back hair mass (visible behind shoulders on down, cascading on up)
      if (dir === 'down') {
        buf.rect(cx - 6, hy + 9, 13, 10, 1, 1, 1);
        if (realmIdx >= 3 || isTrans) {
          buf.rect(cx - 6 + sway, hy + 16, 13, 9, 1, 2, 1);
          if (realmIdx >= 4 || isTrans) buf.rect(cx - 5 + sway, hy + 23, 11, 3, 1, 3, 1);
        }
      }
      // Flowing teal/realm Mạt Ngạch headband ribbons (signature detail!)
      if (dir === 'up') {
        buf.line(cx - 1, hy + 2, cx - 3 + sway, hy + 14, 9, 2, 7, 2);
        buf.line(cx + 1, hy + 2, cx + 3 + sway, hy + 15, 9, 3, 7, 1);
      } else if (realmIdx >= 1 || isTrans) {
        buf.line(cx - 6, hy + 5, cx - 9 + sway, hy + 14, 9, 2, 1, 1);
        buf.line(cx + 6, hy + 5, cx + 9 - sway, hy + 14, 9, 2, 1, 1);
      }
      // Celestial Tiên Đới floating silk (Nguyên Anh 3+ / Trans / Linh Mạch)
      if (realmIdx >= 3 || isTrans || br === 'linhmach') {
        var sArc = br === 'linhmach' ? 14 : 11;
        buf.line(cx - 7, hy + 13, cx - sArc + sway, hy + 22, 9, 2, 1, 2);
        buf.line(cx - sArc + sway, hy + 22, cx - sArc + 2 + sway, hy + 31, 9, 3, 1, 1);
        buf.line(cx + 7, hy + 13, cx + sArc - sway, hy + 22, 9, 2, 1, 2);
        buf.line(cx + sArc - sway, hy + 22, cx + sArc - 2 - sway, hy + 31, 9, 3, 1, 1);
      }
    } else {
      var backSign = dir === 'right' ? -1 : 1;
      if (realmIdx >= 2 || isTrans) {
        buf.line(cx + backSign * 2, hy + 13, cx + backSign * (10 - sway), hy + 27, 12, 2, 1, 4);
        buf.line(cx + backSign * (5 - sway), hy + 21, cx + backSign * (12 - sway), hy + 35, 12, 1, 1, 4);
        buf.line(cx + backSign * (9 - sway), hy + 34, cx + backSign * (12 - sway), hy + 37, 10, 3, 1, 2);
      }
      // Flowing ponytail + twin teal silk ribbons streaming behind side profile
      buf.line(cx + backSign * 4, hy + 5, cx + backSign * (8 - sway), hy + 14, 1, 2, 2, 3);
      buf.line(cx + backSign * (7 - sway), hy + 14, cx + backSign * (10 - sway), hy + 14 + Math.floor(hairLen * 0.6), 1, realmIdx >= 4 || isTrans ? 3 : 2, 2, 2);
      buf.line(cx + backSign * 4, hy + 4, cx + backSign * (10 - sway), hy + 10, 9, 2, 3, 1);
      buf.line(cx + backSign * 4, hy + 5, cx + backSign * (12 - sway), hy + 13, 9, 3, 2, 1);
      if (realmIdx >= 3 || isTrans || br === 'linhmach') {
        buf.line(cx + backSign * 3, hy + 14, cx + backSign * (12 - sway), hy + 24, 9, 2, 1, 2);
        buf.line(cx + backSign * (12 - sway), hy + 24, cx + backSign * (14 - sway), hy + 31, 9, 3, 1, 1);
      }
    }

    // --- 3. SCULPTED HEAD, PARTED BANGS, CROWN & HAIRPIN ---
    // Topknot & Realm Jade-Gold Hair Crown
    if (isTrans) {
      buf.rect(cx - 2, hy - 5, 5, 6, 1, 3, 4);
      buf.line(cx - 3, hy - 2, cx - 6, hy - 7, 1, 3, 4, 2);
      buf.line(cx + 3, hy - 2, cx + 6, hy - 7, 1, 3, 4, 2);
      buf.rect(cx - 3, hy - 4, 7, 2, 10, 3, 5);
      buf.set(cx, hy - 5, 10, 3, 6);
    } else {
      var crownX = dir === 'right' ? cx - 2 : (dir === 'left' ? cx + 2 : cx);
      buf.rect(crownX - 1, hy - 4, 3, 4, 1, 2, 4);
      buf.set(crownX, hy - 4, 1, 3, 4);
      if (realmIdx === 0) {
        // Signature Wandering Sword slender jade guan + golden hairpin
        buf.rect(crownX - 1, hy - 3, 3, 2, 10, 2, 5);
        buf.set(crownX, hy - 3, 10, 3, 5);
        buf.rect(crownX - 3, hy - 2, 7, 1, 6, 3, 6); // Golden hairpin
      } else if (realmIdx === 1) {
        buf.rect(crownX - 2, hy - 3, 5, 2, 10, 3, 5);
        buf.rect(crownX - 4, hy - 2, 9, 1, 6, 3, 6);
      } else if (realmIdx === 2) {
        buf.rect(crownX - 2, hy - 4, 5, 3, 6, 3, 5);
        buf.rect(crownX - 1, hy - 4, 3, 2, 10, 3, 6);
        buf.rect(crownX - 4, hy - 2, 9, 1, 6, 3, 6);
      } else if (realmIdx === 3) {
        buf.rect(crownX - 3, hy - 3, 7, 3, 10, 2, 5);
        buf.line(crownX - 3, hy - 3, crownX - 4, hy - 6, 10, 3, 5, 1);
        buf.line(crownX, hy - 3, crownX, hy - 7, 10, 3, 6, 1);
        buf.line(crownX + 3, hy - 3, crownX + 4, hy - 6, 10, 3, 5, 1);
      } else {
        buf.rect(crownX - 4, hy - 3, 9, 3, 6, 3, 5);
        buf.line(crownX - 4, hy - 3, crownX - 5, hy - 6, 6, 3, 5, 1);
        buf.line(crownX + 4, hy - 3, crownX + 5, hy - 6, 6, 3, 5, 1);
        buf.rect(crownX - 1, hy - 7, 3, 3, 9, 3, 6);
      }
    }

    if (dir === 'down') {
      buf.stampGrid(cx - 7, hy, blink ? P_HEAD_DOWN_BLINK : P_HEAD_DOWN, LEG, 4, false);
    } else if (dir === 'up') {
      buf.stampGrid(cx - 7, hy, P_HEAD_UP, LEG, 4, false);
    } else {
      var flip = (dir === 'left');
      buf.stampGrid(cx - 7, hy, blink ? P_HEAD_RIGHT_BLINK : P_HEAD_RIGHT, LEG, 4, flip);
    }

    // --- 4. LAYERED HANFU TORSO, WIDE SLEEVES & SASH ---
    var ty = hy + 13;
    if (dir === 'down') {
      buf.stampGrid(cx - 8, ty, P_TORSO_DOWN, LEG, 4, false);
      // Hanging jade ring pendant & tassel on left hip (signature detail!)
      buf.set(cx - 3, ty + 9, 9, 3, 5);
      buf.line(cx - 3, ty + 10, cx - 4 + sway, ty + 14, 9, 2, 5, 1);
      if (br === 'linhmach') buf.set(cx, ty + 4, 9, 3, 5);
    } else if (dir === 'up') {
      buf.stampGrid(cx - 8, ty, P_TORSO_UP, LEG, 4, false);
      // Diagonal sword scabbard across back (matching turnaround!)
      buf.line(cx - 6, ty + 13, cx + 6, ty - 1, 7, 2, 6, 2);
      buf.set(cx - 6, ty + 13, 6, 3, 7); // Gold scabbard chape
      buf.rect(cx + 5, ty - 2, 3, 2, 6, 3, 7); // Gold crossguard
      buf.line(cx + 7, ty - 2, cx + 9, ty - 5, 9, 3, 7, 1); // Cyan wrapped hilt
    } else {
      buf.stampGrid(cx - 6, ty, P_TORSO_RIGHT, LEG, 4, dir === 'left');
    }

    // Branch Affinity: Cân Cốt metallic shoulder pauldrons & wrist bracers
    if (br === 'cancot' && !isTrans) {
      if (dir === 'down' || dir === 'up') {
        buf.rect(cx - 7, ty, 3, 4, 11, 3, 5);
        buf.rect(cx + 5, ty, 3, 4, 11, 2, 5);
        buf.rect(cx - 8, ty + 7, 3, 2, 11, 3, 5);
        buf.rect(cx + 6, ty + 7, 3, 2, 11, 2, 5);
      } else {
        buf.rect(cx - 3, ty, 5, 3, 11, 3, 5);
      }
    } else if (realmIdx >= 2 || isTrans) {
      if (dir === 'down' || dir === 'up') {
        buf.rect(cx - 6, ty, 3, 2, 6, 3, 5);
        buf.rect(cx + 4, ty, 3, 2, 6, 2, 5);
      }
    }

    // --- 5. FLARED SPLIT SKIRT & CLOUD-TREAD BOOTS ---
    var ly = ty + 10;
    var hemShift = isAtk ? (dir === 'right' ? -1 : (dir === 'left' ? 1 : 0)) : 0;
    if (anim === 'dash') {
      var dBack = dir === 'right' ? -1 : 1;
      buf.stampGrid(cx - 6 + dBack, ly, dir === 'down' ? P_SKIRT_DOWN : (dir === 'up' ? P_SKIRT_UP : P_SKIRT_RIGHT), LEG, 3, dir === 'left');
      buf.line(cx + dBack * 3, ly + 2, cx + dBack * 12, ly + 6, robeMat, 1, 2, 3);
      buf.rect(cx - 5, ly + 6, 4, 4, 7, 2, 4);
      buf.rect(cx + 2, ly + 6, 4, 4, 7, 2, 4);
    } else {
      if (dir === 'down') {
        buf.stampGrid(cx - 8 + hemShift, ly, P_SKIRT_DOWN, LEG, 3, false);
      } else if (dir === 'up') {
        buf.stampGrid(cx - 8 + hemShift, ly, P_SKIRT_UP, LEG, 3, false);
      } else {
        buf.stampGrid(cx - 6 + hemShift, ly, P_SKIRT_RIGHT, LEG, 3, dir === 'left');
      }
      // Stride boots
      var footY = anim === 'fly' ? 43 : 45;
      var lOff = anim === 'fly' ? -2 : Math.round(legL * 0.65);
      var rOff = anim === 'fly' ? 2 : Math.round(legR * 0.65);
      buf.rect(cx - 4 + lOff, footY + (anim === 'fly' ? 0 : Math.min(0, -legL)), 4, 5, 7, 2, 4);
      buf.rect(cx + 1 + rOff, footY + (anim === 'fly' ? 0 : Math.min(0, -legR)), 4, 5, 7, 2, 4);
      buf.rect(cx - 3 + lOff, footY + 4, 3, 1, 6, 2, 5); // Gold boot trim
      buf.rect(cx + 1 + rOff, footY + 4, 3, 1, 6, 2, 5);
    }

    // --- 6. THANH VÂN SPIRIT SWORD & ACTION ARMS ---
    function drawBlade(gx, gy, tx, tyEnd, toneTop, prio) {
      buf.line(gx, gy, tx, tyEnd, 8, toneTop, prio, 2);
      buf.line(gx, gy, tx, tyEnd, 8, 3, prio + 1, 1);
      buf.set(tx, tyEnd, 8, 3, prio + 1);
      if (isSwordLong) {
        var ux = tx - gx, uy = tyEnd - gy;
        var ul = Math.hypot(ux, uy) || 1;
        buf.line(tx, tyEnd, Math.round(tx + (ux / ul) * 4), Math.round(tyEnd + (uy / ul) * 4), 8, 3, prio + 1, 1);
      }
    }

    var swordTone = (isTrans || realmIdx >= 4) ? 3 : 2;
    if (!isAtk && anim !== 'fly') {
      if (dir === 'down') {
        // Peeking diagonal sword hilt behind left shoulder (like the front turnaround!) + sword held on right
        buf.rect(cx - 8, ty - 1, 3, 2, 6, 3, 2);
        buf.line(cx - 8, ty - 1, cx - 10, ty - 3, 9, 3, 2, 1);
        buf.rect(cx + 6, ty + 8, 4, 2, 6, 3, 6);
        drawBlade(cx + 8, ty + 10, cx + 12, ty + 22, swordTone, 5);
        buf.set(cx + 5, ty + 9, 9, 3, 6);
      } else if (dir === 'left' || dir === 'right') {
        var sd = dir === 'right' ? 1 : -1;
        buf.rect(cx + sd * 5, ty + 6, 2, 3, 6, 3, 6);
        if (anim === 'dash') {
          drawBlade(cx + sd * 4, ty + 7, cx - sd * 11, ty + 10, swordTone, 5);
        } else {
          drawBlade(cx + sd * 6, ty + 7, cx + sd * 14, ty + 14, swordTone, 5);
        }
      }
    } else if (isAtk) {
      var reach = frame === 0 ? 11 : (anim === 'attack3' ? 18 : 15);
      var syOff = anim === 'attack2' ? -5 : (anim === 'attack3' ? 1 : 0);
      if (dir === 'down') {
        buf.rect(cx + 5, ty + 3, 4, 5, 4, 3, 5);
        buf.set(cx + 6, ty + 8, 2, 3, 6);
        buf.rect(cx + 4, ty + 9, 5, 2, 6, 3, 6);
        drawBlade(cx + 6, ty + 11, cx - 5 + frame * 5, ty + 14 + Math.round(reach * 0.55), 3, 5);
      } else if (dir === 'up') {
        buf.rect(cx + 4, ty - 1, 3, 5, 4, 2, 4);
        buf.rect(cx + 3, ty - 2, 4, 2, 6, 3, 5);
        drawBlade(cx + 5, ty - 3, cx + 1 - frame * 3, ty - 12, 3, 2);
      } else {
        var ad = dir === 'right' ? 1 : -1;
        buf.rect(cx + ad * 3, ty + 1 + syOff, 5, 4, 4, 3, 5);
        buf.set(cx + ad * 8, ty + 2 + syOff, 2, 3, 6);
        buf.rect(cx + ad * 8, ty + syOff, 2, 5, 6, 3, 6);
        var tipY = ty + 2 + syOff + (anim === 'attack2' ? -frame * 2 : (frame === 1 ? 2 : -1));
        drawBlade(cx + ad * 10, ty + 2 + syOff, cx + ad * (10 + reach), tipY, 3, 5);
      }
    } else if (anim === 'fly') {
      // Heroic Ngự Kiếm stance: one hand casting radiant Kiếm Quyết, other arm holding spirit sword!
      buf.rect(cx + 5, ty - 1, 4, 5, 4, 3, 5);
      buf.rect(cx + 7, ty - 2, 2, 3, 2, 3, 6);
      buf.set(cx + 8, ty - 3, 9, 3, 7);
      buf.set(cx + 9, ty - 3, 9, 3, 7);
      // Extended sword in opposite hand
      buf.rect(cx - 10, ty + 5, 3, 2, 6, 3, 6);
      drawBlade(cx - 10, ty + 6, cx - 19, ty + 11, 3, 5);
    }
  }

  // --- ENEMY BUILDER (32x36) ---
  // Mat 1=Outline/DarkArmor, 2=Skin/Body, 3=Eye/Core, 4=Robe/ArmorMain, 5=Accent/Trim, 6=Weapon/Orb
  var ENEMY_PALETTES = {
    bamboo_melee:  { 1: ['#14261c', '#20452e', '#326e45', '#4b9e63'], 2: ['#2e3830', '#5a6e5e', '#88a38d', '#b8d1bd'], 3: ['#701224', '#c9263e', '#ff4f69', '#ffd6de'], 4: ['#182921', '#284a39', '#3f7356', '#5fa37a'], 5: ['#4a3519', '#8a642c', '#cc9b43', '#ffe082'], 6: ['#2e3647', '#5e6b85', '#9eb0cf', '#edf4ff'] },
    bamboo_ranged: { 1: ['#1a291b', '#2b4d2c', '#457a44', '#6ab066'], 2: ['#2b2638', '#524969', '#81749e', '#b5a9d4'], 3: ['#14543d', '#249e72', '#52ffba', '#d9fff0'], 4: ['#1c2e24', '#305440', '#488260', '#6db88b'], 5: ['#2b4737', '#4a7a5c', '#73bd8c', '#b8ffd0'], 6: ['#154d39', '#28a373', '#63ffbe', '#ffffff'] },
    ice_melee:     { 1: ['#142840', '#1f446b', '#316a9e', '#529cd4'], 2: ['#2c3d54', '#526e91', '#82a7cf', '#c2e2ff'], 3: ['#195370', '#33a3cc', '#70eeff', '#ffffff'], 4: ['#17314a', '#285780', '#4083b8', '#73baf0'], 5: ['#324e6e', '#5a83ad', '#94c4f0', '#e0f4ff'], 6: ['#245675', '#489ec7', '#96ebff', '#ffffff'] },
    ice_ranged:    { 1: ['#172745', '#274375', '#3e6bb0', '#6ea3eb'], 2: ['#354361', '#6579a3', '#9db3de', '#dbe8ff'], 3: ['#214b80', '#4290e6', '#82d4ff', '#ffffff'], 4: ['#1e3054', '#32528c', '#4d7bc7', '#82b3fa'], 5: ['#3b5a8a', '#6893cf', '#a6ccff', '#ebf5ff'], 6: ['#20638c', '#44b6ed', '#9ef2ff', '#ffffff'] },
    fire_melee:    { 1: ['#2e1010', '#541a18', '#8c2e26', '#c94c38'], 2: ['#361b18', '#6b3228', '#a6503c', '#db7a58'], 3: ['#7a2008', '#d44811', '#ff8c26', '#fff29c'], 4: ['#241214', '#4a2224', '#7d3838', '#b55650'], 5: ['#57220d', '#9e4314', '#e87823', '#ffd059'], 6: ['#421912', '#8a341e', '#e36429', '#ffe173'] },
    fire_ranged:   { 1: ['#301218', '#591e27', '#91343e', '#cc565b'], 2: ['#3d2326', '#754146', '#b06669', '#e39b9b'], 3: ['#7a260a', '#db5414', '#ffa32b', '#fff5b8'], 4: ['#29131b', '#522232', '#8a3851', '#c75a78'], 5: ['#632412', '#ad4618', '#f28029', '#ffd46b'], 6: ['#75230b', '#cf4813', '#ff992b', '#ffffff'] },
    demon_melee:   { 1: ['#240c1a', '#42142f', '#73224e', '#ad3872'], 2: ['#2e1c2b', '#573652', '#8a5882', '#bd86b5'], 3: ['#7a0d25', '#d41c40', '#ff476c', '#ffd9e1'], 4: ['#1c0b17', '#38162c', '#5e2449', '#8c3b6c'], 5: ['#542617', '#964b26', '#d9853b', '#ffcf6e'], 6: ['#362436', '#6b4d6e', '#ad86b3', '#f5dbff'] },
    demon_ranged:  { 1: ['#1d0c29', '#38154d', '#622685', '#9643c2'], 2: ['#2c213b', '#54406e', '#856aa8', '#baa1db'], 3: ['#61116e', '#b324c7', '#f066ff', '#ffe6ff'], 4: ['#190b24', '#311547', '#532575', '#8241b0'], 5: ['#471952', '#822e94', '#c954e0', '#f7b2ff'], 6: ['#54146b', '#a82cd4', '#f278ff', '#ffffff'] }
  };

  function drawEnemyFrame(buf, archId, dir, anim, frame) {
    var cfg = TK.CFG.ENEMY_TYPES[archId];
    var isRanged = cfg && cfg.kind === 'ranged';
    var bob = (anim === 'walk' && (frame % 2 === 1)) ? -1 : (anim === 'idle' && frame === 1 ? 1 : 0);
    var leg = (anim === 'walk') ? ((frame % 4 === 0) ? -1 : (frame % 4 === 2 ? 1 : 0)) : 0;

    if (anim === 'death') {
      buf.ellipse(16, 29, 9, 4, 4, 1, 2);
      buf.ellipse(14, 27, 4, 3, 2, 1, 3);
      return;
    }

    var cx = 16;
    var hy = 6 + bob;

    if (isRanged) {
      // Conical Xianxia hat / hooded sorcerer silhouette
      buf.ellipse(cx, hy + 2, 7.5, 2.5, 1, 2, 4);
      buf.ellipse(cx, hy, 4, 2.2, 1, 3, 5);
      buf.rect(cx - 3, hy + 3, 7, 5, 2, 2, 2);
      if (dir !== 'up') {
        var off = dir === 'left' ? -1 : (dir === 'right' ? 1 : 0);
        buf.set(cx - 1 + off, hy + 5, 3, 3, 4);
        buf.set(cx + 1 + off, hy + 5, 3, 3, 4);
      }
      // Flowing robe
      buf.rect(cx - 4, hy + 8, 9, 13, 4, 2, 3);
      buf.rect(cx - 3, hy + 9, 5, 9, 4, 3, 3);
      buf.rect(cx - 4, hy + 15, 9, 2, 5, 2, 4);
      buf.rect(cx - 3 + leg, hy + 21, 3, 4, 1, 1, 2);
      buf.rect(cx + 1 - leg, hy + 21, 3, 4, 1, 1, 2);
      // Floating talisman orb / staff
      var orbTone = (anim === 'windup' || anim === 'attack') ? 3 : 2;
      var ox = dir === 'left' ? cx - 8 : (dir === 'right' ? cx + 8 : cx + 6);
      var oy = anim === 'windup' ? hy + 7 : hy + 12;
      buf.ellipse(ox, oy, 2.5, 2.5, 6, orbTone, 6);
    } else {
      // Horned demon martial artist / blade guardian
      buf.rect(cx - 4, hy - 2, 2, 3, 5, 3, 4);
      buf.rect(cx + 3, hy - 2, 2, 3, 5, 3, 4);
      buf.ellipse(cx, hy + 3, 4.2, 3.5, 2, 2, 3);
      if (dir !== 'up') {
        var eo = dir === 'left' ? -1 : (dir === 'right' ? 1 : 0);
        buf.set(cx - 1 + eo, hy + 3, 3, 3, 5);
        buf.set(cx + 2 + eo, hy + 3, 3, 3, 5);
      }
      buf.rect(cx - 5, hy + 7, 11, 10, 4, 2, 3);
      buf.rect(cx - 4, hy + 7, 4, 6, 4, 3, 3);
      buf.rect(cx - 5, hy + 14, 11, 2, 5, 2, 4);
      buf.rect(cx - 4 + leg, hy + 17, 3, 7, 1, 2, 2);
      buf.rect(cx + 2 - leg, hy + 17, 3, 7, 1, 2, 2);

      // Heavy Demon Blade
      var wx = dir === 'left' ? cx - 7 : (dir === 'right' ? cx + 7 : cx + 6);
      if (anim === 'windup') {
        buf.line(wx, hy + 7, wx + (dir === 'left' ? 3 : -3), hy - 2, 6, 3, 6, 2);
      } else if (anim === 'attack') {
        buf.line(cx, hy + 11, cx + (dir === 'left' ? -12 : (dir === 'right' ? 12 : 10)), hy + 14, 6, 3, 6, 2);
      } else {
        buf.line(wx, hy + 10, wx + (dir === 'left' ? -3 : 3), hy + 18, 6, 2, 5, 1);
      }
    }
  }

  // --- REGIONAL MINI-BOSS BUILDER (44x52) ---
  var MINIBOSS_PALETTES = {
    mb_bamboo: { 1: ['#0f2419', '#1e4a31', '#347a50', '#58b87d'], 2: ['#2c3b32', '#557360', '#8bb59a', '#cce8d6'], 3: ['#134f38', '#27a372', '#61ffb8', '#ffffff'], 4: ['#142e23', '#22543e', '#388561', '#5ec492'], 5: ['#543c16', '#9e7426', '#e6b449', '#fff099'], 6: ['#1b4d3f', '#359e7c', '#73ffd0', '#ffffff'] },
    mb_ice:    { 1: ['#112540', '#1e4573', '#326ea8', '#5ba7e6'], 2: ['#354a66', '#698ab5', '#a6c8f0', '#e3f4ff'], 3: ['#1b5575', '#3aaee0', '#8cf4ff', '#ffffff'], 4: ['#153052', '#26578f', '#3f84cf', '#7bc2ff'], 5: ['#35597a', '#6899c7', '#b0dcff', '#ffffff'], 6: ['#1d5e80', '#40b4e6', '#a3f4ff', '#ffffff'] },
    mb_fire:   { 1: ['#2b0d0d', '#541815', '#8f2c22', '#cf4934'], 2: ['#3d1915', '#783226', '#b8513c', '#f0845d'], 3: ['#7a1d06', '#db460f', '#ff9626', '#fff6b0'], 4: ['#240e11', '#4d1c22', '#823138', '#bd5258'], 5: ['#5e240c', '#ab4815', '#f28226', '#ffdb6e'], 6: ['#61180d', '#bd3517', '#ff7926', '#ffffff'] }
  };

  function drawMiniBossFrame(buf, mbId, dir, anim, frame) {
    var bob = (frame % 2 === 1 && (anim === 'idle' || anim === 'walk')) ? -1 : 0;
    if (anim === 'death') {
      buf.ellipse(22, 40, 14, 6, 4, 1, 2);
      buf.ellipse(18, 37, 6, 4, 2, 1, 3);
      return;
    }
    var cx = 22;
    var hy = 7 + bob;

    // Ornate shoulder halo / mantle
    buf.ellipse(cx, hy + 15, 11, 6, 5, 2, 1);
    // Horns / Crown
    buf.rect(cx - 6, hy - 3, 3, 5, 5, 3, 4);
    buf.rect(cx + 4, hy - 3, 3, 5, 5, 3, 4);
    buf.ellipse(cx, hy + 4, 5.5, 4.5, 2, 2, 3);
    if (dir !== 'up') {
      buf.set(cx - 2, hy + 4, 3, 3, 5);
      buf.set(cx + 2, hy + 4, 3, 3, 5);
    }

    // Broad armored torso
    buf.rect(cx - 8, hy + 9, 17, 15, 4, 2, 3);
    buf.rect(cx - 7, hy + 10, 6, 8, 4, 3, 3);
    buf.rect(cx - 8, hy + 20, 17, 3, 5, 2, 4);
    buf.ellipse(cx, hy + 15, 2.5, 2.5, 3, 3, 5);

    var leg = anim === 'walk' ? ((frame % 4 === 0) ? -2 : (frame % 4 === 2 ? 2 : 0)) : 0;
    buf.rect(cx - 6 + leg, hy + 24, 5, 11, 1, 2, 2);
    buf.rect(cx + 2 - leg, hy + 24, 5, 11, 1, 2, 2);

    // Greatsword / Relic Weapon
    var wTone = (anim.indexOf('telegraph') === 0 || anim.indexOf('attack') === 0) ? 3 : 2;
    var sd = dir === 'left' ? -1 : 1;
    if (anim === 'telegraph1' || anim === 'telegraph2') {
      buf.line(cx + sd * 6, hy + 12, cx + sd * 3, hy - 4, 6, 3, 6, 3);
    } else if (anim === 'attack1' || anim === 'attack2') {
      buf.line(cx + sd * 5, hy + 15, cx + sd * 18, hy + 18, 6, 3, 6, 3);
    } else {
      buf.line(cx + sd * 8, hy + 13, cx + sd * 11, hy + 29, 6, wTone, 5, 2);
    }
  }

  // --- FINAL BOSS BUILDER: HỘ PHÁP MA TƯỚNG (56x64) ---
  var BOSS_PALETTE = {
    1: ['#1c0812', '#381024', '#631d3d', '#99325f'], // Crimson-obsidian armor
    2: ['#2e1d29', '#57364e', '#8c5a7e', '#c78bb6'], // Demonic skin
    3: ['#7a0823', '#db163e', '#ff476c', '#ffffff'], // Glowing demon eyes/core
    4: ['#140812', '#2b1026', '#4a1c40', '#732e63'], // Heavy breastplate
    5: ['#5c3810', '#ab6e1f', '#f0ae35', '#fff099'], // Gold demon pauldrons/horns
    6: ['#420f1c', '#9e1b37', '#ff3b5c', '#ffdce3'], // Colossal blood-iron blade
    7: ['#380915', '#78112a', '#bf2145', '#ff547a']  // Trailing tattered crimson cape
  };

  function drawFinalBossFrame(buf, dir, anim, frame) {
    var bob = (frame % 2 === 1 && (anim === 'idle' || anim === 'walk')) ? -1 : 0;
    if (anim === 'death') {
      buf.ellipse(28, 50, 18, 7, 4, 1, 2);
      buf.ellipse(22, 46, 8, 5, 7, 2, 3);
      buf.line(30, 48, 48, 52, 6, 2, 4, 2);
      return;
    }
    var cx = 28;
    var hy = 8 + bob;

    // Sweeping demon cape
    buf.rect(cx - 13, hy + 12, 26, 29, 7, 1, 1);
    buf.rect(cx - 11, hy + 14, 22, 25, 7, 2, 1);

    // Massive curved horns & armored helm
    buf.line(cx - 5, hy + 3, cx - 10, hy - 4, 5, 3, 4, 2);
    buf.line(cx + 5, hy + 3, cx + 10, hy - 4, 5, 3, 4, 2);
    buf.ellipse(cx, hy + 6, 6.5, 5.5, 1, 2, 3);
    buf.rect(cx - 4, hy + 3, 9, 2, 5, 2, 4);
    if (dir !== 'up') {
      buf.rect(cx - 4, hy + 6, 2, 2, 3, 3, 5);
      buf.rect(cx + 3, hy + 6, 2, 2, 3, 3, 5);
    }

    // Colossal pauldrons & chestplate
    buf.rect(cx - 13, hy + 11, 7, 7, 5, 2, 4);
    buf.rect(cx + 7, hy + 11, 7, 7, 5, 2, 4);
    buf.rect(cx - 10, hy + 12, 21, 19, 4, 2, 3);
    buf.rect(cx - 9, hy + 13, 8, 10, 4, 3, 3);
    buf.rect(cx - 10, hy + 27, 21, 3, 5, 3, 4);
    buf.ellipse(cx, hy + 19, 3.2, 3.2, 3, 3, 5); // glowing demonic core

    var ls = anim === 'walk' ? ((frame % 4 === 0) ? -2 : (frame % 4 === 2 ? 2 : 0)) : 0;
    buf.rect(cx - 8 + ls, hy + 31, 6, 15, 1, 2, 2);
    buf.rect(cx + 3 - ls, hy + 31, 6, 15, 1, 2, 2);

    // Greatsword poses matching 3 Boss telegraphs
    var sd = dir === 'left' ? -1 : 1;
    if (anim === 'teleSweep') {
      buf.line(cx + sd * 10, hy + 22, cx + sd * 21, hy + 30, 6, 3, 6, 3);
    } else if (anim === 'sweep') {
      buf.line(cx - sd * 4, hy + 25, cx + sd * 23, hy + 27, 6, 3, 6, 4);
    } else if (anim === 'teleDash') {
      buf.line(cx - sd * 8, hy + 18, cx - sd * 20, hy + 14, 6, 3, 6, 3);
    } else if (anim === 'dash') {
      buf.line(cx + sd * 6, hy + 18, cx + sd * 25, hy + 19, 6, 3, 6, 4);
    } else if (anim === 'teleRain' || anim === 'castRain') {
      buf.line(cx + sd * 8, hy + 14, cx + sd * 8, hy - 7, 6, 3, 6, 3);
    } else {
      buf.rect(cx + sd * 10, hy + 19, 4, 4, 5, 3, 5);
      buf.line(cx + sd * 12, hy + 21, cx + sd * 15, hy + 41, 6, 2, 5, 3);
    }
  }

  // --- AUTHORITATIVE PROP_META & TILE ART ---
  var PROP_META = {
    pavilion_main: {
      w: 112, h: 96, anchorX: 56, footY: 92,
      collRect: { x: 10, y: 58, w: 92, h: 34 }, collRects: null,
      canopyH: 58, frames: 1, glow: { radius: 46, color: 'rgba(255, 200, 100, 0.28)', ox: 0, oy: -28 }
    },
    pavilion_side: {
      w: 80, h: 78, anchorX: 40, footY: 74,
      collRect: { x: 8, y: 46, w: 64, h: 28 }, collRects: null,
      canopyH: 46, frames: 1, glow: { radius: 34, color: 'rgba(255, 200, 100, 0.22)', ox: 0, oy: -22 }
    },
    archway_gate: {
      w: 96, h: 72, anchorX: 48, footY: 68,
      collRect: null,
      collRects: [{ x: 6, y: 48, w: 18, h: 20 }, { x: 72, y: 48, w: 18, h: 20 }],
      canopyH: 48, frames: 1, glow: null
    },
    stone_lantern: {
      w: 18, h: 30, anchorX: 9, footY: 28,
      collRect: { x: 4, y: 19, w: 10, h: 9 }, collRects: null,
      canopyH: 19, frames: 2, glow: { radius: 52, color: 'rgba(255, 212, 110, 0.36)', ox: 0, oy: -18 }
    },
    tulinhtran: {
      w: 64, h: 40, anchorX: 32, footY: 20,
      collRect: null, collRects: null,
      canopyH: 0, frames: 4, glow: { radius: 66, color: 'rgba(92, 240, 255, 0.34)', ox: 0, oy: 0 }
    },
    waypoint_locked: {
      w: 44, h: 52, anchorX: 22, footY: 48,
      collRect: { x: 14, y: 34, w: 16, h: 14 }, collRects: null,
      canopyH: 34, frames: 1, glow: { radius: 28, color: 'rgba(130, 160, 200, 0.16)', ox: 0, oy: -18 }
    },
    waypoint_open: {
      w: 44, h: 52, anchorX: 22, footY: 48,
      collRect: { x: 14, y: 34, w: 16, h: 14 }, collRects: null,
      canopyH: 34, frames: 4, glow: { radius: 74, color: 'rgba(94, 244, 255, 0.4)', ox: 0, oy: -20 }
    },
    bamboo_cluster_lg: {
      w: 36, h: 64, anchorX: 18, footY: 60,
      collRect: { x: 10, y: 48, w: 16, h: 12 }, collRects: null,
      canopyH: 48, frames: 1, glow: null
    },
    bamboo_cluster_sm: {
      w: 24, h: 46, anchorX: 12, footY: 43,
      collRect: { x: 6, y: 34, w: 12, h: 9 }, collRects: null,
      canopyH: 34, frames: 1, glow: null
    },
    snow_pine: {
      w: 40, h: 60, anchorX: 20, footY: 56,
      collRect: { x: 13, y: 44, w: 14, h: 12 }, collRects: null,
      canopyH: 44, frames: 1, glow: null
    },
    frost_crystal: {
      w: 24, h: 34, anchorX: 12, footY: 31,
      collRect: { x: 5, y: 20, w: 14, h: 11 }, collRects: null,
      canopyH: 20, frames: 2, glow: { radius: 44, color: 'rgba(126, 230, 255, 0.34)', ox: 0, oy: -12 }
    },
    magma_vent: {
      w: 28, h: 28, anchorX: 14, footY: 25,
      collRect: { x: 5, y: 13, w: 18, h: 12 }, collRects: null,
      canopyH: 13, frames: 2, glow: { radius: 58, color: 'rgba(255, 118, 48, 0.42)', ox: 0, oy: -8 }
    },
    volcanic_rock: {
      w: 32, h: 32, anchorX: 16, footY: 29,
      collRect: { x: 4, y: 15, w: 24, h: 14 }, collRects: null,
      canopyH: 15, frames: 1, glow: null
    },
    demon_pillar: {
      w: 24, h: 52, anchorX: 12, footY: 48,
      collRect: { x: 5, y: 35, w: 14, h: 13 }, collRects: null,
      canopyH: 35, frames: 2, glow: { radius: 42, color: 'rgba(255, 71, 120, 0.32)', ox: 0, oy: -28 }
    },
    demon_altar: {
      w: 56, h: 48, anchorX: 28, footY: 44,
      collRect: { x: 8, y: 24, w: 40, h: 20 }, collRects: null,
      canopyH: 24, frames: 2, glow: { radius: 70, color: 'rgba(255, 58, 102, 0.36)', ox: 0, oy: -16 }
    },
    chest_closed: {
      w: 24, h: 22, anchorX: 12, footY: 20,
      collRect: { x: 4, y: 10, w: 16, h: 10 }, collRects: null,
      canopyH: 10, frames: 1, glow: { radius: 26, color: 'rgba(255, 224, 102, 0.25)', ox: 0, oy: -6 }
    },
    chest_open: {
      w: 24, h: 22, anchorX: 12, footY: 20,
      collRect: { x: 4, y: 10, w: 16, h: 10 }, collRects: null,
      canopyH: 10, frames: 1, glow: null
    }
  };

  function hash2D(x, y, seed) {
    var h = (x * 374761393 + y * 668265263 + (seed || 0) * 1442695041) | 0;
    h = (h ^ (h >> 13)) * 1274126177;
    return ((h ^ (h >> 16)) >>> 0) / 4294967295;
  }

  // Build 32x32 macro ground tiles (cleanly sampled at 16x16 quadrants!)
  function buildTile32(baseCols, seed, detailKind) {
    var variants = [];
    for (var v = 0; v < 4; v++) {
      var c = makeCanvas(32, 32);
      var ctx = c.getContext('2d');
      for (var y = 0; y < 32; y++) {
        for (var x = 0; x < 32; x++) {
          var n = hash2D(x, y, seed + v * 31);
          var ci = n < 0.56 ? 0 : (n < 0.85 ? 1 : (n < 0.96 ? 2 : 3));
          ctx.fillStyle = baseCols[Math.min(ci, baseCols.length - 1)];
          ctx.fillRect(x, y, 1, 1);
        }
      }
      if (detailKind === 'flagstone') {
        // Beveled 16x16 staggered stone pavers
        ctx.fillStyle = baseCols[0];
        ctx.fillRect(0, 15, 32, 1);
        ctx.fillRect(0, 31, 32, 1);
        ctx.fillRect(15, 0, 1, 16);
        ctx.fillRect(31, 16, 1, 16);
        ctx.fillStyle = baseCols[2];
        ctx.fillRect(1, 1, 13, 1);
        ctx.fillRect(1, 17, 29, 1);
        ctx.fillStyle = baseCols[3] || baseCols[2];
        ctx.fillRect(2 + v * 2, 2, 4, 1);
        ctx.fillRect(18, 18, 5, 1);
      } else if (detailKind === 'bamboo') {
        ctx.fillStyle = '#2d6e4c';
        ctx.fillRect(3 + v * 3, 5, 4, 1);
        ctx.fillRect(16, 20 - v * 2, 5, 1);
        if (v > 0) {
          ctx.fillStyle = '#53ad72';
          ctx.fillRect(4 + v * 3, 4, 2, 1);
          ctx.fillRect(18, 19 - v * 2, 2, 1);
        }
      } else if (detailKind === 'ice') {
        ctx.fillStyle = '#477ba8';
        ctx.fillRect(2, 6 + v * 2, 7, 1);
        ctx.fillRect(17, 18, 6, 1);
        if (v > 0) {
          ctx.fillStyle = '#bfefff';
          ctx.fillRect(4, 5 + v * 2, 3, 1);
          ctx.fillRect(19, 17, 2, 1);
        }
      } else if (detailKind === 'fire') {
        ctx.fillStyle = '#3d1b1e';
        ctx.fillRect(5, 9, 8, 1);
        ctx.fillRect(16, 22, 9, 1);
        if (v >= 2) {
          ctx.fillStyle = '#d94e1f';
          ctx.fillRect(7, 9, 3, 1);
          ctx.fillRect(20, 22, 2, 1);
        }
      } else if (detailKind === 'demon') {
        ctx.fillStyle = '#14091a';
        ctx.fillRect(0, 15, 32, 1);
        ctx.fillRect(15, 0, 1, 32);
        ctx.fillStyle = '#381e47';
        ctx.fillRect(1, 1, 13, 1);
        ctx.fillRect(17, 17, 13, 1);
        if (v === 3) {
          ctx.fillStyle = '#99264d';
          ctx.fillRect(6, 6, 3, 1);
        }
      }
      variants.push(c);
    }
    return variants;
  }

  function buildPropCanvases() {
    var map = {};
    var k;

    function addProp(id, drawer) {
      var meta = PROP_META[id];
      var frames = [];
      for (var f = 0; f < meta.frames; f++) {
        var c = makeCanvas(meta.w, meta.h);
        drawer(c.getContext('2d'), f, meta);
        frames.push(c);
      }
      map[id] = frames;
    }

    // Main Pavilion (112x96): lower walls y=58..92, grand curved jade roof y=0..58
    addProp('pavilion_main', function (ctx) {
      // Stone foundation plinth
      ctx.fillStyle = '#1d273b'; ctx.fillRect(10, 82, 92, 12);
      ctx.fillStyle = '#394b6e'; ctx.fillRect(12, 82, 88, 4);
      ctx.fillStyle = '#536c96'; ctx.fillRect(42, 84, 28, 10);
      // Lower wooden pillars & warm wall interior
      ctx.fillStyle = '#241512'; ctx.fillRect(14, 52, 84, 32);
      ctx.fillStyle = '#4a2c21'; ctx.fillRect(16, 54, 80, 28);
      // Glowing warm shoji doors
      ctx.fillStyle = '#b37a36'; ctx.fillRect(44, 58, 24, 24);
      ctx.fillStyle = '#ffd573'; ctx.fillRect(46, 60, 9, 20); ctx.fillRect(57, 60, 9, 20);
      // Side lattice windows
      ctx.fillStyle = '#f2b85c'; ctx.fillRect(22, 62, 14, 12); ctx.fillRect(76, 62, 14, 12);
      // Red lacquered pillars
      ctx.fillStyle = '#732428';
      ctx.fillRect(14, 52, 5, 32); ctx.fillRect(38, 52, 4, 32);
      ctx.fillRect(70, 52, 4, 32); ctx.fillRect(93, 52, 5, 32);
      // Lower tier upturned jade roof (y=36..58)
      ctx.fillStyle = '#0e2433'; ctx.fillRect(2, 40, 108, 18);
      ctx.fillStyle = '#184459'; ctx.fillRect(4, 41, 104, 14);
      ctx.fillStyle = '#286c82'; ctx.fillRect(8, 42, 96, 10);
      ctx.fillStyle = '#47a3b8'; ctx.fillRect(10, 42, 92, 3);
      ctx.fillStyle = '#e0a938'; ctx.fillRect(2, 38, 5, 4); ctx.fillRect(105, 38, 5, 4);
      // Upper pavilion tier & ridge (y=6..38)
      ctx.fillStyle = '#2d1c17'; ctx.fillRect(26, 26, 60, 16);
      ctx.fillStyle = '#ffd26b'; ctx.fillRect(48, 29, 16, 8);
      ctx.fillStyle = '#0e2433'; ctx.fillRect(16, 14, 80, 14);
      ctx.fillStyle = '#1d546b'; ctx.fillRect(18, 15, 76, 11);
      ctx.fillStyle = '#34869e'; ctx.fillRect(22, 15, 68, 5);
      ctx.fillStyle = '#ffd95e'; ctx.fillRect(14, 12, 5, 4); ctx.fillRect(93, 12, 5, 4);
      ctx.fillRect(54, 4, 4, 10); // finial spire
      ctx.fillStyle = '#5ef2ff'; ctx.fillRect(55, 2, 2, 3);
    });

    addProp('pavilion_side', function (ctx) {
      ctx.fillStyle = '#1d273b'; ctx.fillRect(8, 66, 64, 10);
      ctx.fillStyle = '#3b4e70'; ctx.fillRect(10, 66, 60, 3);
      ctx.fillStyle = '#362119'; ctx.fillRect(10, 42, 60, 25);
      ctx.fillStyle = '#f2b85c'; ctx.fillRect(20, 49, 14, 12); ctx.fillRect(46, 49, 14, 12);
      ctx.fillStyle = '#732428'; ctx.fillRect(10, 42, 4, 25); ctx.fillRect(66, 42, 4, 25);
      ctx.fillStyle = '#0e2433'; ctx.fillRect(2, 24, 76, 22);
      ctx.fillStyle = '#1d546b'; ctx.fillRect(4, 25, 72, 18);
      ctx.fillStyle = '#3a90a8'; ctx.fillRect(8, 25, 64, 7);
      ctx.fillStyle = '#ffd95e'; ctx.fillRect(2, 22, 4, 4); ctx.fillRect(74, 22, 4, 4);
      ctx.fillRect(38, 16, 4, 8);
    });

    addProp('archway_gate', function (ctx) {
      // Twin stone bases + tall pillars + ornate roof lintel (walkable through center!)
      ctx.fillStyle = '#25324a'; ctx.fillRect(6, 52, 18, 16); ctx.fillRect(72, 52, 18, 16);
      ctx.fillStyle = '#692226'; ctx.fillRect(10, 22, 10, 36); ctx.fillRect(76, 22, 10, 36);
      ctx.fillStyle = '#9e3b38'; ctx.fillRect(12, 22, 4, 34); ctx.fillRect(78, 22, 4, 34);
      ctx.fillStyle = '#153a4d'; ctx.fillRect(2, 8, 92, 16);
      ctx.fillStyle = '#2a6f87'; ctx.fillRect(4, 9, 88, 11);
      ctx.fillStyle = '#47a3b8'; ctx.fillRect(8, 9, 80, 4);
      ctx.fillStyle = '#ffd95e'; ctx.fillRect(0, 6, 5, 4); ctx.fillRect(91, 6, 5, 4);
      ctx.fillStyle = '#1e2c45'; ctx.fillRect(34, 18, 28, 10);
      ctx.fillStyle = '#ffe173'; ctx.fillRect(38, 21, 20, 4);
    });

    addProp('stone_lantern', function (ctx, f) {
      ctx.fillStyle = '#1a2336'; ctx.fillRect(4, 21, 10, 7);
      ctx.fillStyle = '#425375'; ctx.fillRect(5, 22, 8, 5);
      ctx.fillStyle = '#32405c'; ctx.fillRect(7, 13, 4, 9);
      ctx.fillStyle = '#1d273b'; ctx.fillRect(3, 5, 12, 8);
      ctx.fillStyle = f === 0 ? '#ffe173' : '#fff7bd';
      ctx.fillRect(6, 7, 6, 5);
      ctx.fillStyle = '#4c618a'; ctx.fillRect(2, 3, 14, 3);
      ctx.fillRect(7, 1, 4, 2);
    });

    addProp('tulinhtran', function (ctx, f) {
      ctx.strokeStyle = f % 2 === 0 ? '#2ea2cc' : '#5ef2ff';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(32, 20, 28, 15, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#b8fcff';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(32, 20, 18, 9, 0, 0, Math.PI * 2); ctx.stroke();
      // Rising spirit runes
      for (var i = 0; i < 4; i++) {
        var rx = 18 + i * 9;
        var ry = 24 - ((f * 4 + i * 3) % 14);
        ctx.fillStyle = '#e0ffff';
        ctx.fillRect(rx, ry, 2, 3);
      }
    });

    function drawWaypointSprite(ctx, f, open) {
      ctx.fillStyle = '#192238'; ctx.fillRect(8, 36, 28, 12);
      ctx.fillStyle = '#334569'; ctx.fillRect(10, 36, 24, 6);
      ctx.fillStyle = '#202d47'; ctx.fillRect(15, 10, 14, 28);
      ctx.fillStyle = '#435882'; ctx.fillRect(17, 12, 10, 24);
      if (open) {
        ctx.fillStyle = f % 2 === 0 ? '#5ceeff' : '#b8fcff';
        ctx.fillRect(20, 15, 4, 16);
        ctx.fillStyle = '#ffe580'; ctx.fillRect(20, 4 + (f % 2), 4, 4);
      } else {
        ctx.fillStyle = '#53627a'; ctx.fillRect(20, 16, 4, 12);
      }
    }
    addProp('waypoint_locked', function (ctx, f) { drawWaypointSprite(ctx, f, false); });
    addProp('waypoint_open', function (ctx, f) { drawWaypointSprite(ctx, f, true); });

    addProp('bamboo_cluster_lg', function (ctx) {
      var stalks = [{ x: 10, h: 52 }, { x: 17, h: 58 }, { x: 24, h: 48 }];
      for (var i = 0; i < stalks.length; i++) {
        var s = stalks[i];
        ctx.fillStyle = '#153827'; ctx.fillRect(s.x, 60 - s.h, 4, s.h);
        ctx.fillStyle = '#2b734c'; ctx.fillRect(s.x + 1, 60 - s.h, 2, s.h);
        ctx.fillStyle = '#52b879'; ctx.fillRect(s.x + 1, 60 - s.h + 2, 1, s.h - 4);
        for (var j = 60 - s.h + 10; j < 56; j += 10) {
          ctx.fillStyle = '#11291d'; ctx.fillRect(s.x, j, 4, 1);
        }
      }
      // Lush canopy leaves
      ctx.fillStyle = '#194a31'; ctx.fillRect(4, 6, 28, 16);
      ctx.fillStyle = '#2f8054'; ctx.fillRect(6, 4, 24, 12);
      ctx.fillStyle = '#5be69c'; ctx.fillRect(8, 4, 14, 5);
    });

    addProp('bamboo_cluster_sm', function (ctx) {
      ctx.fillStyle = '#18422d'; ctx.fillRect(8, 12, 3, 31); ctx.fillRect(14, 15, 3, 28);
      ctx.fillStyle = '#328256'; ctx.fillRect(9, 12, 1, 31); ctx.fillRect(15, 15, 1, 28);
      ctx.fillStyle = '#225e3f'; ctx.fillRect(4, 6, 16, 12);
      ctx.fillStyle = '#4ecc85'; ctx.fillRect(6, 4, 10, 6);
    });

    addProp('snow_pine', function (ctx) {
      ctx.fillStyle = '#362319'; ctx.fillRect(17, 42, 6, 14);
      ctx.fillStyle = '#1b364d';
      ctx.fillRect(6, 30, 28, 13); ctx.fillRect(9, 19, 22, 12); ctx.fillRect(13, 8, 14, 12);
      ctx.fillStyle = '#2e5d80';
      ctx.fillRect(8, 30, 20, 8); ctx.fillRect(11, 19, 15, 8); ctx.fillRect(15, 8, 9, 8);
      // Fresh snow caps
      ctx.fillStyle = '#e3f7ff';
      ctx.fillRect(7, 29, 22, 4); ctx.fillRect(10, 18, 17, 4); ctx.fillRect(14, 7, 10, 4);
    });

    addProp('frost_crystal', function (ctx, f) {
      ctx.fillStyle = '#1b476e'; ctx.fillRect(6, 14, 12, 17);
      ctx.fillStyle = '#3da5db'; ctx.fillRect(7, 10, 9, 20);
      ctx.fillStyle = f === 0 ? '#96f2ff' : '#ffffff';
      ctx.fillRect(9, 4, 5, 18);
    });

    addProp('magma_vent', function (ctx, f) {
      ctx.fillStyle = '#261414'; ctx.fillRect(4, 12, 20, 13);
      ctx.fillStyle = '#4f221d'; ctx.fillRect(6, 9, 16, 12);
      ctx.fillStyle = f === 0 ? '#ff6f24' : '#ffcf4d';
      ctx.fillRect(9, 8, 10, 6);
    });

    addProp('volcanic_rock', function (ctx) {
      ctx.fillStyle = '#1f1417'; ctx.fillRect(4, 11, 24, 18);
      ctx.fillStyle = '#40272c'; ctx.fillRect(6, 7, 18, 16);
      ctx.fillStyle = '#6b3e42'; ctx.fillRect(8, 7, 10, 6);
    });

    addProp('demon_pillar', function (ctx, f) {
      ctx.fillStyle = '#170c1c'; ctx.fillRect(5, 12, 14, 36);
      ctx.fillStyle = '#361b3d'; ctx.fillRect(7, 12, 10, 34);
      ctx.fillStyle = f === 0 ? '#ff4778' : '#ff99b8';
      ctx.fillRect(9, 6, 6, 6);
      ctx.fillRect(11, 20, 2, 12);
    });

    addProp('demon_altar', function (ctx, f) {
      ctx.fillStyle = '#1a0c1e'; ctx.fillRect(6, 20, 44, 24);
      ctx.fillStyle = '#3d1c3f'; ctx.fillRect(8, 16, 40, 20);
      ctx.fillStyle = '#5c2c5c'; ctx.fillRect(12, 16, 32, 6);
      ctx.fillStyle = f === 0 ? '#ff3b5c' : '#ffe066';
      ctx.fillRect(24, 10, 8, 8);
    });

    addProp('chest_closed', function (ctx) {
      ctx.fillStyle = '#29150b'; ctx.fillRect(3, 6, 18, 14);
      ctx.fillStyle = '#733e1f'; ctx.fillRect(4, 7, 16, 12);
      ctx.fillStyle = '#a86432'; ctx.fillRect(5, 7, 14, 5);
      ctx.fillStyle = '#ffd954'; ctx.fillRect(4, 11, 16, 2); ctx.fillRect(10, 10, 4, 4);
      ctx.fillStyle = '#6ef4ff'; ctx.fillRect(11, 11, 2, 2);
    });

    addProp('chest_open', function (ctx) {
      ctx.fillStyle = '#29150b'; ctx.fillRect(3, 6, 18, 14);
      ctx.fillStyle = '#733e1f'; ctx.fillRect(4, 11, 16, 8);
      ctx.fillStyle = '#5cf0ff'; ctx.fillRect(5, 7, 14, 5);
      ctx.fillStyle = '#ffffff'; ctx.fillRect(7, 8, 10, 2);
      ctx.fillStyle = '#ffd954'; ctx.fillRect(4, 11, 16, 2);
    });

    return map;
  }

  // --- 5x7 PIXEL FONT FOR FLOATING DAMAGE NUMBERS ---
  var GLYPHS = {
    '0': ['0110', '1001', '1001', '1001', '1001', '1001', '0110'],
    '1': ['0010', '0110', '0010', '0010', '0010', '0010', '0111'],
    '2': ['0110', '1001', '0001', '0010', '0100', '1000', '1111'],
    '3': ['1110', '0001', '0001', '0110', '0001', '0001', '1110'],
    '4': ['1001', '1001', '1001', '1111', '0001', '0001', '0001'],
    '5': ['1111', '1000', '1110', '0001', '0001', '1001', '0110'],
    '6': ['0111', '1000', '1110', '1001', '1001', '1001', '0110'],
    '7': ['1111', '0001', '0010', '0010', '0100', '0100', '0100'],
    '8': ['0110', '1001', '1001', '0110', '1001', '1001', '0110'],
    '9': ['0110', '1001', '1001', '0111', '0001', '0001', '1110'],
    '+': ['0000', '0000', '0100', '1110', '0100', '0000', '0000'],
    '-': ['0000', '0000', '0000', '1110', '0000', '0000', '0000'],
    '!': ['0100', '0100', '0100', '0100', '0100', '0000', '0100'],
    '%': ['1001', '0001', '0010', '0010', '0100', '1000', '1001']
  };

  // --- SPRITE BANK ---
  var _tintCanvas = makeCanvas(64, 64);
  var _state = {
    initialized: false,
    bootMs: 0,
    playerAtlases: {},     // key -> { canvas, lastUsed } (LRU max 2 realms + trans)
    enemyAtlases: {},
    miniBossAtlases: {},
    bossAtlas: null,
    tiles: {},
    animTiles: {},
    props: {},
    projectiles: {},
    icons: {},
    shadows: {},
    slashCanvases: {},
    tintScratch: _tintCanvas,
    tintScratchCtx: _tintCanvas.getContext('2d'),
    warmQueue: [],
    warmDone: false,
    useCounter: 0
  };

  var PLAYER_ANIMS = ['idle', 'run', 'fly', 'attack1', 'attack2', 'attack3', 'dash', 'hurt', 'death'];
  var PLAYER_ANIM_OFFSETS = { idle: 0, run: 4, fly: 10, attack1: 14, attack2: 17, attack3: 20, dash: 24, hurt: 26, death: 28 };
  var PLAYER_TOTAL_COLS = 31;
  var ENEMY_ANIMS = ['idle', 'walk', 'windup', 'attack', 'hurt', 'death'];
  var MB_ANIMS = ['idle', 'walk', 'telegraph1', 'attack1', 'telegraph2', 'attack2', 'hurt', 'death'];
  var BOSS_ANIMS = ['idle', 'walk', 'teleSweep', 'sweep', 'teleDash', 'dash', 'teleRain', 'castRain', 'hurt', 'death'];
  var DIRS = ['down', 'up', 'left', 'right'];

  function bakePlayerAtlas(realmIdx, isTrans, branch) {
    var bKey = branch || 'none';
    var key = isTrans ? 'trans' : ('r' + realmIdx + '_' + bKey);
    if (_state.playerAtlases[key]) {
      _state.playerAtlases[key].lastUsed = ++_state.useCounter;
      return _state.playerAtlases[key].canvas;
    }

    // LRU cap: keep up to 2 normal realms + trans
    if (!isTrans) {
      var normalKeys = Object.keys(_state.playerAtlases).filter(function (k) { return k !== 'trans'; });
      if (normalKeys.length >= 2) {
        normalKeys.sort(function (a, b) { return _state.playerAtlases[a].lastUsed - _state.playerAtlases[b].lastUsed; });
        delete _state.playerAtlases[normalKeys[0]];
      }
    }

    // Packed layout: 31 animation frames horizontally x 4 directions vertically = 1488x224 (~1.27 MB)
    var canvas = makeCanvas(PLAYER_TOTAL_COLS * 48, DIRS.length * 56);
    var ctx = canvas.getContext('2d');

    var baseRamps = isTrans ? RAMPS_PLAYER_TRANS : {};
    var acc = REALM_ACCENTS[Math.max(0, Math.min(4, realmIdx))];
    if (!isTrans) {
      for (var rk in RAMPS_PLAYER_BASE) {
        if (Object.prototype.hasOwnProperty.call(RAMPS_PLAYER_BASE, rk)) baseRamps[rk] = RAMPS_PLAYER_BASE[rk];
      }
      baseRamps[9] = acc.ramp9;
      baseRamps[10] = acc.ramp10;
      if (acc.ramp5) baseRamps[5] = acc.ramp5;
      if (acc.ramp12) baseRamps[12] = acc.ramp12;
      if (realmIdx >= 4) baseRamps[1] = ['#28324d', '#495a80', '#8fa3c7', '#fff8de'];
    }
    var rimRgb = isTrans ? [255, 224, 102] : acc.rim;
    var emissiveMats = (isTrans || realmIdx >= 3)
      ? { 3: true, 8: true, 9: true, 10: true }
      : { 3: true, 8: true, 9: true };

    var buf = new PixelBuf(48, 56);
    for (var d = 0; d < DIRS.length; d++) {
      var dir = DIRS[d];
      var oy = d * 56;
      for (var r = 0; r < PLAYER_ANIMS.length; r++) {
        var anim = PLAYER_ANIMS[r];
        var fCount = Sprites.ANIM_FRAMES.player[anim];
        var colStart = PLAYER_ANIM_OFFSETS[anim];
        for (var f = 0; f < fCount; f++) {
          buf.clear();
          drawPlayerFrame(buf, dir, anim, f, realmIdx, isTrans, bKey);
          buf.bakeTo(ctx, (colStart + f) * 48, oy, baseRamps, { rimRgb: rimRgb, emissiveMats: emissiveMats });
        }
      }
    }

    _state.playerAtlases[key] = { canvas: canvas, lastUsed: ++_state.useCounter };
    return canvas;
  }

  function bakeEnemyAtlas(archId) {
    if (_state.enemyAtlases[archId]) return _state.enemyAtlases[archId];
    var maxF = 4;
    var canvas = makeCanvas(DIRS.length * maxF * 32, ENEMY_ANIMS.length * 36);
    var ctx = canvas.getContext('2d');
    var pal = ENEMY_PALETTES[archId] || ENEMY_PALETTES.bamboo_melee;

    for (var r = 0; r < ENEMY_ANIMS.length; r++) {
      var anim = ENEMY_ANIMS[r];
      var fCount = Sprites.ANIM_FRAMES.enemy[anim];
      for (var d = 0; d < DIRS.length; d++) {
        for (var f = 0; f < fCount; f++) {
          var buf = new PixelBuf(32, 36);
          drawEnemyFrame(buf, archId, DIRS[d], anim, f);
          buf.bakeTo(ctx, (d * maxF + f) * 32, r * 36, pal, { emissiveMats: { 3: true, 6: true } });
        }
      }
    }
    _state.enemyAtlases[archId] = canvas;
    return canvas;
  }

  function bakeMiniBossAtlas(mbId) {
    if (_state.miniBossAtlases[mbId]) {
      _state.miniBossAtlases[mbId].lastUsed = ++_state.useCounter;
      return _state.miniBossAtlases[mbId].canvas;
    }
    var keys = Object.keys(_state.miniBossAtlases);
    if (keys.length >= 2) {
      keys.sort(function (a, b) { return _state.miniBossAtlases[a].lastUsed - _state.miniBossAtlases[b].lastUsed; });
      delete _state.miniBossAtlases[keys[0]];
    }
    var maxF = 4;
    var canvas = makeCanvas(DIRS.length * maxF * 44, MB_ANIMS.length * 52);
    var ctx = canvas.getContext('2d');
    var pal = MINIBOSS_PALETTES[mbId] || MINIBOSS_PALETTES.mb_bamboo;
    for (var r = 0; r < MB_ANIMS.length; r++) {
      var anim = MB_ANIMS[r];
      var fCount = Sprites.ANIM_FRAMES.miniboss[anim];
      for (var d = 0; d < DIRS.length; d++) {
        for (var f = 0; f < fCount; f++) {
          var buf = new PixelBuf(44, 52);
          drawMiniBossFrame(buf, mbId, DIRS[d], anim, f);
          buf.bakeTo(ctx, (d * maxF + f) * 44, r * 52, pal, { emissiveMats: { 3: true, 6: true } });
        }
      }
    }
    _state.miniBossAtlases[mbId] = { canvas: canvas, lastUsed: ++_state.useCounter };
    return canvas;
  }

  function bakeFinalBossAtlas() {
    if (_state.bossAtlas) return _state.bossAtlas;
    var maxF = 4;
    var canvas = makeCanvas(DIRS.length * maxF * 56, BOSS_ANIMS.length * 64);
    var ctx = canvas.getContext('2d');
    for (var r = 0; r < BOSS_ANIMS.length; r++) {
      var anim = BOSS_ANIMS[r];
      var fCount = Sprites.ANIM_FRAMES.boss[anim];
      for (var d = 0; d < DIRS.length; d++) {
        for (var f = 0; f < fCount; f++) {
          var buf = new PixelBuf(56, 64);
          drawFinalBossFrame(buf, DIRS[d], anim, f);
          buf.bakeTo(ctx, (d * maxF + f) * 56, r * 64, BOSS_PALETTE, { rimRgb: [255, 71, 120], emissiveMats: { 3: true, 6: true } });
        }
      }
    }
    _state.bossAtlas = canvas;
    return canvas;
  }

  function buildProjectilesAndIcons() {
    function makeProj(w, h, fn) {
      var c = makeCanvas(w, h);
      fn(c.getContext('2d'));
      return c;
    }
    _state.projectiles = {
      playerWave: makeProj(20, 20, function (ctx) {
        ctx.fillStyle = '#156280'; ctx.fillRect(6, 2, 10, 16);
        ctx.fillStyle = '#5ceeff'; ctx.fillRect(8, 3, 8, 14);
        ctx.fillStyle = '#ffffff'; ctx.fillRect(12, 4, 4, 12);
      }),
      playerWaveTrans: makeProj(24, 24, function (ctx) {
        ctx.fillStyle = '#8a1428'; ctx.fillRect(6, 2, 12, 20);
        ctx.fillStyle = '#ff4d6a'; ctx.fillRect(8, 3, 10, 18);
        ctx.fillStyle = '#ffe066'; ctx.fillRect(11, 4, 7, 16);
        ctx.fillStyle = '#ffffff'; ctx.fillRect(15, 5, 3, 14);
      }),
      jadeDart: makeProj(14, 10, function (ctx) {
        ctx.fillStyle = '#194d38'; ctx.fillRect(1, 3, 12, 4);
        ctx.fillStyle = '#5be69c'; ctx.fillRect(2, 4, 9, 2);
        ctx.fillStyle = '#ffffff'; ctx.fillRect(9, 4, 3, 2);
      }),
      iceShard: makeProj(14, 12, function (ctx) {
        ctx.fillStyle = '#1d4f73'; ctx.fillRect(1, 4, 12, 4);
        ctx.fillStyle = '#7ee6ff'; ctx.fillRect(2, 5, 10, 2);
        ctx.fillStyle = '#ffffff'; ctx.fillRect(8, 5, 4, 2);
      }),
      fireOrb: makeProj(14, 14, function (ctx) {
        ctx.fillStyle = '#701f0b'; ctx.fillRect(2, 2, 10, 10);
        ctx.fillStyle = '#ff7d3b'; ctx.fillRect(3, 3, 8, 8);
        ctx.fillStyle = '#ffe473'; ctx.fillRect(5, 5, 4, 4);
      }),
      evilOrb: makeProj(14, 14, function (ctx) {
        ctx.fillStyle = '#380d4d'; ctx.fillRect(2, 2, 10, 10);
        ctx.fillStyle = '#d94dff'; ctx.fillRect(3, 3, 8, 8);
        ctx.fillStyle = '#ffffff'; ctx.fillRect(5, 5, 4, 4);
      }),
      bossWave: makeProj(24, 24, function (ctx) {
        ctx.fillStyle = '#4f0818'; ctx.fillRect(2, 2, 18, 20);
        ctx.fillStyle = '#ff3052'; ctx.fillRect(5, 4, 14, 16);
        ctx.fillStyle = '#ffe0e6'; ctx.fillRect(12, 5, 5, 14);
      }),
      skySword: makeProj(14, 32, function (ctx) {
        ctx.fillStyle = '#380612'; ctx.fillRect(4, 1, 6, 28);
        ctx.fillStyle = '#ffd954'; ctx.fillRect(1, 7, 12, 3);
        ctx.fillStyle = '#ff385c'; ctx.fillRect(5, 9, 4, 18);
        ctx.fillStyle = '#ffffff'; ctx.fillRect(6, 10, 2, 17);
      })
    };

    _state.icons = {
      tuviOrb: makeProj(10, 10, function (ctx) {
        ctx.fillStyle = '#124659'; ctx.fillRect(2, 2, 6, 6);
        ctx.fillStyle = '#5ceeff'; ctx.fillRect(3, 3, 4, 4);
        ctx.fillStyle = '#ffffff'; ctx.fillRect(4, 4, 2, 2);
      }),
      exhaust: makeProj(12, 12, function (ctx) {
        ctx.fillStyle = '#330812'; ctx.fillRect(1, 1, 10, 10);
        ctx.fillStyle = '#ff3d5a'; ctx.fillRect(2, 2, 8, 8);
        ctx.fillStyle = '#ffffff'; ctx.fillRect(5, 3, 2, 4); ctx.fillRect(5, 8, 2, 2);
      }),
      alert: makeProj(10, 14, function (ctx) {
        ctx.fillStyle = '#2b060c'; ctx.fillRect(2, 0, 6, 14);
        ctx.fillStyle = '#ff4769'; ctx.fillRect(3, 1, 4, 8);
        ctx.fillStyle = '#ffffff'; ctx.fillRect(4, 2, 2, 6);
        ctx.fillStyle = '#ffe066'; ctx.fillRect(3, 10, 4, 3);
      })
    };

    function makeShadow(rx) {
      var ry = Math.max(2, Math.round(rx * 0.42));
      var w = (rx + 2) * 2;
      var h = (ry + 2) * 2;
      var c = makeCanvas(w, h);
      var sctx = c.getContext('2d');
      sctx.fillStyle = 'rgba(6, 10, 20, 0.44)';
      sctx.beginPath();
      sctx.ellipse(w * 0.5, h * 0.5, rx, ry, 0, 0, Math.PI * 2);
      sctx.fill();
      return { canvas: c, w: w, h: h, hw: w * 0.5, hh: h * 0.5 };
    }
    _state.shadows = {
      normal: makeShadow(8),
      miniboss: makeShadow(12),
      boss: makeShadow(16),
      prop_lg: makeShadow(24)
    };
  }

  function calcAtlasBytes() {
    var bytes = 0;
    var k;
    for (k in _state.playerAtlases) {
      var c = _state.playerAtlases[k].canvas;
      bytes += c.width * c.height * 4;
    }
    for (k in _state.enemyAtlases) {
      var ec = _state.enemyAtlases[k];
      bytes += ec.width * ec.height * 4;
    }
    for (k in _state.miniBossAtlases) {
      var mc = _state.miniBossAtlases[k].canvas;
      bytes += mc.width * mc.height * 4;
    }
    if (_state.bossAtlas) bytes += _state.bossAtlas.width * _state.bossAtlas.height * 4;
    return bytes;
  }

  var PLAYER_ART = {
    male: {
      sheet: 'data:image/png;base64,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',
      w: 316,
      h: 64,
      frames: {
        down: { x: 0, y: 0, w: 44, h: 52, anchorX: 22, anchorY: 50 },
        right: { x: 44, y: 0, w: 44, h: 52, anchorX: 22, anchorY: 50 },
        up: { x: 88, y: 0, w: 44, h: 52, anchorX: 22, anchorY: 50 },
        left: { x: 132, y: 0, w: 44, h: 52, anchorX: 22, anchorY: 50 },
        fly: { x: 176, y: 0, w: 76, h: 56, anchorX: 38, anchorY: 52 },
        portrait: { x: 252, y: 0, w: 64, h: 64 }
      }
    }
  };

  function loadPlayerArt() {
    if (!PLAYER_ART || !PLAYER_ART.male || !PLAYER_ART.male.sheet) return;
    var spec = PLAYER_ART.male;
    _state.hdArt = { ready: false, frames: spec.frames, base: null, trans: null, scratch: makeCanvas(80, 64) };
    var img = new Image();
    img.onload = function () {
      var baseC = makeCanvas(spec.w, spec.h);
      var bctx = baseC.getContext('2d');
      bctx.imageSmoothingEnabled = false;
      bctx.drawImage(img, 0, 0);

      // Bake Kiếm Thánh Giáng Thế golden-crimson luminous variant once
      var transC = makeCanvas(spec.w, spec.h);
      var tctx = transC.getContext('2d');
      tctx.imageSmoothingEnabled = false;
      tctx.drawImage(img, 0, 0);
      var id = tctx.getImageData(0, 0, spec.w, spec.h);
      var d = id.data;
      for (var i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        var r = d[i], g = d[i + 1], b = d[i + 2];
        var maxC = Math.max(r, g, b);
        var minC = Math.min(r, g, b);
        var lum = (r * 0.299 + g * 0.587 + b * 0.114);
        // Shift teal/blue/indigo robes & hair highlights into radiant crimson-gold while keeping skin warm!
        if (b > r + 10 || g > r + 12) {
          d[i] = Math.min(255, Math.round(lum * 1.45 + 55));
          d[i + 1] = Math.min(255, Math.round(lum * 0.52 + (g > 150 ? 95 : 18)));
          d[i + 2] = Math.min(255, Math.round(lum * 0.34 + 12));
        } else if (maxC - minC < 26 && lum > 155) {
          // Ivory white sleeves -> warm celestial gold-ivory
          d[i] = Math.min(255, r + 14);
          d[i + 1] = Math.min(255, g + 8);
          d[i + 2] = Math.max(0, b - 24);
        }
      }
      tctx.putImageData(id, 0, 0);

      _state.hdArt.base = baseC;
      _state.hdArt.trans = transC;
      _state.hdArt.ready = true;
      _state.portraits = {};
    };
    img.src = spec.sheet;
  }

  var Sprites = {
    TILE_ART_SIZE: 32,
    TILE_GRID_SIZE: 16,
    PLAYER_W: 48,
    PLAYER_H: 56,
    PLAYER_ANCHOR_X: 24,
    PLAYER_FOOT_Y: 51,
    DIRS: DIRS,
    ANIM_FRAMES: {
      player:   { idle: 4, run: 6, fly: 4, attack1: 3, attack2: 3, attack3: 4, dash: 2, hurt: 2, death: 3 },
      enemy:    { idle: 2, walk: 4, windup: 2, attack: 2, hurt: 1, death: 1 },
      miniboss: { idle: 4, walk: 4, telegraph1: 2, attack1: 2, telegraph2: 2, attack2: 2, hurt: 1, death: 1 },
      boss:     { idle: 4, walk: 4, teleSweep: 3, sweep: 3, teleDash: 3, dash: 2, teleRain: 3, castRain: 2, hurt: 1, death: 1 }
    },
    PROP_META: PROP_META,

    isHdArtReady: function () {
      return !!(_state.hdArt && _state.hdArt.ready);
    },

    init: function (initialRealmIdx, initialBranch) {
      var t0 = performance.now();
      loadPlayerArt();
      _state.tiles = {
        town_stone:   buildTile32(['#1d2638', '#253147', '#2f3d59', '#3d4f73'], 1, 'flagstone'),
        town_grass:   buildTile32(['#173029', '#1f4236', '#295747', '#38755e'], 2, 'bamboo'),
        bamboo_ground:buildTile32(['#132922', '#1b3b2f', '#244f3e', '#326b54'], 3, 'bamboo'),
        ice_ground:   buildTile32(['#1a334d', '#244566', '#335d85', '#4c7fad'], 4, 'ice'),
        fire_ground:  buildTile32(['#241315', '#331a1c', '#452325', '#5c2f30'], 5, 'fire'),
        demon_ground: buildTile32(['#1a0f21', '#261530', '#331d40', '#452854'], 6, 'demon'),
        wood_bridge:  buildTile32(['#472a18', '#5e3921', '#75482b', '#8f5936'], 7, 'flagstone'),
        wall_stone:   buildTile32(['#0f1522', '#172033', '#202b42', '#2b3957'], 8, 'flagstone'),
        water:        buildTile32(['#0e3047', '#134261', '#1a577d', '#25709e'], 9, ''),
        lava:         buildTile32(['#781f0d', '#ad3611', '#e05b19', '#ff942e'], 10, ''),
        ice_water:    buildTile32(['#1f4d6e', '#2d6d96', '#4290bd', '#72c2eb'], 11, 'ice')
      };

      _state.props = buildPropCanvases();
      buildProjectilesAndIcons();
      bakePlayerAtlas(initialRealmIdx || 0, false, initialBranch || 'none');
      bakePlayerAtlas(0, true, 'none');
      _state.warmQueue = [
        { type: 'enemy', id: 'bamboo_melee' },
        { type: 'enemy', id: 'bamboo_ranged' },
        { type: 'enemy', id: 'ice_melee' },
        { type: 'enemy', id: 'ice_ranged' },
        { type: 'enemy', id: 'fire_melee' },
        { type: 'enemy', id: 'fire_ranged' },
        { type: 'enemy', id: 'demon_melee' },
        { type: 'enemy', id: 'demon_ranged' }
      ];
      _state.warmDone = false;
      _state.initialized = true;
      _state.bootMs = Math.round((performance.now() - t0) * 10) / 10;
    },

    warmStep: function () {
      if (_state.warmDone) return false;
      while (_state.warmQueue.length > 0) {
        var item = _state.warmQueue.shift();
        if (item.type === 'enemy' && _state.enemyAtlases[item.id]) continue;
        if (item.type === 'miniboss' && _state.miniBossAtlases[item.id]) continue;
        if (item.type === 'boss' && _state.bossAtlas) continue;

        var estBytes = item.type === 'enemy' ? 442368 : (item.type === 'miniboss' ? (Object.keys(_state.miniBossAtlases).length >= 2 ? 0 : 1171456) : 2293760);
        if ((calcAtlasBytes() + estBytes) > 9.4 * 1024 * 1024) {
          _state.warmQueue.length = 0;
          _state.warmDone = true;
          return false;
        }
        if (item.type === 'enemy') bakeEnemyAtlas(item.id);
        else if (item.type === 'miniboss') bakeMiniBossAtlas(item.id);
        else bakeFinalBossAtlas();
        if (_state.warmQueue.length === 0) _state.warmDone = true;
        return !_state.warmDone;
      }
      _state.warmDone = true;
      return false;
    },

    ensurePlayerRealm: function (realmIdx, branch) { bakePlayerAtlas(realmIdx || 0, false, branch || 'none'); },
    ensureEnemy: function (archId) { return bakeEnemyAtlas(archId); },
    ensureMiniBoss: function (mbId) { return bakeMiniBossAtlas(mbId); },
    ensureBoss: function () { return bakeFinalBossAtlas(); },

    getStats: function () {
      var bytes = calcAtlasBytes();
      return {
        bootMs: _state.bootMs,
        atlasCount: Object.keys(_state.playerAtlases).length + Object.keys(_state.enemyAtlases).length + Object.keys(_state.miniBossAtlases).length + (_state.bossAtlas ? 1 : 0),
        estimatedVramMB: Math.round((bytes / (1024 * 1024)) * 100) / 100,
        cachedRealms: Object.keys(_state.playerAtlases),
        cachedEnemies: Object.keys(_state.enemyAtlases),
        cachedBosses: Object.keys(_state.miniBossAtlases).concat(_state.bossAtlas ? ['boss_final'] : [])
      };
    },

    getFrameRef: function (category, kind, dir, anim, frame, opts) {
      var dIdx = DIRS.indexOf(dir);
      if (dIdx < 0) dIdx = 0;
      if (category === 'player') {
        var trans = opts && opts.transformed;
        var realm = opts && opts.realm ? opts.realm : 0;
        var branch = opts && opts.branch ? opts.branch : 'none';
        var pCanvas = bakePlayerAtlas(realm, !!trans, branch);
        var animKey = PLAYER_ANIM_OFFSETS[anim] !== undefined ? anim : 'idle';
        var fCount = Sprites.ANIM_FRAMES.player[animKey];
        var f = ((frame || 0) % fCount + fCount) % fCount;
        var col = PLAYER_ANIM_OFFSETS[animKey] + f;
        return { sheet: pCanvas, sx: col * 48, sy: dIdx * 56, sw: 48, sh: 56, anchorX: 24, footY: 51 };
      } else if (category === 'enemy') {
        var eCanvas = bakeEnemyAtlas(kind);
        var er = ENEMY_ANIMS.indexOf(anim);
        if (er < 0) er = 0;
        var ef = (frame || 0) % Sprites.ANIM_FRAMES.enemy[ENEMY_ANIMS[er]];
        return { sheet: eCanvas, sx: (dIdx * 4 + ef) * 32, sy: er * 36, sw: 32, sh: 36, anchorX: 16, footY: 33 };
      } else if (category === 'miniboss') {
        var mCanvas = bakeMiniBossAtlas(kind);
        var mr = MB_ANIMS.indexOf(anim);
        if (mr < 0) mr = 0;
        var mf = (frame || 0) % Sprites.ANIM_FRAMES.miniboss[MB_ANIMS[mr]];
        return { sheet: mCanvas, sx: (dIdx * 4 + mf) * 44, sy: mr * 52, sw: 44, sh: 52, anchorX: 22, footY: 48 };
      } else {
        var bCanvas = bakeFinalBossAtlas();
        var br = BOSS_ANIMS.indexOf(anim);
        if (br < 0) br = 0;
        var bf = (frame || 0) % Sprites.ANIM_FRAMES.boss[BOSS_ANIMS[br]];
        return { sheet: bCanvas, sx: (dIdx * 4 + bf) * 56, sy: br * 64, sw: 56, sh: 64, anchorX: 28, footY: 59 };
      }
    },

    drawFrameFast: function (ctx, ref, x, y, alpha) {
      if (!ref || !ref.sheet) return;
      var dx = Math.round(x - ref.anchorX);
      var dy = Math.round(y - ref.footY);
      if (alpha !== undefined && alpha < 1) {
        var prevAlpha = ctx.globalAlpha;
        ctx.globalAlpha = prevAlpha * Math.max(0, alpha);
        ctx.drawImage(ref.sheet, ref.sx, ref.sy, ref.sw, ref.sh, dx, dy, ref.sw, ref.sh);
        ctx.globalAlpha = prevAlpha;
      } else {
        ctx.drawImage(ref.sheet, ref.sx, ref.sy, ref.sw, ref.sh, dx, dy, ref.sw, ref.sh);
      }
    },

    drawFrameTinted: function (ctx, ref, x, y, tintColor, alpha) {
      if (!ref || !ref.sheet) return;
      var dx = Math.round(x - ref.anchorX);
      var dy = Math.round(y - ref.footY);
      var hasAlpha = (alpha !== undefined && alpha < 1);
      var prevAlpha = hasAlpha ? ctx.globalAlpha : 1;
      if (hasAlpha) ctx.globalAlpha = prevAlpha * Math.max(0, alpha);
      if (tintColor) {
        var sctx = _state.tintScratchCtx;
        sctx.globalCompositeOperation = 'source-over';
        sctx.clearRect(0, 0, ref.sw, ref.sh);
        sctx.drawImage(ref.sheet, ref.sx, ref.sy, ref.sw, ref.sh, 0, 0, ref.sw, ref.sh);
        sctx.globalCompositeOperation = 'source-in';
        sctx.fillStyle = tintColor;
        sctx.fillRect(0, 0, ref.sw, ref.sh);
        sctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(_state.tintScratch, 0, 0, ref.sw, ref.sh, dx, dy, ref.sw, ref.sh);
      } else {
        ctx.drawImage(ref.sheet, ref.sx, ref.sy, ref.sw, ref.sh, dx, dy, ref.sw, ref.sh);
      }
      if (hasAlpha) ctx.globalAlpha = prevAlpha;
    },

    drawPlayer: function (ctx, x, y, opts) {
      var hd = _state.hdArt;
      var drawY = y - (opts.flyLiftY || 0);
      if (!hd || !hd.ready) {
        var ref = this.getFrameRef('player', 'player', opts.dir, opts.anim, opts.frame, opts);
        this.drawFrameTinted(ctx, ref, x, drawY, opts.tint, opts.alpha);
        return;
      }

      var dir = opts.dir || 'down';
      var anim = opts.anim || 'idle';
      var f = opts.frame || 0;
      var isTrans = !!opts.transformed;
      var t = opts.time || 0;
      var sheet = isTrans ? hd.trans : hd.base;
      var frames = hd.frames;

      var hasAlpha = (opts.alpha !== undefined && opts.alpha < 1);
      var prevAlpha = hasAlpha ? ctx.globalAlpha : 1;
      if (hasAlpha) ctx.globalAlpha = prevAlpha * Math.max(0, opts.alpha);

      if (anim === 'fly') {
        var ff = frames.fly;
        var flipFly = (dir === 'left');
        var hoverY = Math.round(Math.sin(t * 7.2) * 1.6);
        var dw = 68;
        var dh = 50;
        var fx = Math.round(x);
        var fy = Math.round(drawY + hoverY);

        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.translate(fx, fy);
        if (flipFly) ctx.scale(-1, 1);
        if (opts.tint) {
          var sctx = hd.scratch.getContext('2d');
          sctx.globalCompositeOperation = 'source-over';
          sctx.clearRect(0, 0, ff.w, ff.h);
          sctx.drawImage(sheet, ff.x, ff.y, ff.w, ff.h, 0, 0, ff.w, ff.h);
          sctx.globalCompositeOperation = 'source-in';
          sctx.fillStyle = opts.tint;
          sctx.fillRect(0, 0, ff.w, ff.h);
          sctx.globalCompositeOperation = 'source-over';
          ctx.drawImage(hd.scratch, 0, 0, ff.w, ff.h, -Math.round(dw * 0.5), -dh + 4, dw, dh);
        } else {
          ctx.drawImage(sheet, ff.x, ff.y, ff.w, ff.h, -Math.round(dw * 0.5), -dh + 4, dw, dh);
        }
        ctx.restore();
      } else {
        var fr = frames[dir] || frames.down;
        var bobY = 0;
        var offX = 0;
        var offY = 0;
        var rot = 0;

        if (anim === 'idle') {
          bobY = (f === 1 || f === 2) ? -1 : 0;
        } else if (anim === 'run') {
          bobY = (f === 1 || f === 4) ? -2 : ((f === 2 || f === 5) ? -1 : 0);
          rot = (f === 1 || f === 2) ? 0.04 : ((f === 4 || f === 5) ? -0.04 : 0);
        } else if (anim === 'dash') {
          var dl = 4;
          offX = dir === 'right' ? dl : (dir === 'left' ? -dl : 0);
          offY = dir === 'down' ? dl : (dir === 'up' ? -dl : 0);
          rot = dir === 'right' ? 0.14 : (dir === 'left' ? -0.14 : 0);
        } else if (anim === 'attack1' || anim === 'attack2' || anim === 'attack3') {
          var al = f === 1 ? 5 : (f === 2 ? 3 : 1);
          offX = dir === 'right' ? al : (dir === 'left' ? -al : 0);
          offY = dir === 'down' ? al : (dir === 'up' ? -al : 0);
          bobY = f === 1 ? -1 : 0;
          rot = dir === 'right' ? 0.09 : (dir === 'left' ? -0.09 : 0);
        } else if (anim === 'hurt') {
          offX = (f % 2 === 0) ? -2 : 2;
        } else if (anim === 'death') {
          rot = Math.min(1.4, (f + 1) * 0.5);
          bobY = f * 3;
        }

        var sw = 38;
        var sh = 45;
        var px = Math.round(x + offX);
        var py = Math.round(drawY + offY + bobY);

        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.translate(px, py);
        if (rot) ctx.rotate(rot);

        if (opts.tint) {
          var sctx2 = hd.scratch.getContext('2d');
          sctx2.globalCompositeOperation = 'source-over';
          sctx2.clearRect(0, 0, fr.w, fr.h);
          sctx2.drawImage(sheet, fr.x, fr.y, fr.w, fr.h, 0, 0, fr.w, fr.h);
          sctx2.globalCompositeOperation = 'source-in';
          sctx2.fillStyle = opts.tint;
          sctx2.fillRect(0, 0, fr.w, fr.h);
          sctx2.globalCompositeOperation = 'source-over';
          ctx.drawImage(hd.scratch, 0, 0, fr.w, fr.h, -Math.round(sw * 0.5), -sh + 3, sw, sh);
        } else {
          ctx.drawImage(sheet, fr.x, fr.y, fr.w, fr.h, -Math.round(sw * 0.5), -sh + 3, sw, sh);
        }

        // Draw luminous spirit sword in hand during combat strikes!
        if (anim === 'attack1' || anim === 'attack2' || anim === 'attack3') {
          var acc = REALM_ACCENTS[Math.max(0, Math.min(4, opts.realm || 0))];
          var bladeCol = isTrans ? '#ff5777' : acc.ramp9[2];
          var coreCol = isTrans ? '#fff0a8' : '#eaffff';
          var guardCol = '#e5be64';
          var swordAng = dir === 'right' ? (anim === 'attack2' ? -0.35 : 0.15)
            : (dir === 'left' ? (anim === 'attack2' ? Math.PI + 0.35 : Math.PI - 0.15)
              : (dir === 'up' ? -Math.PI * 0.5 : Math.PI * 0.5));
          var handX = dir === 'right' ? 8 : (dir === 'left' ? -8 : 6);
          var handY = -16;
          var sLen = anim === 'attack3' ? 24 : 18;
          ctx.save();
          ctx.translate(handX, handY);
          ctx.rotate(swordAng);
          ctx.fillStyle = guardCol;
          ctx.fillRect(-3, -1, 4, 2);
          ctx.fillRect(0, -3, 2, 6);
          ctx.fillStyle = bladeCol;
          ctx.fillRect(2, -2, sLen - 2, 4);
          ctx.fillStyle = coreCol;
          ctx.fillRect(2, -1, sLen, 2);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(sLen, 0, 3, 1);
          ctx.restore();
        }

        ctx.restore();
      }

      if (hasAlpha) ctx.globalAlpha = prevAlpha;
    },

    drawEnemy: function (ctx, archetypeId, x, y, opts) {
      var ref = this.getFrameRef('enemy', archetypeId, opts.dir, opts.anim, opts.frame, opts);
      this.drawFrameTinted(ctx, ref, x, y, opts.tint, opts.alpha);
    },

    drawMiniBoss: function (ctx, miniBossId, x, y, opts) {
      var ref = this.getFrameRef('miniboss', miniBossId, opts.dir, opts.anim, opts.frame, opts);
      this.drawFrameTinted(ctx, ref, x, y, opts.tint, opts.alpha);
    },

    drawBoss: function (ctx, x, y, opts) {
      var ref = this.getFrameRef('boss', 'boss_final', opts.dir, opts.anim, opts.frame, opts);
      this.drawFrameTinted(ctx, ref, x, y, opts.tint, opts.alpha);
    },

    drawTile16: function (ctx, tileKey, dx, dy, tx, ty, variantIdx) {
      var arr = _state.tiles[tileKey] || _state.tiles.town_stone;
      var sheet = arr[(variantIdx || 0) % arr.length];
      var sx = (tx & 1) * 16;
      var sy = (ty & 1) * 16;
      ctx.drawImage(sheet, sx, sy, 16, 16, dx, dy, 16, 16);
    },

    drawTransitionEdge16: function (ctx, styleKey, edgeDir, dx, dy) {
      ctx.fillStyle = styleKey === 'lava' ? 'rgba(255, 136, 48, 0.35)' : (styleKey === 'water' ? 'rgba(130, 232, 255, 0.25)' : 'rgba(200, 240, 255, 0.18)');
      if (edgeDir === 'top') ctx.fillRect(dx, dy, 16, 2);
      else if (edgeDir === 'bottom') ctx.fillRect(dx, dy + 14, 16, 2);
      else if (edgeDir === 'left') ctx.fillRect(dx, dy, 2, 16);
      else if (edgeDir === 'right') ctx.fillRect(dx + 14, dy, 2, 16);
    },

    drawAnimTile16: function (ctx, animKind, dx, dy, tx, ty, frameIdx) {
      var f = (frameIdx + tx + ty) % 4;
      if (animKind === 'water') {
        ctx.fillStyle = f < 2 ? 'rgba(126, 230, 255, 0.26)' : 'rgba(64, 174, 214, 0.18)';
        ctx.fillRect(dx + ((f * 3) % 10), dy + 5, 5, 1);
        ctx.fillRect(dx + ((f * 4 + 2) % 9), dy + 12, 4, 1);
      } else if (animKind === 'lava') {
        ctx.fillStyle = f === 0 ? '#ffe066' : '#ff7b29';
        ctx.fillRect(dx + ((f * 4) % 11), dy + ((tx * 3 + f) % 11), 3, 2);
      } else if (animKind === 'ice_shimmer') {
        if (f === 0) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
          ctx.fillRect(dx + ((tx * 5) % 12), dy + ((ty * 7) % 12), 2, 1);
        }
      } else if (animKind === 'runic_glow') {
        ctx.fillStyle = f % 2 === 0 ? 'rgba(92, 240, 255, 0.28)' : 'rgba(92, 240, 255, 0.12)';
        ctx.fillRect(dx + 4, dy + 7, 8, 2);
      }
    },

    drawProp: function (ctx, propId, x, y, frameIdx, alpha) {
      var frames = _state.props[propId];
      var meta = PROP_META[propId];
      if (!frames || !meta) return;
      var f = (frameIdx || 0) % frames.length;
      if (alpha !== undefined && alpha < 1) {
        var prevAlpha = ctx.globalAlpha;
        ctx.globalAlpha = prevAlpha * alpha;
        ctx.drawImage(frames[f], Math.round(x - meta.anchorX), Math.round(y - meta.footY));
        ctx.globalAlpha = prevAlpha;
      } else {
        ctx.drawImage(frames[f], Math.round(x - meta.anchorX), Math.round(y - meta.footY));
      }
    },

    drawShadow: function (ctx, sizeKey, x, y, scale) {
      var key = (sizeKey === 'boss' || sizeKey === 'miniboss' || sizeKey === 'prop_lg') ? sizeKey : 'normal';
      var sh = _state.shadows[key];
      if (!sh) return;
      var s = scale || 1;
      if (s === 1) {
        ctx.drawImage(sh.canvas, Math.round(x - sh.hw), Math.round(y - sh.hh));
      } else {
        var w = Math.max(4, Math.round(sh.w * s));
        var h = Math.max(2, Math.round(sh.h * s));
        ctx.drawImage(sh.canvas, Math.round(x - w * 0.5), Math.round(y - h * 0.5), w, h);
      }
    },

    drawSlashArc: function (ctx, x, y, angleRad, comboStep, frameIdx, isTransformed, alpha, realmIdx, branch) {
      var pals = [
        { outer: '#147aa8', mid: '#3de0ff', core: '#d9fcff' },
        { outer: '#14855c', mid: '#4effb8', core: '#e3fff4' },
        { outer: '#995c10', mid: '#ffd954', core: '#fff7c2' },
        { outer: '#6124ad', mid: '#c782ff', core: '#f6e3ff' },
        { outer: '#2c8cbf', mid: '#8ceaff', core: '#fff8cf' }
      ];
      var pal = isTransformed
        ? { outer: '#b81432', mid: '#ff4d6d', core: '#ffe875' }
        : (pals[Math.max(0, Math.min(4, realmIdx || 0))] || pals[0]);

      var reachBonus = (branch === 'kiemy' ? 3 : 0) + (isTransformed ? 4 : 0);
      var rad = (comboStep === 3 ? 28 : 22) + reachBonus;
      var sweep = comboStep === 3 ? 2.35 : 1.85;
      var dir = comboStep === 2 ? -1 : 1;
      var midAng = angleRad + dir * 0.08;
      var a0 = midAng - sweep * 0.5;
      var a1 = midAng + sweep * 0.5;
      var cx = Math.round(x);
      var cy = Math.round(y);
      var maxW = (comboStep === 3 ? 8 : 6) + (isTransformed ? 2 : 0);
      var steps = 10;

      var prevAlpha = ctx.globalAlpha;
      ctx.globalAlpha = alpha !== undefined ? alpha : 0.92;

      function traceCrescent(rOut, peakW) {
        var i, t, ang, rIn;
        ctx.beginPath();
        for (i = 0; i <= steps; i++) {
          t = i / steps;
          ang = a0 + (a1 - a0) * t;
          var px = cx + Math.cos(ang) * rOut;
          var py = cy + Math.sin(ang) * rOut;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        for (i = steps; i >= 0; i--) {
          t = i / steps;
          ang = a0 + (a1 - a0) * t;
          rIn = rOut - peakW * Math.sin(t * Math.PI);
          ctx.lineTo(cx + Math.cos(ang) * rIn, cy + Math.sin(ang) * rIn);
        }
        ctx.closePath();
      }

      // Outer luminous aura crescent
      traceCrescent(rad, maxW);
      ctx.fillStyle = pal.outer;
      ctx.fill();

      // Inner razor body crescent
      traceCrescent(rad, maxW * 0.62);
      ctx.fillStyle = pal.mid;
      ctx.fill();

      // Sharp white cutting edge along peak half
      traceCrescent(rad + 0.5, maxW * 0.28);
      ctx.fillStyle = comboStep === 3 || isTransformed ? '#ffffff' : pal.core;
      ctx.fill();

      // Combo 3 / Hóa Dạng outer echo wave + 4-point star flare at peak tip
      if (comboStep === 3 || isTransformed) {
        traceCrescent(rad + 5, 2.5);
        ctx.fillStyle = isTransformed ? '#ffe066' : pal.mid;
        ctx.fill();

        var fx = Math.round(cx + Math.cos(midAng) * (rad + 2));
        var fy = Math.round(cy + Math.sin(midAng) * (rad + 2));
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(fx - 4, fy, 9, 1);
        ctx.fillRect(fx, fy - 4, 1, 9);
        ctx.fillStyle = pal.core;
        ctx.fillRect(fx - 1, fy - 1, 3, 3);
      }

      ctx.globalAlpha = prevAlpha;
    },

    drawPlayerAuraBack: function (ctx, x, y, opts) {
      var realm = (opts && opts.realm) || 0;
      var isTrans = !!(opts && opts.transformed);
      var branch = (opts && opts.branch) || 'none';
      var t = (opts && opts.time) || 0;
      var lift = (opts && opts.flyLiftY) || 0;
      var cx = Math.round(x);
      var cy = Math.round(y - lift - 23);

      // Flying spirit-cloud trail beneath flying sword
      if (opts && opts.anim === 'fly') {
        var fDir = opts.dir === 'right' ? -1 : (opts.dir === 'left' ? 1 : 0);
        var fy = Math.round(y - lift - 2);
        var cCol = isTrans ? '#ff8093' : (REALM_ACCENTS[Math.min(4, realm)] || REALM_ACCENTS[0]).ramp9[2];
        var prevA = ctx.globalAlpha;
        ctx.globalAlpha = prevA * 0.55;
        ctx.fillStyle = cCol;
        for (var w = 0; w < 3; w++) {
          var ox = fDir * (10 + w * 6) + Math.round(Math.sin(t * 9 + w * 1.4) * 3);
          ctx.fillRect(cx + ox - 3, fy + (w % 2), 6 - w, 1);
        }
        ctx.globalAlpha = prevA;
      }

      if (!isTrans && realm <= 0 && branch !== 'linhmach') return;

      var acc = REALM_ACCENTS[Math.max(0, Math.min(4, realm))];
      var ringCol = isTrans ? '#ff4769' : acc.ramp10[2];
      var coreCol = isTrans ? '#ffe875' : acc.ramp9[3];
      var swordSpeed = branch === 'kiemy' ? 1.5 : 1.0;

      // Rotating Halo / Pháp Luân for Nguyên Anh (3+), Hóa Thần (4), or Kiếm Thánh (Trans)
      if (isTrans || realm >= 3) {
        var rOuter = isTrans ? 21 : (realm >= 4 ? (branch === 'linhmach' ? 21 : 19) : (branch === 'linhmach' ? 18 : 16));
        var prevAlpha = ctx.globalAlpha;
        ctx.globalAlpha = prevAlpha * (isTrans ? 0.72 : 0.48);
        ctx.fillStyle = ringCol;
        var spokes = isTrans ? 8 : 6;
        for (var p = 0; p < 16; p++) {
          var a = t * 0.8 * swordSpeed + (p * Math.PI * 2) / 16;
          ctx.fillRect(Math.round(cx + Math.cos(a) * rOuter), Math.round(cy + Math.sin(a) * rOuter), p % 2 === 0 ? 2 : 1, p % 2 === 0 ? 2 : 1);
        }
        if (isTrans || realm >= 4) {
          ctx.fillStyle = coreCol;
          for (var sp = 0; sp < spokes; sp++) {
            var sa = -t * 1.4 + (sp * Math.PI * 2) / spokes;
            ctx.fillRect(Math.round(cx + Math.cos(sa) * (rOuter - 5)), Math.round(cy + Math.sin(sa) * (rOuter - 5)), 2, 2);
          }
        }
        ctx.globalAlpha = prevAlpha;
      }

      // Draw tiny 1-pixel helper swords directly behind silhouette
      function miniSword(sx, sy, ang, len, bladeC, coreC, guardC) {
        ctx.save();
        ctx.translate(Math.round(sx), Math.round(sy));
        ctx.rotate(ang);
        var half = Math.round(len * 0.5);
        ctx.fillStyle = guardC;
        ctx.fillRect(-half - 1, -1, 2, 2);
        ctx.fillRect(-half + 1, -2, 1, 5);
        ctx.fillStyle = bladeC;
        ctx.fillRect(-half + 2, -1, len - 3, 3);
        ctx.fillStyle = coreC;
        ctx.fillRect(-half + 2, 0, len - 2, 1);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(half - 1, 0, 2, 1);
        ctx.restore();
      }

      var sBlade = isTrans ? '#ff4769' : acc.ramp9[2];
      var sCore = isTrans ? '#ffe875' : '#ffffff';
      var sGuard = isTrans ? '#ffd954' : '#de9c35';

      if (isTrans) {
        // Kiếm Thánh Giáng Thế: 6 Kiếm Hồn fanned like blazing sword-wings!
        for (var side = -1; side <= 1; side += 2) {
          for (var wi = 0; wi < 3; wi++) {
            var spreadY = (wi - 1) * 7 + Math.round(Math.sin(t * 5.2 * swordSpeed + wi * 0.9) * 1.5);
            var sx = cx + side * (12 + wi * 3);
            var sy = cy - 4 + spreadY;
            var ang = side === 1 ? (-0.55 + wi * 0.36) : (Math.PI + 0.55 - wi * 0.36);
            miniSword(sx, sy, ang, 13, sBlade, sCore, sGuard);
          }
        }
      } else if (realm === 1) {
        // Trúc Cơ: single orbiting jade mini-sword behind when sin(a) < 0
        var a1 = t * 2.8 * swordSpeed;
        if (Math.sin(a1) < 0) {
          miniSword(cx + Math.cos(a1) * 16, cy + 4 + Math.sin(a1) * 5, a1 + Math.PI * 0.5, 10, sBlade, sCore, sGuard);
        }
      } else if (realm === 2) {
        // Kim Đan: 3 golden spirit swords in crescent array behind shoulders
        for (var k2 = -1; k2 <= 1; k2++) {
          var bob2 = Math.sin(t * 3.8 * swordSpeed + k2) * 1.5;
          miniSword(cx + k2 * 10, cy - 11 + Math.abs(k2) * 3 + bob2, -Math.PI * 0.5 + k2 * 0.32, 11, sBlade, sCore, sGuard);
        }
      } else if (realm === 3) {
        // Nguyên Anh: 4 violet spirit swords symmetrically behind back
        var offs3 = [-13, -6, 6, 13];
        for (var k3 = 0; k3 < 4; k3++) {
          var bob3 = Math.sin(t * 4.2 * swordSpeed + k3 * 0.8) * 1.5;
          var d3 = (k3 - 1.5) * 0.24;
          miniSword(cx + offs3[k3], cy - 10 + (k3 === 0 || k3 === 3 ? 4 : 0) + bob3, -Math.PI * 0.5 + d3, 12, sBlade, sCore, sGuard);
        }
      } else if (realm >= 4) {
        // Hóa Thần: 6-sword Kiếm Trận fan behind shoulders
        for (var k4 = 0; k4 < 6; k4++) {
          var fan = (k4 - 2.5);
          var bob4 = Math.sin(t * 4.6 * swordSpeed + k4 * 0.7) * 1.5;
          var ang4 = -Math.PI * 0.5 + fan * 0.28;
          miniSword(cx + Math.sin(fan * 0.35) * 18, cy - 12 + Math.abs(fan) * 2.6 + bob4, ang4, 13, '#7eeeff', '#fff7c2', '#ffd954');
        }
      }
    },

    drawPlayerAuraFront: function (ctx, x, y, opts) {
      var realm = (opts && opts.realm) || 0;
      var isTrans = !!(opts && opts.transformed);
      var branch = (opts && opts.branch) || 'none';
      var t = (opts && opts.time) || 0;
      var lift = (opts && opts.flyLiftY) || 0;
      var cx = Math.round(x);
      var cy = Math.round(y - lift - 22);

      // Front pass of orbiting Trúc Cơ jade mini-sword
      if (!isTrans && realm === 1) {
        var speed = branch === 'kiemy' ? 1.5 : 1.0;
        var a1 = t * 2.8 * speed;
        if (Math.sin(a1) >= 0) {
          var acc = REALM_ACCENTS[1];
          ctx.save();
          ctx.translate(Math.round(cx + Math.cos(a1) * 16), Math.round(cy + 3 + Math.sin(a1) * 5));
          ctx.rotate(a1 + Math.PI * 0.5);
          ctx.fillStyle = '#de9c35';
          ctx.fillRect(-5, -2, 1, 5);
          ctx.fillStyle = acc.ramp9[2];
          ctx.fillRect(-4, -1, 7, 3);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(-4, 0, 8, 1);
          ctx.restore();
        }
      }

      // Linh Mạch affinity floating spirit motes
      if (!isTrans && branch === 'linhmach') {
        var prevA = ctx.globalAlpha;
        ctx.globalAlpha = prevA * 0.85;
        ctx.fillStyle = (REALM_ACCENTS[Math.min(4, realm)] || REALM_ACCENTS[0]).ramp9[3];
        for (var m = 0; m < 2; m++) {
          var am = t * 3.4 + m * Math.PI;
          ctx.fillRect(Math.round(cx + Math.cos(am) * 14), Math.round(cy + Math.sin(am) * 5), 2, 2);
        }
        ctx.globalAlpha = prevA;
      }

      // Exhaustion dim vapor mist around shoulders
      if (opts && opts.exhausted) {
        var prevExA = ctx.globalAlpha;
        ctx.globalAlpha = prevExA * 0.45;
        ctx.fillStyle = '#c2cedf';
        for (var v = 0; v < 3; v++) {
          var vy = ((t * 14 + v * 6) % 14);
          var vx = Math.round(Math.sin(t * 5 + v * 2.1) * 7);
          ctx.fillRect(cx + vx, Math.round(cy - 6 - vy), 2, 2);
        }
        ctx.globalAlpha = prevExA;
      }
    },

    drawPlayerPortrait: function (ctx, w, h, opts) {
      var realm = Math.max(0, Math.min(4, (opts && opts.realm) || 0));
      var branch = (opts && opts.branch) || 'none';
      var isTrans = !!(opts && opts.transformed);
      var isHurt = !!(opts && opts.hurt);
      var isExh = !!(opts && opts.exhausted);
      var isDep = !!(opts && opts.depleted);

      var hd = _state.hdArt;
      var hdFlag = (hd && hd.ready) ? 1 : 0;
      var key = hdFlag + '|' + realm + '|' + branch + '|' + (isTrans ? 1 : 0) + '|' + (isHurt ? 1 : 0) + '|' + (isExh ? 1 : 0) + '|' + (isDep ? 1 : 0);
      if (!_state.portraits) _state.portraits = {};

      var cached = _state.portraits[key];
      if (!cached && hdFlag) {
        cached = makeCanvas(64, 64);
        var hctx = cached.getContext('2d');
        hctx.imageSmoothingEnabled = false;
        var pf = hd.frames.portrait;
        var srcSheet = isTrans ? hd.trans : hd.base;
        hctx.drawImage(srcSheet, pf.x, pf.y, pf.w, pf.h, 0, 0, 64, 64);

        var rAcc = REALM_ACCENTS[realm] || REALM_ACCENTS[0];
        // Subtle inner realm/state border glow (preserves clean face art)
        hctx.strokeStyle = isTrans ? '#ffe066' : rAcc.ramp9[2];
        hctx.lineWidth = 2;
        hctx.strokeRect(1, 1, 62, 62);

        if (isExh) {
          hctx.fillStyle = 'rgba(20, 26, 44, 0.36)';
          hctx.fillRect(0, 0, 64, 64);
        }
        if (isDep) {
          hctx.fillStyle = 'rgba(130, 145, 170, 0.38)';
          hctx.fillRect(0, 0, 64, 64);
        }
        if (isHurt) {
          hctx.fillStyle = 'rgba(255, 48, 74, 0.28)';
          hctx.fillRect(0, 0, 64, 64);
        }
        _state.portraits[key] = cached;
      }

      if (!cached) {
        cached = makeCanvas(32, 32);
        var pctx = cached.getContext('2d');
        pctx.imageSmoothingEnabled = false;

        var acc = REALM_ACCENTS[realm] || REALM_ACCENTS[0];
        // Atmospheric moonlit Xianxia portrait backdrop
        pctx.fillStyle = isTrans ? '#260b14' : (isHurt ? '#2e0b12' : '#0b1426');
        pctx.fillRect(0, 0, 32, 32);
        pctx.fillStyle = isTrans ? 'rgba(255, 196, 66, 0.22)' : acc.ramp9[0];
        pctx.fillRect(2, 2, 28, 28);
        pctx.fillStyle = isTrans ? 'rgba(255, 71, 105, 0.18)' : 'rgba(92, 238, 255, 0.12)';
        pctx.fillRect(4, 4, 24, 24);
        // Subtle moonlit mist aura behind head
        pctx.fillStyle = isTrans ? 'rgba(255, 224, 102, 0.18)' : 'rgba(125, 248, 255, 0.10)';
        pctx.fillRect(7, 5, 18, 16);

        var buf = new PixelBuf(32, 32);

        // Hand-pixelled 32x32 portrait matrix (Wandering Sword / HD-2D Xianxia style)
        var portraitGrid = [
          '................................', // 0
          '..............hhhh..............', // 1  topknot peak
          '.............hhLLhh.............', // 2  topknot body
          '............hHhhhhHh............', // 3  crown base
          '.........hhhhLLLLLhhhhh.........', // 4  hair dome top
          '........hhLLhhhhhhhLLhhh........', // 5
          '.......hhLhhhhhhhhhhhLhhh.......', // 6
          '......hhHhhJJJJJJJJJhhHhhh......', // 7  headband / forehead trim
          '......hHhHhhSSSSSShhHhHHhh......', // 8  parted bangs
          '.....hHhHhSSSSSSSSSShHhHHhh.....', // 9  forehead
          '.....hHhHSSSSSSSSSSSShHHHhh.....', // 10 eyebrows line
          '.....hHhSSSSSSSSSSSSSShHHhh.....', // 11 upper eyes
          '.....hHhsSFFSSSSSSFFSsHHhhh.....', // 12 cheeks + eyes
          '.....hHhsSFFSSSSSSFFSsHHhhh.....', // 13 mid face
          '.....hHhHsSSSSSSSSSSsHHHhhh.....', // 14 lower cheeks
          '.....hHhHhsSSSssSSSshHHHhhh.....', // 15 mouth / chin shade
          '.....hHhHHhsSSSSSSshHHHHhhh.....', // 16 tapered chin
          '......hHhHHHhsSSshHHHHHhhh......', // 17 neck shadow
          '......hHhhhHhsSSshHhhhhHhh......', // 18 neck + hair locks
          '.....hhHhhWWgSSSSgWWhhhHhhh.....', // 19 collar top
          '....ttTthWWWWgSSgWWWWhtTTttt....', // 20 ivory crossed Y-collar
          '...ttTTTtGWWWWggWWWWGtTTTTttt...', // 21 gold lapel trim
          '..ttTTTTtGGWWWWWWWWGGtTTTTTttt..', // 22 shoulders
          '..tTTTTTTtGGWWggWWGGtTTTTTTTtt..', // 23
          '.ttTTTTTTTtGGWggWGGtTTTTTTTTttt.', // 24
          '.tTTTTTTTTTtGGggGGtTTTTTTTTTTtt.', // 25
          '.tTTtTTTTTTTtGggGtTTTTTTTtTTTtt.', // 26
          '.tTTtTTTTTTTTtGGtTTTTTTTTtTTTtt.', // 27
          '.tTTtTTTTTTTTtGGtTTTTTTTTtTTTtt.', // 28
          '.tTTtTTTTTTTTtGGtTTTTTTTTtTTTtt.', // 29
          '.tTTtTTTTTTTTtGGtTTTTTTTTtTTTtt.', // 30
          '................................'  // 31
        ];

        var robeMat = realm >= 4 ? 4 : 5;
        var legend = {
          'H': [1, 1],
          'h': [1, 2],
          'L': [1, 3],
          'S': [2, 2],
          's': [2, 1],
          'F': [2, 3],
          'W': [4, 3],
          'w': [4, 2],
          'T': [robeMat, 2],
          't': [robeMat, 1],
          'G': [10, 3],
          'g': [10, 2],
          'J': [realm >= 1 || isTrans ? 9 : 6, 3]
        };

        buf.stampGrid(0, 0, portraitGrid, legend, 2, false);

        // Longer flowing back hair for Nguyên Anh / Hóa Thần / Hóa Dạng
        if (realm >= 3 || isTrans) {
          buf.rect(3, 11, 2, 15, 1, 1, 1);
          buf.rect(27, 11, 2, 15, 1, 1, 1);
          buf.rect(4, 12, 1, 13, 1, 2, 1);
          buf.rect(27, 12, 1, 13, 1, 2, 1);
        }

        // Parted center bang wisp & cheek locks
        buf.set(15, 8, 1, 2, 4);
        buf.set(16, 8, 1, 1, 4);
        buf.set(15, 9, 1, 1, 4);
        buf.rect(7, 10, 1, 9, 1, 2, 4);
        buf.rect(24, 10, 1, 9, 1, 2, 4);

        // Eyebrows (determined Xianxia sword brows)
        buf.rect(10, 10, 4, 1, 1, 1, 5);
        buf.rect(18, 10, 4, 1, 1, 1, 5);

        // Expressive 2x2 Eyes (or closed when exhausted)
        if (isExh) {
          buf.rect(10, 12, 4, 1, 1, 1, 5);
          buf.rect(18, 12, 4, 1, 1, 1, 5);
        } else {
          var eyeMat = isHurt ? 6 : 3;
          // Left eye (viewer's left)
          buf.set(10, 11, 1, 1, 5); buf.set(11, 11, 1, 1, 5); buf.set(12, 11, 1, 1, 5); buf.set(13, 11, 1, 1, 5);
          buf.set(10, 12, 4, 3, 5); // sclera
          buf.set(11, 12, eyeMat, 3, 5); buf.set(12, 12, eyeMat, 2, 5);
          buf.set(11, 13, eyeMat, 2, 5); buf.set(12, 13, eyeMat, 1, 5);
          // Right eye (viewer's right)
          buf.set(18, 11, 1, 1, 5); buf.set(19, 11, 1, 1, 5); buf.set(20, 11, 1, 1, 5); buf.set(21, 11, 1, 1, 5);
          buf.set(21, 12, 4, 3, 5); // sclera
          buf.set(19, 12, eyeMat, 2, 5); buf.set(20, 12, eyeMat, 3, 5);
          buf.set(19, 13, eyeMat, 1, 5); buf.set(20, 13, eyeMat, 2, 5);
        }

        // Subtle nose highlight & calm mouth
        buf.set(15, 13, 2, 3, 4);
        buf.set(16, 14, 2, 1, 4);
        buf.rect(14, 15, 4, 1, 2, 1, 4);

        // Realm Headpiece / Jade Crown & Hairpin (matches sprite progression)
        if (isTrans) {
          // Kiếm Thánh radiant golden-crimson sovereign crown
          buf.rect(12, 2, 8, 2, 10, 3, 6);
          buf.rect(11, 1, 2, 3, 10, 3, 6);
          buf.rect(19, 1, 2, 3, 10, 3, 6);
          buf.rect(15, 0, 2, 3, 9, 3, 6);
          buf.rect(9, 3, 14, 1, 10, 2, 6); // long hairpin
        } else if (realm === 4) {
          // Hóa Thần celestial sun-moon crown
          buf.rect(12, 2, 8, 2, 10, 3, 6);
          buf.rect(14, 0, 4, 2, 9, 3, 6);
          buf.rect(10, 3, 12, 1, 10, 2, 6);
        } else if (realm === 3) {
          // Nguyên Anh three-peak crown
          buf.rect(12, 2, 8, 2, 10, 2, 6);
          buf.set(12, 1, 10, 3, 6);
          buf.rect(15, 0, 2, 2, 9, 3, 6);
          buf.set(19, 1, 10, 3, 6);
          buf.rect(10, 3, 12, 1, 10, 3, 6);
        } else if (realm === 2) {
          // Kim Đan golden crown + pin
          buf.rect(13, 2, 6, 2, 10, 3, 6);
          buf.rect(10, 3, 12, 1, 10, 2, 6);
        } else if (realm === 1) {
          // Trúc Cơ jade crown + horizontal jade-gold hairpin
          buf.rect(13, 2, 6, 2, 9, 3, 6);
          buf.rect(10, 3, 12, 1, 10, 3, 6);
        } else {
          // Luyện Khí jade ribbon + hairpin
          buf.rect(13, 3, 6, 1, 9, 3, 6);
          buf.rect(11, 2, 10, 1, 10, 2, 6);
          buf.set(15, 2, 9, 3, 6);
        }

        // Diagonal back sword hilt peeking over right shoulder
        buf.line(24, 14, 28, 10, 10, 3, 1, 1);
        buf.set(27, 11, 9, 3, 1);
        buf.set(29, 9, 10, 3, 1);

        // Cân Cốt / high realm shoulder pauldrons
        if (branch === 'cancot' || realm >= 2 || isTrans) {
          var shMat = branch === 'cancot' ? 11 : 10;
          buf.rect(2, 22, 5, 3, shMat, 3, 5);
          buf.rect(25, 22, 5, 3, shMat, 3, 5);
          buf.rect(3, 25, 4, 1, shMat, 2, 5);
          buf.rect(25, 25, 4, 1, shMat, 2, 5);
        }
        // Realm 3+ / Hóa Dạng chest jade-gold embroidery
        if (realm >= 3 || isTrans) {
          buf.line(10, 23, 16, 29, 9, 3, 5, 1);
          buf.line(21, 23, 15, 29, 9, 3, 5, 1);
        }

        var ramps = isTrans ? RAMPS_PLAYER_TRANS : {};
        if (!isTrans) {
          for (var rk in RAMPS_PLAYER_BASE) {
            if (Object.prototype.hasOwnProperty.call(RAMPS_PLAYER_BASE, rk)) ramps[rk] = RAMPS_PLAYER_BASE[rk];
          }
          ramps[9] = acc.ramp9;
          ramps[10] = acc.ramp10;
          if (realm >= 4) ramps[1] = ['#28324d', '#495a80', '#8fa3c7', '#fff8de'];
        }

        var tmp = makeCanvas(32, 32);
        buf.bakeTo(tmp.getContext('2d'), 0, 0, ramps, {
          rimRgb: isTrans ? [255, 224, 102] : acc.rim,
          emissiveMats: { 3: true, 9: true, 10: true }
        });
        pctx.drawImage(tmp, 0, 0);

        if (isDep) {
          pctx.fillStyle = 'rgba(130, 145, 170, 0.35)';
          pctx.fillRect(0, 0, 32, 32);
        }
        if (isHurt) {
          pctx.fillStyle = 'rgba(255, 50, 75, 0.25)';
          pctx.fillRect(0, 0, 32, 32);
        }
        _state.portraits[key] = cached;
      }

      ctx.clearRect(0, 0, w, h);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(cached, 0, 0, w, h);
    },

    drawProjectile: function (ctx, kind, x, y, angleRad, frameIdx, alpha) {
      var img = _state.projectiles[kind] || _state.projectiles.evilOrb;
      ctx.save();
      if (alpha !== undefined && alpha < 1) ctx.globalAlpha = alpha;
      ctx.translate(Math.round(x), Math.round(y));
      if (kind !== 'skySword') ctx.rotate(angleRad || 0);
      ctx.drawImage(img, -Math.round(img.width * 0.5), -Math.round(img.height * 0.5));
      ctx.restore();
    },

    drawPixelCircle: function (ctx, cx, cy, radius, color, alpha) {
      var r = Math.max(1, Math.round(radius));
      var x = r;
      var y = 0;
      var err = 1 - x;
      var ix = Math.round(cx);
      var iy = Math.round(cy);
      ctx.save();
      if (alpha !== undefined && alpha < 1) ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      while (x >= y) {
        ctx.fillRect(ix + x, iy + y, 1, 1);
        ctx.fillRect(ix + y, iy + x, 1, 1);
        ctx.fillRect(ix - y, iy + x, 1, 1);
        ctx.fillRect(ix - x, iy + y, 1, 1);
        ctx.fillRect(ix - x, iy - y, 1, 1);
        ctx.fillRect(ix - y, iy - x, 1, 1);
        ctx.fillRect(ix + y, iy - x, 1, 1);
        ctx.fillRect(ix + x, iy - y, 1, 1);
        y++;
        if (err < 0) err += 2 * y + 1;
        else { x--; err += 2 * (y - x + 1); }
      }
      ctx.restore();
    },

    drawIcon: function (ctx, iconId, x, y, frameIdx, alpha) {
      var img = _state.icons[iconId];
      if (!img) return;
      if (alpha !== undefined && alpha < 1) {
        var prevAlpha = ctx.globalAlpha;
        ctx.globalAlpha = prevAlpha * alpha;
        ctx.drawImage(img, Math.round(x - img.width * 0.5), Math.round(y - img.height * 0.5));
        ctx.globalAlpha = prevAlpha;
      } else {
        ctx.drawImage(img, Math.round(x - img.width * 0.5), Math.round(y - img.height * 0.5));
      }
    },

    drawPixelText: function (ctx, text, cx, cy, color, scale, outlineColor) {
      var s = scale || 1;
      var str = String(text);
      var totalW = str.length * 5 * s - s;
      var startX = Math.round(cx - totalW * 0.5);
      var startY = Math.round(cy - 3.5 * s);
      ctx.fillStyle = outlineColor || '#090c17';
      var i, r, c, g;
      for (i = 0; i < str.length; i++) {
        g = GLYPHS[str[i]];
        if (!g) continue;
        var gx = startX + i * 5 * s;
        for (r = 0; r < 7; r++) {
          for (c = 0; c < 4; c++) {
            if (g[r][c] === '1') {
              ctx.fillRect(gx + c * s - 1, startY + r * s, s + 2, s);
              ctx.fillRect(gx + c * s, startY + r * s - 1, s, s + 2);
            }
          }
        }
      }
      ctx.fillStyle = color || '#ffffff';
      for (i = 0; i < str.length; i++) {
        g = GLYPHS[str[i]];
        if (!g) continue;
        var px = startX + i * 5 * s;
        for (r = 0; r < 7; r++) {
          for (c = 0; c < 4; c++) {
            if (g[r][c] === '1') ctx.fillRect(px + c * s, startY + r * s, s, s);
          }
        }
      }
    }
  };

  TK.Sprites = Sprites;
  TK.drawPixelText = Sprites.drawPixelText;
})(window.TK = window.TK || {});
