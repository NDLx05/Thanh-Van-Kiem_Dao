(function (TK) {
  'use strict';

  function SaveManager() {
    this._avail = this.isStorageAvailable();
  }

  SaveManager.prototype.isStorageAvailable = function () {
    try {
      var k = '__tk_probe__';
      window.localStorage.setItem(k, '1');
      window.localStorage.removeItem(k);
      return true;
    } catch (e) {
      return false;
    }
  };

  SaveManager.encodeFogBitset = function (cells) {
    var len = cells ? cells.length : (TK.CFG.FOG_COLS * TK.CFG.FOG_ROWS);
    var byteLen = Math.ceil(len / 8);
    var bin = '';
    for (var b = 0; b < byteLen; b++) {
      var byteVal = 0;
      for (var bit = 0; bit < 8; bit++) {
        var idx = b * 8 + bit;
        if (idx < len && cells[idx]) {
          byteVal |= (1 << bit);
        }
      }
      bin += String.fromCharCode(byteVal);
    }
    return window.btoa(bin);
  };

  SaveManager.decodeFogBitset = function (b64, expectedLen) {
    var len = expectedLen || (TK.CFG.FOG_COLS * TK.CFG.FOG_ROWS);
    var out = new Uint8Array(len);
    if (typeof b64 !== 'string' || !b64.length) return out;
    try {
      var bin = window.atob(b64);
      for (var i = 0; i < len; i++) {
        var byteIdx = i >> 3;
        if (byteIdx >= bin.length) break;
        var bit = i & 7;
        out[i] = (bin.charCodeAt(byteIdx) >> bit) & 1;
      }
    } catch (e) {
      return new Uint8Array(len);
    }
    return out;
  };

  function clampNum(val, min, max, fallback) {
    var n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function sanitizeSave(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.v !== TK.CFG.SAVE_VERSION) return null;
    if (!raw.player || typeof raw.player !== 'object') return null;
    if (typeof raw.player.x !== 'number' || !Number.isFinite(raw.player.x) ||
        typeof raw.player.y !== 'number' || !Number.isFinite(raw.player.y)) {
      return null;
    }

    var upRaw = raw.player.upgrades || {};
    var upgrades = {
      cancot:   Math.floor(clampNum(upRaw.cancot, 0, TK.CFG.UPGRADES.cancot.maxLv, 0)),
      linhmach: Math.floor(clampNum(upRaw.linhmach, 0, TK.CFG.UPGRADES.linhmach.maxLv, 0)),
      kiemy:    Math.floor(clampNum(upRaw.kiemy, 0, TK.CFG.UPGRADES.kiemy.maxLv, 0))
    };

    var totalUp = upgrades.cancot + upgrades.linhmach + upgrades.kiemy;
    var computedRealm = 0;
    for (var r = TK.CFG.REALMS.length - 1; r >= 0; r--) {
      if (totalUp >= TK.CFG.REALMS[r].minUpgrades) {
        computedRealm = r;
        break;
      }
    }

    var facing = raw.player.facing;
    if (facing !== 'down' && facing !== 'up' && facing !== 'left' && facing !== 'right') {
      facing = 'down';
    }

    var worldRaw = (raw.world && typeof raw.world === 'object') ? raw.world : {};
    var wpSet = { wp_town: true };
    if (Array.isArray(worldRaw.unlockedWaypoints)) {
      for (var wi = 0; wi < worldRaw.unlockedWaypoints.length; wi++) {
        var wId = worldRaw.unlockedWaypoints[wi];
        if (typeof wId === 'string') wpSet[wId] = true;
      }
    }
    var unlockedWaypoints = Object.keys(wpSet);

    var validChests = {};
    for (var ci = 0; ci < TK.CFG.CHESTS.length; ci++) validChests[TK.CFG.CHESTS[ci].id] = true;
    var openedChests = [];
    if (Array.isArray(worldRaw.openedChests)) {
      var seenC = {};
      for (var cj = 0; cj < worldRaw.openedChests.length; cj++) {
        var cid = worldRaw.openedChests[cj];
        if (validChests[cid] && !seenC[cid]) {
          seenC[cid] = true;
          openedChests.push(cid);
        }
      }
    }

    var validMB = { mb_bamboo: true, mb_ice: true, mb_fire: true };
    var defeatedMiniBosses = [];
    if (Array.isArray(worldRaw.defeatedMiniBosses)) {
      var seenM = {};
      for (var mj = 0; mj < worldRaw.defeatedMiniBosses.length; mj++) {
        var mid = worldRaw.defeatedMiniBosses[mj];
        if (validMB[mid] && !seenM[mid]) {
          seenM[mid] = true;
          defeatedMiniBosses.push(mid);
        }
      }
    }

    var fogLen = TK.CFG.FOG_COLS * TK.CFG.FOG_ROWS;
    var fogArr = SaveManager.decodeFogBitset(worldRaw.fogB64, fogLen);
    var fogB64 = SaveManager.encodeFogBitset(fogArr);

    var prefsRaw = (raw.prefs && typeof raw.prefs === 'object') ? raw.prefs : {};

    return {
      v: TK.CFG.SAVE_VERSION,
      savedAt: clampNum(raw.savedAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
      elapsed: clampNum(raw.elapsed, 0, 1e8, 0),
      dayTime: ((clampNum(raw.dayTime, 0, 1000, TK.CFG.INITIAL_DAY_TIME) % 1) + 1) % 1,
      player: {
        x: clampNum(raw.player.x, 32, TK.CFG.WORLD_W - 32, TK.CFG.SPAWN.x),
        y: clampNum(raw.player.y, 32, TK.CFG.WORLD_H - 32, TK.CFG.SPAWN.y),
        safeX: clampNum(raw.player.safeX, 32, TK.CFG.WORLD_W - 32, TK.CFG.SPAWN.x),
        safeY: clampNum(raw.player.safeY, 32, TK.CFG.WORLD_H - 32, TK.CFG.SPAWN.y),
        facing: facing,
        hp: clampNum(raw.player.hp, 1, 99999, TK.CFG.BASE_MAX_HP),
        qi: clampNum(raw.player.qi, 0, 99999, TK.CFG.BASE_MAX_QI),
        rage: clampNum(raw.player.rage, 0, TK.CFG.MAX_RAGE, 0),
        pills: Math.floor(clampNum(raw.player.pills, 0, TK.CFG.MAX_PILLS, TK.CFG.MAX_PILLS)),
        tuvi: Math.floor(clampNum(raw.player.tuvi, 0, 1e9, 0)),
        totalTuviEarned: Math.floor(clampNum(raw.player.totalTuviEarned, 0, 1e9, 0)),
        kills: Math.floor(clampNum(raw.player.kills, 0, 1e7, 0)),
        realm: computedRealm,
        upgrades: upgrades
      },
      world: {
        openedChests: openedChests,
        unlockedWaypoints: unlockedWaypoints,
        defeatedMiniBosses: defeatedMiniBosses,
        finalBossDefeated: !!worldRaw.finalBossDefeated,
        fogCols: TK.CFG.FOG_COLS,
        fogRows: TK.CFG.FOG_ROWS,
        fogB64: fogB64
      },
      prefs: {
        muted: !!prefsRaw.muted,
        bgmMuted: !!prefsRaw.bgmMuted
      }
    };
  }

  SaveManager.prototype.load = function () {
    if (!this._avail) return null;
    try {
      var str = window.localStorage.getItem(TK.CFG.SAVE_KEY);
      if (!str) return null;
      var parsed = JSON.parse(str);
      return sanitizeSave(parsed);
    } catch (e) {
      return null;
    }
  };

  SaveManager.prototype.hasValidSave = function () {
    return this.load() !== null;
  };

  SaveManager.prototype.getSaveSummary = function () {
    var data = this.load();
    if (!data) return null;
    var realmObj = TK.CFG.REALMS[data.player.realm] || TK.CFG.REALMS[0];
    return {
      savedAt: data.savedAt,
      elapsed: data.elapsed,
      realm: data.player.realm,
      realmName: realmObj.name,
      tuvi: data.player.tuvi,
      waypointsCount: data.world.unlockedWaypoints.length,
      chestsCount: data.world.openedChests.length,
      miniBossesCount: data.world.defeatedMiniBosses.length,
      finalBossDefeated: data.world.finalBossDefeated
    };
  };

  SaveManager.prototype.save = function (snapshotObj) {
    if (!this._avail) return { ok: false, savedAt: 0, error: 'Storage unavailable' };
    try {
      var clean = sanitizeSave(snapshotObj);
      if (!clean) return { ok: false, savedAt: 0, error: 'Invalid save schema' };
      clean.savedAt = Date.now();
      window.localStorage.setItem(TK.CFG.SAVE_KEY, JSON.stringify(clean));
      return { ok: true, savedAt: clean.savedAt };
    } catch (e) {
      return { ok: false, savedAt: 0, error: String(e && e.message || e) };
    }
  };

  SaveManager.prototype.clearSave = function () {
    if (!this._avail) return;
    try {
      window.localStorage.removeItem(TK.CFG.SAVE_KEY);
    } catch (e) {}
  };

  SaveManager.prototype.loadPrefs = function () {
    var def = { muted: false, bgmMuted: false };
    if (!this._avail) return def;
    try {
      var s = window.localStorage.getItem(TK.CFG.PREFS_KEY);
      if (!s) return def;
      var p = JSON.parse(s);
      return { muted: !!(p && p.muted), bgmMuted: !!(p && p.bgmMuted) };
    } catch (e) {
      return def;
    }
  };

  SaveManager.prototype.savePrefs = function (prefs) {
    if (!this._avail || !prefs) return;
    try {
      window.localStorage.setItem(TK.CFG.PREFS_KEY, JSON.stringify({
        muted: !!prefs.muted,
        bgmMuted: !!prefs.bgmMuted
      }));
    } catch (e) {}
  };

  TK.SaveManager = SaveManager;
})(window.TK = window.TK || {});
