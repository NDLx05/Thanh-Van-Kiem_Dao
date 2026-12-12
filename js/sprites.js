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
      sheet: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAhAAAAIQCAMAAADn3qe7AAADAFBMVEUfXJdh4uxdl92bWzFnHRKdV0xlb1UimKPN5OPi5KVdkHcwptPOblllzLYfFSEiHmFmVyggOYml27LVmFqUqeVWZKXvxHURbGJQppjjn5FYds+llKIg1vBMJ1KSMySPeJWT9dEhh3QCChLCvMM8QzQEBw7efIYsj50DBg08dsbFcDj6hy4uk6QUPEoLUlIleoiSoX4MTlcKTFUldoI94PRDtMoAAAAQFSYzN0/4+/cbKDoEAw4nJjdWlqv61rFOVnAqK0YyVnNGRldISWcFBygySGhLd5BMaIo2Q1cSKEo1ZokUN0/M1taVp7Lo6+lsd47++s8viZZNiaWquMa0xc5OhZaMmakkGy81d5H85LVwh5JRZXf258uqtrJqp7E0WoVoaottl6tXpLOvl3GOl5HOuI3Z5ujQ+/dNOC4yNDcyZnSNdVNpZ3Cu/Pfyt5LNx673yagPExiuiW2vp4sQRVOSppR1ZU/Fys6LZk6lq7NttshsWUxvl5REO1KPhnEyOWbzx5NrSDGUtLMKGUhQWIhzxs5zdnDN2+crFxPz1pWKeGtzVTbV1LAWRms3iKZvtLbTxZaS+fnwqoyytpUQOWmQ5/BwiKrMpnNTVVKHiJD++LSNyc5NeKwBCUkqBQZWRzRRk5iWtcfLiHGNWUmL2ey1o3POl3OP1tOuZ1JKGRC21NW0xrLs28lLJyZPdnXOp4sTVm0SMzpweKmSqchuOC9x1tMxdHYuJRhpq8apmYysiFnxmXQteqmv6e1vmMpxx/eJiqxoaqlQJhaseFKueGqvxekOKGnQtHhqSkr1pHZ35/ONl8nTmYRwo5mQlHWu+dSXhFiqt/LMuaz955hRNhdz1/bKeVcMVFdVqcmN5s9GO2yOi87Y5Ne21OljWm10hXVLVqjpuXkTZG4zmbJVtLaNSTruuqRkWomUtJOw5tJICwhJS4i3k1lRmdGOxbTFeWUqV1dsqO6Jyvc1lJNtKyqHWDjrh2pqKBsHGmVXtMhYyMuHaGOlrMprtPKoqvEmHUqt37p+AAABAHRSTlP+////////+/////3///n///////////z//////v//////mv//af+oKP///15vCWn/eK0pGSIA/v/+/v7////////////////////+//7//////////////v/////+/v///////////v///v////////////7//////////v/////////////////////////////////////////////////////////////////+//7+/////v7///////////////////////////////////////////7//////////////v7////////////////+///+///////+/v//////3WBz5QAAespJREFUeNrt/QlgHNWZNgqXIWACIdskk2Qm35dMvsmd+e+de++/nvdUn2pVdfXeLam7JbVau7XvkrXvkm3Z8m7LC94QYGODbYxXwCYsDptJCDFLSAg4IZAYQkIyARIymQnJzPznVLdWq7darJasMniT9ejR8zzve5baOLSAD4Dw//qCrvfaLW5o+wvMD75JHtyicUnC9vvL7zl/z4GqH8G8CZphgVg0juIe2vDl8tGRA2mb5knQkvSNWzQuSdwLDeV/7hsxV2yaH3yT9Y1bNC5Z4I3lnq5zWytOoPkRtCR94xaNSwJS+WkIujY0tHbpPnQaFLQkfeMWjUsclmdYT1+/KW3v5p6Ha2FeBC1Z37hF4xKH7dwLAE+vvP2FpheqNjTcBcqRwkFT4xu3aFyisD++97Ub/7XhR+v/5m9eHLhxz3c3kVUv79+/X7sehgVNlW/conGJL97W/iPlt371aknC/y0BpDhfdb5xi8YltZ6H70gg0QNj+LlOWzJG8VXnG7doXFIHGXQJVlEUrRKWBUnSKxIG8FXpG5ewcWjROEQkq88qhXFdT7pk6SlIXb7qCo5L0Dg01Th0jRonYEEQpJDVimWrSXKZKGVIZb5qCo5TZRy6Jo0TsPTfMlWWYKsMgOnvBJzaQVNRcNyicYnXG7aKjCuAaAIX5WwFkFI5aGp841Qah64548BKMHZhiX0BircCm+iX+f4KkrpBU1Vw3KJxCdOluBJewwQB4b8UXbAIJGWDps63hFYZaNE4BL8iYoFPDilKC3cwXLsV75NtJEWDprLguESMQ1ONQ9emcSCCWFjgC6EdO3Y8Rmr5Hc28vTBXtK4hqRo0dQXHJdIgFo1TdJCxaCU//l5LWlo+PXY8dh/4sIw/k7J8VRUcl4BxaNw4JNyBrlXjEJSynnvXY80UM4392HGUsHEZUjRoKguOS9A4NMU4dC0aB+uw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',
      w: 528,
      h: 528,
      frames: {
        down: [
          { x: 0, y: 0, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 88, y: 0, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 176, y: 0, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 264, y: 0, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 352, y: 0, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 440, y: 0, w: 88, h: 104, anchorX: 44, anchorY: 100 }
        ],
        right: [
          { x: 0, y: 104, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 88, y: 104, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 176, y: 104, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 264, y: 104, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 352, y: 104, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 440, y: 104, w: 88, h: 104, anchorX: 44, anchorY: 100 }
        ],
        up: [
          { x: 0, y: 208, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 88, y: 208, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 176, y: 208, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 264, y: 208, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 352, y: 208, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 440, y: 208, w: 88, h: 104, anchorX: 44, anchorY: 100 }
        ],
        left: [
          { x: 0, y: 312, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 88, y: 312, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 176, y: 312, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 264, y: 312, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 352, y: 312, w: 88, h: 104, anchorX: 44, anchorY: 100 },
          { x: 440, y: 312, w: 88, h: 104, anchorX: 44, anchorY: 100 }
        ],
        fly: [
          { x: 0, y: 416, w: 152, h: 112, anchorX: 76, anchorY: 104 },
          { x: 152, y: 416, w: 152, h: 112, anchorX: 76, anchorY: 104 }
        ],
        portrait: { x: 304, y: 416, w: 96, h: 96 }
      }
    }
  };

  function loadPlayerArt() {
    if (!PLAYER_ART || !PLAYER_ART.male || !PLAYER_ART.male.sheet) return;
    var spec = PLAYER_ART.male;
    _state.hdArt = { ready: false, frames: spec.frames, base: null, trans: null, scratch: makeCanvas(160, 120) };
    var img = new Image();
    img.onload = function () {
      var baseC = makeCanvas(spec.w, spec.h);
      var bctx = baseC.getContext('2d');
      bctx.imageSmoothingEnabled = false;
      bctx.drawImage(img, 0, 0);

      // Bake Kiếm Thánh Giáng Thế golden-crimson luminous variant once while keeping dark outlines sharp!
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
        if (lum <= 32) {
          // Preserve crisp dark outline contrast as rich dark crimson-ink
          d[i] = Math.min(255, r + 16);
          d[i + 1] = Math.max(0, g - 6);
          d[i + 2] = Math.max(0, b - 10);
        } else if (b > r + 10 || g > r + 12) {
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
        var ff = Array.isArray(flyList) ? (flyList[Math.floor(f / 2) % flyList.length] || flyList[0]) : flyList;
        var flipFly = (dir === 'left');
        var hoverY = Math.round(Math.sin(t * 7.2) * 1.6);
        var dw = 76;
        var dh = 56;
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
          var runCols = [2, 2, 3, 4, 4, 3];
          col = runCols[f % 6];
          bobY = (f === 2 || f === 5) ? -1 : 0;
        } else if (anim === 'dash') {
          col = 2;
          var dl = 4;
          offX = dir === 'right' ? dl : (dir === 'left' ? -dl : 0);
          offY = dir === 'down' ? dl : (dir === 'up' ? -dl : 0);
          rot = dir === 'right' ? 0.14 : (dir === 'left' ? -0.14 : 0);
        } else if (anim === 'attack1' || anim === 'attack2' || anim === 'attack3') {
          col = (f === 0) ? 0 : 5;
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
        var sw = 44;
        var sh = 52;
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
          ctx.drawImage(hd.scratch, 0, 0, fr.w, fr.h, -Math.round(sw * 0.5), -sh + 2, sw, sh);
        } else {
          ctx.drawImage(sheet, fr.x, fr.y, fr.w, fr.h, -Math.round(sw * 0.5), -sh + 2, sw, sh);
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
        cached = makeCanvas(96, 96);
        var hctx = cached.getContext('2d');
        hctx.imageSmoothingEnabled = false;
        var pf = hd.frames.portrait;
        var srcSheet = isTrans ? hd.trans : hd.base;
        hctx.drawImage(srcSheet, pf.x, pf.y, pf.w, pf.h, 0, 0, 96, 96);

        var rAcc = REALM_ACCENTS[realm] || REALM_ACCENTS[0];
        // Subtle inner realm/state border glow (preserves clean face art)
        hctx.strokeStyle = isTrans ? '#ffe066' : rAcc.ramp9[2];
        hctx.lineWidth = 2;
        hctx.strokeRect(1, 1, 94, 94);

        if (isExh) {
          hctx.fillStyle = 'rgba(20, 26, 44, 0.36)';
          hctx.fillRect(0, 0, 96, 96);
        }
        if (isDep) {
          hctx.fillStyle = 'rgba(130, 145, 170, 0.38)';
          hctx.fillRect(0, 0, 96, 96);
        }
        if (isHurt) {
          hctx.fillStyle = 'rgba(255, 48, 74, 0.28)';
          hctx.fillRect(0, 0, 96, 96);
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
