(function (TK) {
  'use strict';

  function cmpSortY(a, b) { return a.sortY - b.sortY; }

  function Game() {
    this.canvas = document.getElementById('game-canvas');
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.ctx.imageSmoothingEnabled = false;

    this.viewW = 480;
    this.viewH = 270;
    this.pixelScale = 2;
    this.hdScale = 2;
    this.dpr = 1;

    this.audio = new TK.AudioEngine();
    this.audio.bindAutoUnlock();
    this.saveMgr = new TK.SaveManager();

    TK.Sprites.init(0);
    this.sprites = TK.Sprites;
    this.world = new TK.World(this.sprites);
    this.vfx = new TK.VFXSystem();
    this.player = new TK.Player(TK.CFG.SPAWN.x, TK.CFG.SPAWN.y);
    this.input = new TK.InputManager(this);
    this.ui = new TK.UIController(this);

    this.mode = 'title'; // 'title' | 'playing' | 'potential' | 'worldmap' | 'victory' | 'defeat'
    this.time = 0;
    this.elapsed = 0;
    this.hitstopTimer = 0;
    this.shakeMag = 0;
    this.shakeTimer = 0;
    this.camX = TK.CFG.SPAWN.x - 240;
    this.camY = TK.CFG.SPAWN.y - 135;

    this.enemies = [];
    this.miniBosses = [];
    this.finalBoss = null;
    this.allBosses = [];
    this._targetsBuf = [];
    this._warmCounter = 0;
    this.chests = [];
    this.projectiles = [];
    this.orbs = [];
    this.renderList = [];

    this._autosaveTimer = 0;
    this._saveDirty = false;
    this.lastTime = 0;

    // Apply saved audio prefs
    var prefs = this.saveMgr.loadPrefs();
    this.audio.setMuted(prefs.muted);
    this.audio.setBgmMuted(prefs.bgmMuted);
    this.ui.syncAudioButtons();

    this._initEntities();
    this.resize();
    this.ui.refreshTitleSave(this.saveMgr.getSaveSummary());
    this.ui.setScreen('title');

    var self = this;
    window.addEventListener('resize', function () {
      self.resize();
      self.input.checkOrientation();
      self.input.refreshLayout();
    });

    var flushSave = function () {
      if (self.mode !== 'title') self.saveNow();
    };
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) flushSave();
    });
    window.addEventListener('pagehide', flushSave);
    window.addEventListener('beforeunload', flushSave);

    function frame(ts) {
      if (!self.lastTime) self.lastTime = ts;
      var dt = Math.min(0.05, Math.max(0, (ts - self.lastTime) / 1000));
      self.lastTime = ts;
      self.tick(dt);
      self.render();
      window.requestAnimationFrame(frame);
    }
    window.requestAnimationFrame(frame);
  }

  Game.prototype.resize = function () {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var cssW = window.innerWidth || 1280;
    var cssH = window.innerHeight || 720;
    var targetW = cssW <= 960 ? 440 : 480;
    var scale = Math.max(1, Math.round((cssW * dpr) / targetW));
    var viewW = Math.max(320, Math.round((cssW * dpr) / scale));
    var viewH = Math.max(180, Math.round((cssH * dpr) / scale));
    var hdScale = 2;
    var bufW = viewW * hdScale;
    var bufH = viewH * hdScale;

    this.dpr = dpr;
    this.pixelScale = scale;
    this.hdScale = hdScale;
    this.viewW = viewW;
    this.viewH = viewH;

    if (this.canvas.width !== bufW || this.canvas.height !== bufH) {
      this.canvas.width = bufW;
      this.canvas.height = bufH;
      this.ctx.imageSmoothingEnabled = false;
    }
    if (this.vfx) this.vfx.setViewport(viewW, viewH);
    if (this.input) this.input.refreshLayout();
  };

  Game.prototype._initEntities = function () {
    var i;
    this.world.reset();
    this.vfx.reset();
    this.player.reset(TK.CFG.SPAWN.x, TK.CFG.SPAWN.y);

    this.enemies = [];
    for (i = 0; i < TK.CFG.ENEMY_SPAWNS.length; i++) {
      this.enemies.push(new TK.Enemy(TK.CFG.ENEMY_SPAWNS[i], i));
    }

    this.miniBosses = [];
    for (i = 0; i < TK.CFG.MINIBOSSES.length; i++) {
      this.miniBosses.push(new TK.MiniBoss(TK.CFG.MINIBOSSES[i]));
    }

    this.finalBoss = new TK.FinalBoss(TK.CFG.FINAL_BOSS);
    this.allBosses = this.miniBosses.concat([this.finalBoss]);

    this.chests = [];
    for (i = 0; i < TK.CFG.CHESTS.length; i++) {
      this.chests.push(new TK.Chest(TK.CFG.CHESTS[i]));
    }

    this.projectiles = [];
    this.orbs = [];
    this.elapsed = 0;
    this.hitstopTimer = 0;
    this.shakeMag = 0;
    this.shakeTimer = 0;
    this.camX = this.player.x - this.viewW * 0.5;
    this.camY = this.player.y - this.viewH * 0.5;
  };

  Game.prototype.startOrContinueFromTitle = function () {
    if (this.saveMgr.hasValidSave()) {
      this.continueGame();
    } else {
      this.newGame();
    }
  };

  Game.prototype.newGame = function () {
    this.saveMgr.clearSave();
    this._initEntities();
    this.mode = 'playing';
    this.ui.setScreen('playing');
    this.ui.showToast('Bấm [Space] / [Shift] để Ngự Kiếm Phi Hành!', 2.4);
    this.saveNow();
  };

  Game.prototype.continueGame = function () {
    var data = this.saveMgr.load();
    if (!data) {
      this.newGame();
      return;
    }
    this._initEntities();
    this.elapsed = data.elapsed || 0;
    this.world.setDayTime(data.dayTime);
    this.world.deserializeState(data.world);
    this.player.deserializeState(data.player, this.world);

    var i;
    var openedSet = {};
    for (i = 0; i < data.world.openedChests.length; i++) openedSet[data.world.openedChests[i]] = true;
    for (i = 0; i < this.chests.length; i++) {
      if (openedSet[this.chests[i].id]) this.chests[i].opened = true;
    }

    var mbSet = {};
    for (i = 0; i < data.world.defeatedMiniBosses.length; i++) mbSet[data.world.defeatedMiniBosses[i]] = true;
    for (i = 0; i < this.miniBosses.length; i++) {
      if (mbSet[this.miniBosses[i].id]) this.miniBosses[i].alive = false;
    }

    if (data.world.finalBossDefeated && this.finalBoss) {
      this.finalBoss.alive = false;
      this.finalBoss.active = false;
    }

    // Never resume inside sealed boss lock
    this.world.setBossGateLocked(false);

    this.camX = this.player.x - this.viewW * 0.5;
    this.camY = this.player.y - this.viewH * 0.5;
    this.mode = 'playing';
    this.ui.setScreen('playing');
    this.ui.showToast('Chào mừng trở lại Thanh Vân Đại Lục!', 1.8);
  };

  Game.prototype.savePrefs = function () {
    this.saveMgr.savePrefs({
      muted: this.audio.isMuted(),
      bgmMuted: this.audio.isBgmMuted()
    });
  };

  Game.prototype.scheduleSave = function () {
    this._saveDirty = true;
  };

  Game.prototype.saveNow = function () {
    var wData = this.world.serializeState();
    var openedChests = [];
    var i;
    for (i = 0; i < this.chests.length; i++) {
      if (this.chests[i].opened) openedChests.push(this.chests[i].id);
    }
    var defeatedMB = [];
    for (i = 0; i < this.miniBosses.length; i++) {
      if (!this.miniBosses[i].alive) defeatedMB.push(this.miniBosses[i].id);
    }

    var snap = {
      v: TK.CFG.SAVE_VERSION,
      savedAt: Date.now(),
      elapsed: Math.round(this.elapsed * 10) / 10,
      dayTime: this.world.dayTime,
      player: this.player.serializeState(),
      world: {
        openedChests: openedChests,
        unlockedWaypoints: wData.unlockedWaypoints,
        defeatedMiniBosses: defeatedMB,
        finalBossDefeated: this.finalBoss ? !this.finalBoss.alive : false,
        fogCols: wData.fogCols,
        fogRows: wData.fogRows,
        fogB64: wData.fogB64
      },
      prefs: {
        muted: this.audio.isMuted(),
        bgmMuted: this.audio.isBgmMuted()
      }
    };
    this._saveDirty = false;
    return this.saveMgr.save(snap);
  };

  Game.prototype.toggleModal = function (which) {
    if (this.mode === 'title' || this.mode === 'victory' || this.mode === 'defeat') return;
    var next = which;
    if (!next || this.mode === next) {
      this.mode = 'playing';
      this.ui.setScreen('playing');
    } else {
      this.mode = next;
      this.input.keys = {};
      this.audio.setFlyingHum(false, false);
      if (next === 'worldmap') this.audio.mapToggle();
      this.ui.setScreen(next);
    }
  };

  Game.prototype.toggleFullscreen = function () {
    try {
      if (!document.fullscreenElement) {
        if (document.documentElement.requestFullscreen) {
          document.documentElement.requestFullscreen().catch(function () {});
        }
      } else if (document.exitFullscreen) {
        document.exitFullscreen().catch(function () {});
      }
    } catch (e) {}
  };

  Game.prototype.upgradeBranch = function (branch) {
    if (this.player.applyUpgrade(branch, this)) {
      this.audio.upgrade();
      this.ui.renderPotentialModal(this.player);
      this.ui.update(0, this.player, null, null, this.world, this.chests, this.miniBosses.concat([this.finalBoss]));
      this.saveNow();
    }
  };

  Game.prototype.fastTravelTo = function (waypointId) {
    if (!this.world.canFastTravel()) {
      this.ui.showToast('Không thể Truyền Tống khi đang giao chiến Boss!', 1.5);
      return false;
    }
    var wp = this.world.getWaypointById(waypointId);
    if (!wp || !wp.unlocked) return false;
    this.player.isFlying = false;
    this.player.flyZ = 0;
    this.player.x = wp.x;
    this.player.y = wp.y + 24;
    this.player.safeX = this.player.x;
    this.player.safeY = this.player.y;
    this.player.qi = this.player.maxQi;
    this.player.qiDepleted = false;
    this.player.refillPills(this);

    this.camX = this.player.x - this.viewW * 0.5;
    this.camY = this.player.y - this.viewH * 0.5;
    this.mode = 'playing';
    this.ui.setScreen('playing');
    this.audio.teleport();
    this.vfx.emitTeleportBeam(this.player.x, this.player.y);
    this.ui.showToast('Truyền Tống tới ' + wp.name + '!', 1.6);
    this.saveNow();
    return true;
  };

  Game.prototype.triggerInteract = function () {
    var near = this.world.getNearestInteractable(this.player.x, this.player.y, TK.CFG.INTERACT_RADIUS, this.chests);
    if (!near) return false;
    if (near.type === 'chest') {
      return near.target.open(this.player, this);
    }
    if (near.type === 'waypoint') {
      if (!near.target.unlocked) {
        this.world.unlockWaypoint(near.target.id, this);
      } else {
        this.toggleModal('worldmap');
      }
      return true;
    }
    return false;
  };

  Game.prototype.getAllCombatTargets = function () {
    var list = this._targetsBuf;
    list.length = 0;
    var i;
    for (i = 0; i < this.enemies.length; i++) if (this.enemies[i].alive) list.push(this.enemies[i]);
    for (i = 0; i < this.miniBosses.length; i++) if (this.miniBosses[i].alive) list.push(this.miniBosses[i]);
    if (this.finalBoss && this.finalBoss.alive && this.finalBoss.active) list.push(this.finalBoss);
    return list;
  };

  Game.prototype.triggerHitstop = function (dur) {
    this.hitstopTimer = Math.max(this.hitstopTimer, dur);
  };

  Game.prototype.addShake = function (mag, dur) {
    this.shakeMag = Math.max(this.shakeMag, mag);
    this.shakeTimer = Math.max(this.shakeTimer, dur);
  };

  Game.prototype.spawnProjectile = function (proj) {
    if (this.projectiles.length >= 70) this.projectiles.shift();
    this.projectiles.push(proj);
  };

  Game.prototype.resolvePlayerMeleeHit = function (px, py, aimAngle, comboStep, hitSet) {
    var dmg = this.player.getCurrentDamage(comboStep);
    var isCrit = comboStep === 3 || this.player.isTransformed();
    var reach = comboStep === 3 ? 48 : 42;
    var targets = this.getAllCombatTargets();
    var hitAny = false;

    for (var i = 0; i < targets.length; i++) {
      var t = targets[i];
      if (hitSet[t.id]) continue;
      var d = TK.dist(px, py, t.x, t.y);
      if (d <= reach + (t.radius || 10)) {
        var angToT = TK.angleTo(px, py, t.x, t.y);
        if (d < 20 || Math.abs(TK.angleDiff(aimAngle, angToT)) <= 1.25) {
          hitSet[t.id] = true;
          t.takeDamage(dmg, Math.cos(angToT), Math.sin(angToT), isCrit, this);
          hitAny = true;
        }
      }
    }

    if (hitAny) {
      this.audio.hit(isCrit, comboStep === 3);
      this.triggerHitstop(isCrit ? TK.CFG.HITSTOP_HEAVY : TK.CFG.HITSTOP_LIGHT);
      this.addShake(isCrit ? 4 : 2.2, 0.14);
      if (!this.player.isTransformed()) {
        this.player.rage = Math.min(TK.CFG.MAX_RAGE, this.player.rage + (comboStep === 3 ? 18 : 13));
      }
    }
  };

  Game.prototype.onEnemyKilled = function (enemy, orbCount, totalTuvi) {
    this.player.kills += 1;
    if (!this.player.isTransformed()) {
      this.player.rage = Math.min(TK.CFG.MAX_RAGE, this.player.rage + 12);
    }
    this.addShake(3.2, 0.16);
    this.vfx.emitSparks(enemy.x, enemy.y - 12, enemy.spark || '#ff8aa1', 16, 150);

    var per = Math.floor(totalTuvi / orbCount);
    var rem = totalTuvi - per * orbCount;
    for (var i = 0; i < orbCount; i++) {
      this.orbs.push(new TK.TuViOrb(enemy.x, enemy.y, per + (i === 0 ? rem : 0)));
    }
    this.scheduleSave();
  };

  Game.prototype.onMiniBossDefeated = function (mb) {
    this.player.kills += 1;
    this.player.tuvi += mb.tuviValue;
    this.player.totalTuviEarned += mb.tuviValue;
    this.audio.chest();
    this.vfx.emitTransformBurst(mb.x, mb.y);
    this.ui.showToast('Hạ gục ' + mb.name + ' (+' + mb.tuviValue + ' Tu Vi)!', 2.4);
    this.saveNow();
  };

  Game.prototype.onFinalBossDefeated = function (boss) {
    this.player.kills += 1;
    this.player.tuvi += boss.tuviValue;
    this.player.totalTuviEarned += boss.tuviValue;
    this.projectiles = [];
    this.world.setBossGateLocked(false);
    this.audio.setFlyingHum(false, false);
    this.audio.victory();
    this.triggerHitstop(0.14);
    this.addShake(8, 0.45);
    this.vfx.emitTransformBurst(boss.x, boss.y);
    this.saveNow();

    this.mode = 'victory';
    this.ui.showResult(true, {
      elapsed: this.elapsed,
      kills: this.player.kills,
      tuviEarned: this.player.totalTuviEarned,
      realmName: this.player.getRealmInfo().name,
      exploredPct: this.world.getExploredPercent()
    });
  };

  Game.prototype.onPlayerDefeat = function () {
    this.world.setBossGateLocked(false);
    this.audio.setFlyingHum(false, false);
    this.audio.defeat();
    this.saveNow();
    this.mode = 'defeat';
    this.ui.showResult(false, {
      elapsed: this.elapsed,
      kills: this.player.kills,
      tuviEarned: this.player.totalTuviEarned,
      realmName: this.player.getRealmInfo().name,
      exploredPct: this.world.getExploredPercent()
    });
  };

  Game.prototype.keepExploringAfterVictory = function () {
    this.mode = 'playing';
    this.ui.setScreen('playing');
    this.ui.showToast('Tiếp tục du ngoạn Thanh Vân Đại Lục!', 1.8);
  };

  Game.prototype.respawnAtWaypoint = function () {
    // Respawn at nearest unlocked waypoint, preserving upgrades/realms/chests/waypoints!
    var wp = this.world.waypoints[0];
    var bestD = Infinity;
    for (var i = 0; i < this.world.waypoints.length; i++) {
      var w = this.world.waypoints[i];
      if (!w.unlocked) continue;
      var d = TK.dist(this.player.x, this.player.y, w.x, w.y);
      if (d < bestD) { bestD = d; wp = w; }
    }
    this.player.dead = false;
    this.player.hp = this.player.maxHp;
    this.player.qi = this.player.maxQi;
    this.player.qiDepleted = false;
    this.player.exhaustTimer = 0;
    this.player.transformTimer = 0;
    this.player.pills = TK.CFG.MAX_PILLS;
    this.player.x = wp.x;
    this.player.y = wp.y + 24;
    this.player.safeX = this.player.x;
    this.player.safeY = this.player.y;

    this.world.setBossGateLocked(false);
    if (this.finalBoss && this.finalBoss.alive) {
      this.finalBoss.active = false;
      this.finalBoss.hp = this.finalBoss.maxHp;
      this.finalBoss.x = TK.CFG.FINAL_BOSS.x;
      this.finalBoss.y = TK.CFG.FINAL_BOSS.y;
      this.finalBoss.state = 'idle';
      this.finalBoss.currentSkillLabel = '';
    }
    this.projectiles = [];
    this.camX = this.player.x - this.viewW * 0.5;
    this.camY = this.player.y - this.viewH * 0.5;
    this.mode = 'playing';
    this.ui.setScreen('playing');
    this.vfx.emitTeleportBeam(this.player.x, this.player.y);
    this.saveNow();
  };

  Game.prototype.tick = function (dt) {
    this.time += dt;
    if (this.sprites.warmStep && (this.mode === 'title' || (this.mode === 'playing' && !this.player._moving && this.player.attackTimer <= 0 && this.projectiles.length === 0))) {
      if ((this._warmCounter++ & 3) === 0) this.sprites.warmStep();
    }

    if (this.mode === 'title') {
      // Gently orbit camera around Thanh Vân Trấn for live animated pixel backdrop
      this.camX = TK.CFG.SPAWN.x - this.viewW * 0.5 - 20 + Math.sin(this.time * 0.22) * 45;
      this.camY = TK.CFG.SPAWN.y - 165 - this.viewH * 0.5 + Math.cos(this.time * 0.18) * 18;
      this.vfx.update(dt, this.viewW, this.viewH, 'town');
      return;
    }

    if (this.input.portraitBlocked || this.mode !== 'playing') {
      if (this.mode === 'potential' && !this.input.portraitBlocked && this.ui.tickPotentialPreview) {
        this.ui.tickPotentialPreview(dt, this.player);
      }
      return;
    }

    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      if (this.shakeTimer <= 0) this.shakeMag = 0;
    }

    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= dt;
      return;
    }

    this.elapsed += dt;

    var moveInput = this.input.updateMoveAxes();
    this.player.update(dt, moveInput, this.world, this);
    if (this.input.atkHeld && this.player.attackTimer <= 0.04 && this.player.dashTimer <= 0) {
      this.player.startAttack(this, this.input.getSoftAimAngle(TK.CFG.SOFT_AIM_RANGE));
    }
    this.world.update(dt, this.player, this);

    var curBiome = this.world.getBiomeAt(this.player.x, this.player.y);
    this.vfx.update(dt, this.viewW, this.viewH, curBiome);

    // Boss Plaza entrance trigger
    var bp = TK.CFG.BOSS_PLAZA;
    if (this.finalBoss && this.finalBoss.alive && !this.finalBoss.active) {
      if (this.player.x >= bp.triggerMinX && this.player.x <= bp.triggerMaxX && this.player.y >= bp.triggerY) {
        this.world.setBossGateLocked(true);
        this.finalBoss.activate(this);
      }
    }

    var i;
    for (i = 0; i < this.enemies.length; i++) {
      this.enemies[i].update(dt, this.player, this.world, this);
    }
    for (i = 0; i < this.miniBosses.length; i++) {
      this.miniBosses[i].update(dt, this.player, this.world, this);
    }
    if (this.finalBoss && this.finalBoss.alive) {
      this.finalBoss.update(dt, this.player, this.world, this);
    }

    // Projectiles
    for (i = this.projectiles.length - 1; i >= 0; i--) {
      var pr = this.projectiles[i];
      pr.update(dt, this.world, this);
      if (!pr.alive) {
        this.projectiles.splice(i, 1);
        continue;
      }
      if (pr.fromPlayer) {
        var targets = this.getAllCombatTargets();
        var hitW = false;
        for (var ti = 0; ti < targets.length; ti++) {
          var tg = targets[ti];
          if (pr.hitSet[tg.id]) continue;
          if (TK.dist(pr.x, pr.y, tg.x, tg.y) <= pr.radius + (tg.radius || 12)) {
            pr.hitSet[tg.id] = true;
            tg.takeDamage(pr.dmg, Math.cos(pr.angle), Math.sin(pr.angle), true, this);
            hitW = true;
          }
        }
        if (hitW) {
          this.audio.hit(true, false);
          if (!this.player.isTransformed()) this.player.rage = Math.min(TK.CFG.MAX_RAGE, this.player.rage + 7);
        }
      } else if (pr.kind !== 'skySword') {
        if (pr.lowGround && this.player.flyZ >= 12) continue; // Ngự Kiếm flies over low ground waves!
        if (TK.dist(pr.x, pr.y, this.player.x, this.player.y) <= pr.radius + this.player.radius) {
          if (this.player.takeDamage(pr.dmg, Math.cos(pr.angle), Math.sin(pr.angle), this, this.world)) {
            pr.alive = false;
            this.projectiles.splice(i, 1);
          }
        }
      }
    }

    // Orbs
    for (i = this.orbs.length - 1; i >= 0; i--) {
      this.orbs[i].update(dt, this.player, this);
      if (!this.orbs[i].alive) this.orbs.splice(i, 1);
    }

    // Active boss for HUD
    var activeBoss = null;
    if (this.finalBoss && this.finalBoss.alive && this.finalBoss.active) {
      activeBoss = this.finalBoss;
    } else {
      for (i = 0; i < this.miniBosses.length; i++) {
        if (this.miniBosses[i].alive && this.miniBosses[i].active) {
          activeBoss = this.miniBosses[i];
          break;
        }
      }
    }

    this.audio.setBiome(curBiome, !!activeBoss);
    this.audio.updateBgm(dt, true);

    // Smooth camera clamped cleanly to world
    var targetCamX = Math.max(0, Math.min(this.world.width - this.viewW, this.player.x - this.viewW * 0.5));
    var targetCamY = Math.max(0, Math.min(this.world.height - this.viewH, this.player.y - this.viewH * 0.5));
    var camLerp = 1 - Math.exp(-15 * dt);
    this.camX += (targetCamX - this.camX) * camLerp;
    this.camY += (targetCamY - this.camY) * camLerp;

    var near = this.world.getNearestInteractable(this.player.x, this.player.y, TK.CFG.INTERACT_RADIUS, this.chests);
    this.ui.update(dt, this.player, activeBoss, near, this.world, this.chests, this.allBosses);

    // Periodic autosave
    this._autosaveTimer += dt;
    if (this._autosaveTimer >= TK.CFG.AUTOSAVE_INTERVAL_SEC || (this._saveDirty && this._autosaveTimer >= 3.0)) {
      this._autosaveTimer = 0;
      this.saveNow();
    }
  };

  Game.prototype.render = function () {
    var ctx = this.ctx;
    var hdScale = this.hdScale || 1;
    ctx.setTransform(hdScale, 0, 0, hdScale, 0, 0);
    ctx.imageSmoothingEnabled = false;

    var sx = 0, sy = 0;
    if (this.shakeTimer > 0 && this.shakeMag > 0) {
      sx = Math.round((Math.random() - 0.5) * 2 * this.shakeMag);
      sy = Math.round((Math.random() - 0.5) * 2 * this.shakeMag);
    }
    var rCamX = Math.round(this.camX) + sx;
    var rCamY = Math.round(this.camY) + sy;
    var vx0 = rCamX, vy0 = rCamY, vx1 = rCamX + this.viewW, vy1 = rCamY + this.viewH;

    // L0: Terrain chunks + frustum animated liquid shimmer
    this.world.drawTerrain(ctx, rCamX, rCamY, this.viewW, this.viewH, this.time);

    // L1: Ground overlays + telegraphs
    this.world.drawGroundOverlays(ctx, rCamX, rCamY, this.viewW, this.viewH, this.time);
    var i, e, mb;
    for (i = 0; i < this.enemies.length; i++) {
      e = this.enemies[i];
      if (e.alive && e.active && e.x >= vx0 - 160 && e.x <= vx1 + 160 && e.y >= vy0 - 160 && e.y <= vy1 + 160) {
        e.drawTelegraph(ctx, rCamX, rCamY);
      }
    }
    for (i = 0; i < this.miniBosses.length; i++) {
      mb = this.miniBosses[i];
      if (mb.alive && mb.x >= vx0 - 160 && mb.x <= vx1 + 160 && mb.y >= vy0 - 160 && mb.y <= vy1 + 160) {
        mb.drawTelegraph(ctx, rCamX, rCamY);
      }
    }
    if (this.finalBoss && this.finalBoss.alive && (this.finalBoss.active || (this.finalBoss.x >= vx0 - 160 && this.finalBoss.x <= vx1 + 160 && this.finalBoss.y >= vy0 - 160 && this.finalBoss.y <= vy1 + 160))) {
      this.finalBoss.drawTelegraph(ctx, rCamX, rCamY);
    }

    // L2: Ground shadows + afterimages
    if (this.mode !== 'title' && !this.player.dead) {
      this.sprites.drawShadow(ctx, 'player', this.player.x - rCamX, this.player.y - rCamY, this.player.isFlying ? 0.72 : 1);
    }
    for (i = 0; i < this.enemies.length; i++) {
      e = this.enemies[i];
      if (e.alive && e.active && e.x >= vx0 - 64 && e.x <= vx1 + 64 && e.y >= vy0 - 64 && e.y <= vy1 + 64) {
        this.sprites.drawShadow(ctx, 'player', e.x - rCamX, e.y - rCamY, 1);
      }
    }
    for (i = 0; i < this.miniBosses.length; i++) {
      mb = this.miniBosses[i];
      if (mb.alive && mb.x >= vx0 - 96 && mb.x <= vx1 + 96 && mb.y >= vy0 - 96 && mb.y <= vy1 + 96) {
        this.sprites.drawShadow(ctx, 'miniboss', mb.x - rCamX, mb.y - rCamY, 1);
      }
    }
    if (this.finalBoss && this.finalBoss.alive && this.finalBoss.x >= vx0 - 120 && this.finalBoss.x <= vx1 + 120 && this.finalBoss.y >= vy0 - 120 && this.finalBoss.y <= vy1 + 120) {
      this.sprites.drawShadow(ctx, 'boss', this.finalBoss.x - rCamX, this.finalBoss.y - rCamY, 1);
    }
    this.vfx.drawAfterimages(ctx, rCamX, rCamY);

    // L3: Y-sorted Props, Buildings, Chests, Orbs, Enemies, Bosses, Player & Projectiles
    this.renderList.length = 0;
    this.world.collectYSorted(this.renderList, rCamX, rCamY, this.viewW, this.viewH, this.time);
    for (i = 0; i < this.chests.length; i++) {
      var ch = this.chests[i];
      if (ch.x >= vx0 - 64 && ch.x <= vx1 + 64 && ch.y >= vy0 - 64 && ch.y <= vy1 + 64) {
        ch.collectYSorted(this.renderList);
      }
    }
    if (this.mode !== 'title') {
      for (i = 0; i < this.orbs.length; i++) {
        var o = this.orbs[i];
        if (o.alive && o.x >= vx0 - 48 && o.x <= vx1 + 48 && o.y >= vy0 - 48 && o.y <= vy1 + 48) {
          o.collectYSorted(this.renderList);
        }
      }
      for (i = 0; i < this.enemies.length; i++) {
        e = this.enemies[i];
        if (e.alive && e.active && e.x >= vx0 - 64 && e.x <= vx1 + 64 && e.y >= vy0 - 64 && e.y <= vy1 + 64) {
          e.collectYSorted(this.renderList);
        }
      }
      for (i = 0; i < this.miniBosses.length; i++) {
        mb = this.miniBosses[i];
        if (mb.alive && mb.x >= vx0 - 96 && mb.x <= vx1 + 96 && mb.y >= vy0 - 96 && mb.y <= vy1 + 96) {
          mb.collectYSorted(this.renderList);
        }
      }
      if (this.finalBoss && this.finalBoss.alive && this.finalBoss.x >= vx0 - 120 && this.finalBoss.x <= vx1 + 120 && this.finalBoss.y >= vy0 - 120 && this.finalBoss.y <= vy1 + 120) {
        this.finalBoss.collectYSorted(this.renderList);
      }
      this.player.collectYSorted(this.renderList, this.sprites);
      for (i = 0; i < this.projectiles.length; i++) {
        var pr = this.projectiles[i];
        if (pr.alive && pr.x >= vx0 - 64 && pr.x <= vx1 + 64 && pr.y >= vy0 - 64 && pr.y <= vy1 + 64) {
          pr.collectYSorted(this.renderList);
        }
      }
    }

    this.renderList.sort(cmpSortY);
    for (i = 0; i < this.renderList.length; i++) {
      this._drawYSortedEntry(ctx, this.renderList[i], rCamX, rCamY);
    }

    // L4: World VFX (slash arcs, particles, floating damage numbers)
    this.vfx.drawWorld(ctx, rCamX, rCamY);

    // L5: Biome Weather + Day/Night Lighting + Screen Flash
    var curB = this.mode === 'title' ? 'town' : this.world.getBiomeAt(this.player.x, this.player.y);
    this.vfx.drawWeather(ctx, this.viewW, this.viewH, curB);
    this.world.drawDayNightLighting(ctx, rCamX, rCamY, this.viewW, this.viewH, this.mode === 'title' ? null : this.player, this.time);
    this.vfx.drawScreenOverlay(ctx, this.viewW, this.viewH);
  };

  Game.prototype._drawYSortedEntry = function (ctx, entry, camX, camY) {
    var t = entry.type;
    var ref = entry.ref;
    if (t === 'prop') {
      this.sprites.drawProp(ctx, entry.propId, entry.x - camX, entry.y - camY, entry.frame, 1);
    } else if (t === 'player') {
      var pOpts = {
        dir: ref.facing,
        anim: entry.anim,
        frame: entry.frame,
        realm: ref.realmIdx,
        branch: ref.dominantBranch,
        transformed: ref.isTransformed(),
        exhausted: ref.isExhausted(),
        tint: entry.tint,
        alpha: entry.alpha,
        flyLiftY: ref.flyZ,
        time: ref.animTimer
      };
      this.sprites.drawPlayerAuraBack(ctx, ref.x - camX, ref.y - camY, pOpts);
      this.sprites.drawPlayer(ctx, ref.x - camX, ref.y - camY, pOpts);
      this.sprites.drawPlayerAuraFront(ctx, ref.x - camX, ref.y - camY, pOpts);
      if (ref.isExhausted()) {
        this.sprites.drawIcon(ctx, 'exhaust', ref.x - camX, ref.y - ref.flyZ - 52 - camY + Math.round(Math.sin(ref.animTimer * 9) * 2), 0, 1);
      }
    } else if (t === 'enemy') {
      this.sprites.drawEnemy(ctx, ref.typeId, ref.x - camX, ref.y - camY, {
        dir: ref.facing,
        anim: entry.anim,
        frame: entry.frame,
        tint: entry.tint,
        alpha: 1
      });
      if (ref.state === 'windup') {
        this.sprites.drawIcon(ctx, 'alert', ref.x - camX, ref.y - 38 - camY, 0, 1);
      }
      if (ref.hp < ref.maxHp) {
        var bx = Math.round(ref.x - 10 - camX);
        var by = Math.round(ref.y - 34 - camY);
        ctx.fillStyle = '#0c0812';
        ctx.fillRect(bx, by, 20, 3);
        ctx.fillStyle = ref.spark || '#ff4769';
        ctx.fillRect(bx + 1, by + 1, Math.max(1, Math.round(18 * (ref.hp / ref.maxHp))), 1);
      }
    } else if (t === 'miniboss') {
      this.sprites.drawMiniBoss(ctx, ref.id, ref.x - camX, ref.y - camY, {
        dir: ref.facing,
        anim: entry.anim,
        frame: entry.frame,
        tint: entry.tint,
        alpha: 1
      });
    } else if (t === 'boss') {
      this.sprites.drawBoss(ctx, ref.x - camX, ref.y - camY, {
        dir: ref.facing,
        anim: entry.anim,
        frame: entry.frame,
        tint: entry.tint,
        alpha: 1
      });
    } else if (t === 'proj') {
      var drawY = ref.y - (ref.fromPlayer ? 12 : (ref.kind === 'skySword' ? 0 : 12));
      this.sprites.drawProjectile(ctx, ref.kind, ref.x - camX, drawY - camY, ref.angle, Math.floor(ref.animTimer * 10), 1);
    } else if (t === 'orb') {
      var bob = Math.round(Math.sin(ref.age * 8) * 2);
      this.sprites.drawIcon(ctx, 'tuviOrb', ref.x - camX, ref.y - 6 + bob - camY, 0, 1);
    } else if (t === 'chest') {
      this.sprites.drawProp(ctx, ref.opened ? 'chest_open' : 'chest_closed', ref.x - camX, ref.y - camY, 0, 1);
    } else if (entry.draw) {
      entry.draw(ctx, camX, camY);
    }
  };

  // Strictly read-only deep-cloned snapshot for opaque-box E2E tests
  Game.prototype.getSnapshot = function () {
    var activeBoss = null;
    if (this.finalBoss && this.finalBoss.alive && this.finalBoss.active) activeBoss = this.finalBoss;
    else {
      for (var i = 0; i < this.miniBosses.length; i++) {
        if (this.miniBosses[i].alive && this.miniBosses[i].active) { activeBoss = this.miniBosses[i]; break; }
      }
    }

    var snap = {
      mode: this.mode,
      portraitBlocked: this.input.portraitBlocked,
      inputMode: this.input.inputMode,
      viewW: this.viewW,
      viewH: this.viewH,
      pixelScale: this.pixelScale,
      dpr: this.dpr,
      camX: Math.round(this.camX * 10) / 10,
      camY: Math.round(this.camY * 10) / 10,
      dayTime: Math.round(this.world.dayTime * 10000) / 10000,
      dayPhase: this.world.getDayPhase(),
      elapsed: Math.round(this.elapsed * 100) / 100,
      biome: this.world.getBiomeAt(this.player.x, this.player.y),
      player: {
        x: Math.round(this.player.x * 10) / 10,
        y: Math.round(this.player.y * 10) / 10,
        safeX: Math.round(this.player.safeX * 10) / 10,
        safeY: Math.round(this.player.safeY * 10) / 10,
        flyZ: Math.round(this.player.flyZ * 10) / 10,
        facing: this.player.facing,
        aimAngle: Math.round(this.player.aimAngle * 1000) / 1000,
        hp: Math.round(this.player.hp * 10) / 10,
        maxHp: this.player.maxHp,
        qi: Math.round(this.player.qi * 10) / 10,
        maxQi: this.player.maxQi,
        rage: Math.round(this.player.rage * 10) / 10,
        pills: this.player.pills,
        tuvi: this.player.tuvi,
        totalTuviEarned: this.player.totalTuviEarned,
        kills: this.player.kills,
        realmIdx: this.player.realmIdx,
        realmName: this.player.getRealmInfo().name,
        dominantBranch: this.player.dominantBranch,
        upgrades: {
          cancot: this.player.upgrades.cancot,
          linhmach: this.player.upgrades.linhmach,
          kiemy: this.player.upgrades.kiemy
        },
        baseDamage: this.player.baseDamage,
        damageReduction: this.player.damageReduction,
        isFlying: this.player.isFlying,
        qiDepleted: this.player.qiDepleted,
        inCircle: this.player.inCircle,
        isTransformed: this.player.isTransformed(),
        transformTimer: Math.round(this.player.transformTimer * 100) / 100,
        isExhausted: this.player.isExhausted(),
        exhaustTimer: Math.round(this.player.exhaustTimer * 100) / 100,
        comboStep: this.player.comboStep,
        dashTimer: Math.round(this.player.dashTimer * 100) / 100,
        dashCd: Math.round(this.player.dashCd * 100) / 100,
        iframeTimer: Math.round(this.player.iframeTimer * 100) / 100,
        dead: this.player.dead
      },
      world: {
        exploredPct: this.world.getExploredPercent(),
        unlockedWaypoints: this.world.getUnlockedWaypoints(),
        openedChests: this.chests.filter(function (c) { return c.opened; }).map(function (c) { return c.id; }),
        bossGateLocked: this.world.bossGateLocked,
        chunkStats: this.world.getChunkStats()
      },
      projectilesCount: this.projectiles.length,
      orbsCount: this.orbs.length,
      enemiesAlive: this.enemies.filter(function (e) { return e.alive; }).length,
      bosses: this.miniBosses.map(function (m) {
        return { id: m.id, name: m.name, hp: m.hp, maxHp: m.maxHp, alive: m.alive, active: m.active, state: m.state };
      }).concat(this.finalBoss ? [{
        id: this.finalBoss.id, name: this.finalBoss.name, hp: this.finalBoss.hp, maxHp: this.finalBoss.maxHp,
        alive: this.finalBoss.alive, active: this.finalBoss.active, state: this.finalBoss.state, skill: this.finalBoss.currentSkillLabel
      }] : []),
      activeBoss: activeBoss ? {
        id: activeBoss.id, name: activeBoss.name, hp: activeBoss.hp, maxHp: activeBoss.maxHp,
        state: activeBoss.state, skill: activeBoss.currentSkillLabel
      } : null,
      save: {
        hasValidSave: this.saveMgr.hasValidSave()
      },
      audio: {
        muted: this.audio.isMuted(),
        bgmMuted: this.audio.isBgmMuted(),
        unlocked: this.audio.unlocked
      },
      spriteStats: this.sprites.getStats()
    };

    return JSON.parse(JSON.stringify(snap));
  };

  TK.Game = Game;

  document.addEventListener('DOMContentLoaded', function () {
    TK.game = new Game();
    window.__GAME__ = TK.game;
  });
})(window.TK = window.TK || {});
