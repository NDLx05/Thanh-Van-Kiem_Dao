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
      w: 240,
      h: 256,
      frames: {
        down: [
          { x: 0, y: 0, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 40, y: 0, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 80, y: 0, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 120, y: 0, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 160, y: 0, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 200, y: 0, w: 40, h: 48, anchorX: 20, anchorY: 45 }
        ],
        right: [
          { x: 0, y: 48, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 40, y: 48, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 80, y: 48, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 120, y: 48, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 160, y: 48, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 200, y: 48, w: 40, h: 48, anchorX: 20, anchorY: 45 }
        ],
        up: [
          { x: 0, y: 96, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 40, y: 96, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 80, y: 96, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 120, y: 96, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 160, y: 96, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 200, y: 96, w: 40, h: 48, anchorX: 20, anchorY: 45 }
        ],
        left: [
          { x: 0, y: 144, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 40, y: 144, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 80, y: 144, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 120, y: 144, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 160, y: 144, w: 40, h: 48, anchorX: 20, anchorY: 45 },
          { x: 200, y: 144, w: 40, h: 48, anchorX: 20, anchorY: 45 }
        ],
        fly: [
          { x: 0, y: 192, w: 68, h: 50, anchorX: 34, anchorY: 46 },
          { x: 68, y: 192, w: 68, h: 50, anchorX: 34, anchorY: 46 }
        ],
        portrait: { x: 136, y: 192, w: 64, h: 64 }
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
        var flyList = frames.fly;
        var ff = Array.isArray(flyList) ? (flyList[f % flyList.length] || flyList[0]) : flyList;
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
        var row = frames[dir] || frames.down;
        var col = 0;
        var bobY = 0;
        var offX = 0;
        var offY = 0;
        var rot = 0;

        if (anim === 'idle') {
          col = (f === 1 || f === 2) ? 1 : 0;
        } else if (anim === 'run') {
          var runCols = [2, 3, 4, 4, 3, 2];
          col = runCols[f % 6];
          bobY = (f === 1 || f === 4) ? -1 : 0;
        } else if (anim === 'dash') {
          col = 2;
          var dl = 4;
          offX = dir === 'right' ? dl : (dir === 'left' ? -dl : 0);
          offY = dir === 'down' ? dl : (dir === 'up' ? -dl : 0);
          rot = dir === 'right' ? 0.14 : (dir === 'left' ? -0.14 : 0);
        } else if (anim === 'attack1' || anim === 'attack2' || anim === 'attack3') {
          col = 5;
          var al = f === 1 ? 4 : (f === 2 ? 2 : 0);
          offX = dir === 'right' ? al : (dir === 'left' ? -al : 0);
          offY = dir === 'down' ? al : (dir === 'up' ? -al : 0);
          bobY = f === 1 ? -1 : 0;
          rot = dir === 'right' ? 0.06 : (dir === 'left' ? -0.06 : 0);
        } else if (anim === 'hurt') {
          col = 0;
          offX = (f % 2 === 0) ? -2 : 2;
        } else if (anim === 'death') {
          col = 0;
          rot = Math.min(1.4, (f + 1) * 0.5);
          bobY = f * 3;
        }

        var fr = Array.isArray(row) ? (row[col] || row[0]) : row;
        var sw = 40;
        var sh = 48;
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
