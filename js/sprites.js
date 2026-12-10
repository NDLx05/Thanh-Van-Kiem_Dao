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

    init: function (initialRealmIdx, initialBranch) {
      var t0 = performance.now();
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
      var ref = this.getFrameRef('player', 'player', opts.dir, opts.anim, opts.frame, opts);
      var drawY = y - (opts.flyLiftY || 0);
      this.drawFrameTinted(ctx, ref, x, drawY, opts.tint, opts.alpha);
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

      var key = realm + '|' + branch + '|' + (isTrans ? 1 : 0) + '|' + (isHurt ? 1 : 0) + '|' + (isExh ? 1 : 0) + '|' + (isDep ? 1 : 0);
      if (!_state.portraits) _state.portraits = {};

      var cached = _state.portraits[key];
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
