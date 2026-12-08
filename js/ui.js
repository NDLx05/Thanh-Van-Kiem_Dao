(function (TK) {
  'use strict';

  function UIController(game) {
    this.game = game;
    this.toastTimer = 0;
    this.hudTimer = 0;

    this.el = {
      screenTitle: document.getElementById('screen-title'),
      btnContinue: document.getElementById('btn-continue'),
      btnNewGame: document.getElementById('btn-new-game'),
      titleSaveInfo: document.getElementById('title-save-info'),

      hud: document.getElementById('hud'),
      barHpFill: document.getElementById('bar-hp-fill'),
      barHpTrail: document.getElementById('bar-hp-trail'),
      valHp: document.getElementById('val-hp'),
      barQiFill: document.getElementById('bar-qi-fill'),
      qiThresholdMark: document.getElementById('qi-threshold-mark'),
      valQi: document.getElementById('val-qi'),
      rageTrack: document.getElementById('rage-track'),
      barRageFill: document.getElementById('bar-rage-fill'),
      valRage: document.getElementById('val-rage'),

      pillSlotsWrap: document.getElementById('pill-slots'),
      pillSlots: document.querySelectorAll('#pill-slots .pill-slot'),
      tuviDisplay: document.getElementById('tuvi-display'),
      realmBadge: document.getElementById('realm-badge'),
      regionName: document.getElementById('region-name'),
      daytimeBadge: document.getElementById('daytime-badge'),

      badgeRageReady: document.getElementById('badge-rage-ready'),
      badgeTransform: document.getElementById('badge-transform'),
      timeTransform: document.getElementById('time-transform'),
      badgeExhaust: document.getElementById('badge-exhaust'),
      timeExhaust: document.getElementById('time-exhaust'),
      badgeDepleted: document.getElementById('badge-depleted'),
      badgeCircle: document.getElementById('badge-circle'),

      btnPotential: document.getElementById('btn-potential'),
      potentialDot: document.getElementById('potential-dot'),
      btnWorldmap: document.getElementById('btn-worldmap'),
      btnSound: document.getElementById('btn-sound'),
      btnBgm: document.getElementById('btn-bgm'),
      btnFullscreen: document.getElementById('btn-fullscreen'),
      minimapBox: document.getElementById('minimap-box'),
      minimapCanvas: document.getElementById('minimap-canvas'),
      hudToast: document.getElementById('hud-toast'),

      bossHud: document.getElementById('boss-hud'),
      bossName: document.getElementById('boss-name'),
      bossSkillTag: document.getElementById('boss-skill-tag'),
      bossHpText: document.getElementById('boss-hp-text'),
      bossHpFill: document.getElementById('boss-hp-fill'),
      bossHpTrail: document.getElementById('boss-hp-trail'),

      btnTouchFly: document.getElementById('btn-touch-fly'),
      btnTouchTransform: document.getElementById('btn-touch-transform'),
      btnTouchInteract: document.getElementById('btn-touch-interact'),

      modalPotential: document.getElementById('modal-potential'),
      modalTuviVal: document.getElementById('modal-tuvi-val'),
      modalRealmInfo: document.getElementById('modal-realm-info'),
      lvCancot: document.getElementById('lv-cancot'),
      statCancot: document.getElementById('stat-cancot'),
      costCancot: document.getElementById('cost-cancot'),
      btnUpCancot: document.getElementById('btn-up-cancot'),
      lvLinhmach: document.getElementById('lv-linhmach'),
      statLinhmach: document.getElementById('stat-linhmach'),
      costLinhmach: document.getElementById('cost-linhmach'),
      btnUpLinhmach: document.getElementById('btn-up-linhmach'),
      lvKiemy: document.getElementById('lv-kiemy'),
      statKiemy: document.getElementById('stat-kiemy'),
      costKiemy: document.getElementById('cost-kiemy'),
      btnUpKiemy: document.getElementById('btn-up-kiemy'),
      btnClosePotential: document.getElementById('btn-close-potential'),

      modalWorldmap: document.getElementById('modal-worldmap'),
      worldmapCanvas: document.getElementById('worldmap-canvas'),
      worldmapWaypoints: document.getElementById('worldmap-waypoints'),
      worldmapStats: document.getElementById('worldmap-stats'),
      btnCloseWorldmap: document.getElementById('btn-close-worldmap'),

      screenResult: document.getElementById('screen-result'),
      resultTag: document.getElementById('result-tag'),
      resultTitle: document.getElementById('result-title'),
      resultDesc: document.getElementById('result-desc'),
      statTime: document.getElementById('stat-time'),
      statKills: document.getElementById('stat-kills'),
      statTuvi: document.getElementById('stat-tuvi'),
      statRealm: document.getElementById('stat-realm'),
      btnKeepExploring: document.getElementById('btn-keep-exploring'),
      btnRespawn: document.getElementById('btn-respawn'),
      btnRestart: document.getElementById('btn-restart')
    };

    this._bindEvents();
  }

  UIController.prototype._bindEvents = function () {
    var self = this;

    this.el.btnContinue.addEventListener('click', function () {
      self.game.audio.unlock();
      self.game.continueGame();
      this.blur();
    });
    this.el.btnNewGame.addEventListener('click', function () {
      self.game.audio.unlock();
      self.game.newGame();
      this.blur();
    });

    this.el.btnPotential.addEventListener('click', function () {
      self.game.audio.unlock();
      self.game.toggleModal('potential');
      this.blur();
    });
    this.el.btnClosePotential.addEventListener('click', function () {
      self.game.toggleModal(null);
      this.blur();
    });

    this.el.btnWorldmap.addEventListener('click', function () {
      self.game.audio.unlock();
      self.game.toggleModal('worldmap');
      this.blur();
    });
    this.el.minimapBox.addEventListener('click', function () {
      self.game.audio.unlock();
      if (self.game.mode === 'playing' || self.game.mode === 'worldmap') {
        self.game.toggleModal('worldmap');
      }
    });
    this.el.btnCloseWorldmap.addEventListener('click', function () {
      self.game.toggleModal(null);
      this.blur();
    });

    this.el.worldmapCanvas.addEventListener('click', function (e) {
      var rect = self.el.worldmapCanvas.getBoundingClientRect();
      var nx = (e.clientX - rect.left) / rect.width;
      var ny = (e.clientY - rect.top) / rect.height;
      var wp = self.game.world.hitTestWorldMapWaypoint(nx, ny);
      if (wp && wp.unlocked) {
        self.game.fastTravelTo(wp.id);
      }
    });

    this.el.btnSound.addEventListener('click', function () {
      self.game.audio.unlock();
      self.game.audio.toggleMute();
      self.game.savePrefs();
      self.syncAudioButtons();
      this.blur();
    });
    this.el.btnBgm.addEventListener('click', function () {
      self.game.audio.unlock();
      self.game.audio.toggleBgm();
      self.game.savePrefs();
      self.syncAudioButtons();
      this.blur();
    });
    this.el.btnFullscreen.addEventListener('click', function () {
      self.game.toggleFullscreen();
      this.blur();
    });

    this.el.btnUpCancot.addEventListener('click', function () { self.game.upgradeBranch('cancot'); this.blur(); });
    this.el.btnUpLinhmach.addEventListener('click', function () { self.game.upgradeBranch('linhmach'); this.blur(); });
    this.el.btnUpKiemy.addEventListener('click', function () { self.game.upgradeBranch('kiemy'); this.blur(); });

    this.el.btnKeepExploring.addEventListener('click', function () {
      self.game.keepExploringAfterVictory();
      this.blur();
    });
    this.el.btnRespawn.addEventListener('click', function () {
      self.game.respawnAtWaypoint();
      this.blur();
    });
    this.el.btnRestart.addEventListener('click', function () {
      self.game.newGame();
      this.blur();
    });
  };

  UIController.prototype.refreshTitleSave = function (summary) {
    if (summary) {
      this.el.btnContinue.classList.remove('hidden');
      this.el.titleSaveInfo.classList.remove('hidden');
      this.el.titleSaveInfo.textContent = 'Tiến độ đã lưu: ' + summary.realmName + ' • Tu Vi: ' + summary.tuvi + ' • Trận Pháp: ' + summary.waypointsCount + '/5 • Rương: ' + summary.chestsCount + '/12';
    } else {
      this.el.btnContinue.classList.add('hidden');
      this.el.titleSaveInfo.classList.add('hidden');
    }
  };

  UIController.prototype.syncAudioButtons = function () {
    var muted = this.game.audio.isMuted();
    var bgmMuted = this.game.audio.isBgmMuted();
    this.el.btnSound.textContent = muted ? '🔇' : '🔊';
    this.el.btnBgm.textContent = (muted || bgmMuted) ? '🔇🎵' : '🎵';
  };

  UIController.prototype.setScreen = function (mode) {
    this.el.screenTitle.classList.toggle('hidden', mode !== 'title');
    this.el.hud.classList.toggle('hidden', mode === 'title');
    this.el.modalPotential.classList.toggle('hidden', mode !== 'potential');
    this.el.modalWorldmap.classList.toggle('hidden', mode !== 'worldmap');
    this.el.screenResult.classList.toggle('hidden', mode !== 'victory' && mode !== 'defeat');
    if (mode === 'potential') this.renderPotentialModal(this.game.player);
    if (mode === 'worldmap') this.renderWorldMapModal();
  };

  UIController.prototype.showToast = function (text, dur) {
    this.el.hudToast.textContent = text;
    this.el.hudToast.classList.remove('hidden');
    this.toastTimer = dur || 1.6;
  };

  UIController.prototype.triggerEmptyPillShake = function () {
    var wrap = this.el.pillSlotsWrap;
    wrap.classList.remove('shake');
    void wrap.offsetWidth;
    wrap.classList.add('shake');
  };

  UIController.prototype.update = function (dt, player, activeBoss, nearInteract, world, chests, bosses) {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.el.hudToast.classList.add('hidden');
    }

    this.hudTimer += dt;
    if (dt > 0 && this.hudTimer < 0.066) return; // Throttle HUD/Minimap cleanly at ~15Hz for mobile battery!
    this.hudTimer = 0;

    var hpPct = Math.max(0, Math.min(100, (player.hp / player.maxHp) * 100));
    this.el.barHpFill.style.width = hpPct.toFixed(1) + '%';
    this.el.barHpTrail.style.width = hpPct.toFixed(1) + '%';
    this.el.valHp.textContent = Math.ceil(player.hp) + '/' + player.maxHp;

    var qiPct = Math.max(0, Math.min(100, (player.qi / player.maxQi) * 100));
    this.el.barQiFill.style.width = qiPct.toFixed(1) + '%';
    this.el.barQiFill.classList.toggle('depleted', player.qiDepleted);
    this.el.qiThresholdMark.classList.toggle('hidden', !player.qiDepleted);
    this.el.valQi.textContent = Math.round(player.qi) + '/' + player.maxQi;

    var ragePct = Math.max(0, Math.min(100, (player.rage / TK.CFG.MAX_RAGE) * 100));
    this.el.barRageFill.style.width = ragePct.toFixed(1) + '%';
    this.el.rageTrack.classList.toggle('rage-full', player.rage >= TK.CFG.MAX_RAGE && !player.isTransformed());
    this.el.valRage.textContent = player.isTransformed() ? 'PHÁP TƯỚNG' : Math.floor(ragePct) + '%';

    for (var i = 0; i < this.el.pillSlots.length; i++) {
      this.el.pillSlots[i].classList.toggle('empty', i >= player.pills);
    }

    this.el.tuviDisplay.textContent = String(player.tuvi);
    var rInfo = player.getRealmInfo();
    this.el.realmBadge.textContent = rInfo.name;
    this.el.realmBadge.style.color = rInfo.color;

    var canUp = player.canAffordAnyUpgrade();
    this.el.btnPotential.classList.toggle('can-upgrade', canUp);
    this.el.potentialDot.classList.toggle('hidden', !canUp);

    var bId = world.getBiomeAt(player.x, player.y);
    this.el.regionName.textContent = world.getBiomeInfo(bId).name;
    this.el.daytimeBadge.textContent = world.getDayPhase();

    this.el.badgeRageReady.classList.toggle('hidden', !(player.rage >= TK.CFG.MAX_RAGE && !player.isTransformed()));
    this.el.badgeTransform.classList.toggle('hidden', !player.isTransformed());
    if (player.isTransformed()) this.el.timeTransform.textContent = player.transformTimer.toFixed(1) + 's';
    this.el.badgeExhaust.classList.toggle('hidden', !player.isExhausted());
    if (player.isExhausted()) this.el.timeExhaust.textContent = player.exhaustTimer.toFixed(1) + 's';
    this.el.badgeDepleted.classList.toggle('hidden', !player.qiDepleted);
    this.el.badgeCircle.classList.toggle('hidden', !player.inCircle);

    // Touch button visual states
    if (this.el.btnTouchFly) this.el.btnTouchFly.classList.toggle('active', player.isFlying);
    if (this.el.btnTouchTransform) this.el.btnTouchTransform.classList.toggle('ready', player.rage >= TK.CFG.MAX_RAGE && !player.isTransformed());
    if (this.el.btnTouchInteract) {
      this.el.btnTouchInteract.classList.toggle('hidden', !nearInteract);
      if (nearInteract) this.el.btnTouchInteract.textContent = nearInteract.type === 'chest' ? 'Mở' : 'Trận';
    }

    // Boss HP Bar
    var showBoss = !!(activeBoss && activeBoss.alive && activeBoss.active);
    this.el.bossHud.classList.toggle('hidden', !showBoss);
    if (showBoss) {
      this.el.bossName.textContent = activeBoss.name;
      var bp = Math.max(0, Math.min(100, (activeBoss.hp / activeBoss.maxHp) * 100));
      this.el.bossHpFill.style.width = bp.toFixed(1) + '%';
      this.el.bossHpTrail.style.width = bp.toFixed(1) + '%';
      this.el.bossHpText.textContent = Math.ceil(activeBoss.hp) + ' / ' + activeBoss.maxHp;
      if (activeBoss.currentSkillLabel) {
        this.el.bossSkillTag.textContent = activeBoss.currentSkillLabel;
        this.el.bossSkillTag.classList.remove('hidden');
      } else {
        this.el.bossSkillTag.classList.add('hidden');
      }
    }

    // Live Minimap
    if (this.el.minimapCanvas) {
      var mctx = this.el.minimapCanvas.getContext('2d');
      world.drawMinimap(mctx, this.el.minimapCanvas.width, this.el.minimapCanvas.height, player, chests, bosses);
    }
  };

  UIController.prototype.renderPotentialModal = function (player) {
    this.el.modalTuviVal.textContent = String(player.tuvi);
    var totalUp = player.upgrades.cancot + player.upgrades.linhmach + player.upgrades.kiemy;
    var curR = player.getRealmInfo();
    var nextR = TK.CFG.REALMS[curR.idx + 1];
    this.el.modalRealmInfo.textContent = nextR
      ? ('Cảnh giới: ' + curR.name + ' (' + totalUp + '/' + nextR.minUpgrades + ' nâng cấp tới ' + nextR.name + ')')
      : ('Cảnh giới: ' + curR.name + ' (Đỉnh phong)');

    var cc = TK.CFG.UPGRADES.cancot;
    var lvC = player.upgrades.cancot;
    var costC = player.getUpgradeCost('cancot');
    this.el.lvCancot.textContent = 'Cấp ' + lvC + '/' + cc.maxLv;
    var drNow = Math.round(player.damageReduction * 100);
    var drNext = Math.min(45, (lvC + 1) * Math.round(cc.drPerLv * 100));
    this.el.statCancot.textContent = lvC >= cc.maxLv
      ? 'Máu: ' + player.maxHp + ' | Giảm ST: ' + drNow + '% (Tối đa)'
      : 'Máu: ' + player.maxHp + ' → ' + (player.maxHp + cc.hpPerLv) + ' | Giảm ST: ' + drNow + '% → ' + drNext + '%';
    this.el.costCancot.textContent = lvC >= cc.maxLv ? 'Tối đa' : costC + ' Tu Vi';
    this.el.btnUpCancot.disabled = lvC >= cc.maxLv || player.tuvi < costC;

    var lm = TK.CFG.UPGRADES.linhmach;
    var lvL = player.upgrades.linhmach;
    var costL = player.getUpgradeCost('linhmach');
    this.el.lvLinhmach.textContent = 'Cấp ' + lvL + '/' + lm.maxLv;
    var regNow = Math.round(player.qiRegenMult * 100);
    var regNext = Math.round((1 + (lvL + 1) * lm.regenPctPerLv) * 100);
    this.el.statLinhmach.textContent = lvL >= lm.maxLv
      ? 'Linh: ' + player.maxQi + ' | Hồi: ' + regNow + '% (Tối đa)'
      : 'Linh: ' + player.maxQi + ' → ' + (player.maxQi + lm.qiPerLv) + ' | Hồi: ' + regNow + '% → ' + regNext + '%';
    this.el.costLinhmach.textContent = lvL >= lm.maxLv ? 'Tối đa' : costL + ' Tu Vi';
    this.el.btnUpLinhmach.disabled = lvL >= lm.maxLv || player.tuvi < costL;

    var ky = TK.CFG.UPGRADES.kiemy;
    var lvK = player.upgrades.kiemy;
    var costK = player.getUpgradeCost('kiemy');
    this.el.lvKiemy.textContent = 'Cấp ' + lvK + '/' + ky.maxLv;
    var rngNow = Math.round(player.waveRangeMult * 100);
    var rngNext = Math.round((1 + (lvK + 1) * ky.waveRangePctPerLv) * 100);
    this.el.statKiemy.textContent = lvK >= ky.maxLv
      ? 'Công: ' + player.baseDamage + ' | Tầm: ' + rngNow + '% (Tối đa)'
      : 'Công: ' + player.baseDamage + ' → ' + (player.baseDamage + ky.dmgPerLv) + ' | Tầm: ' + rngNow + '% → ' + rngNext + '%';
    this.el.costKiemy.textContent = lvK >= ky.maxLv ? 'Tối đa' : costK + ' Tu Vi';
    this.el.btnUpKiemy.disabled = lvK >= ky.maxLv || player.tuvi < costK;
  };

  UIController.prototype.renderWorldMapModal = function () {
    var g = this.game;
    var w = g.world;
    var ctx = this.el.worldmapCanvas.getContext('2d');
    w.drawWorldMap(ctx, this.el.worldmapCanvas.width, this.el.worldmapCanvas.height, g.player, g.chests, g.miniBosses.concat([g.finalBoss]));

    var unlocked = w.getUnlockedWaypoints();
    this.el.worldmapStats.textContent = 'Khám phá: ' + w.getExploredPercent() + '% | Truyền tống: ' + unlocked.length + '/' + w.waypoints.length;

    var listEl = this.el.worldmapWaypoints;
    listEl.innerHTML = '';
    var canTravel = w.canFastTravel();
    for (var i = 0; i < w.waypoints.length; i++) {
      (function (wp) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'wm-wp-btn';
        btn.dataset.wpId = wp.id;
        btn.textContent = (wp.unlocked ? '✦ ' : '🔒 ') + wp.name;
        btn.disabled = !wp.unlocked || !canTravel;
        btn.addEventListener('click', function () {
          g.fastTravelTo(wp.id);
        });
        listEl.appendChild(btn);
      })(w.waypoints[i]);
    }
  };

  UIController.prototype.showResult = function (won, stats) {
    this.setScreen(won ? 'victory' : 'defeat');
    this.el.resultTag.textContent = won ? 'KIẾP NẠN VIÊN MÃN' : 'ĐẠO TÂM SUY KIỆT';
    this.el.resultTitle.textContent = won
      ? 'TRẢM MA ĐẮC ĐẠO — CHIẾN THẮNG!'
      : 'ĐẠO TÂM SUY KIỆT — THẤT BẠI';
    this.el.resultTitle.classList.toggle('defeat', !won);
    this.el.resultDesc.textContent = won
      ? 'Hộ Pháp Ma Tướng đã tan biến! Ngươi có thể tiếp tục khám phá đại lục hoặc chơi mới.'
      : 'Linh lực đã cạn! Hồi sinh tại Trận Pháp gần nhất để giữ toàn bộ Tu Vi & Cảnh giới.';

    this.el.btnKeepExploring.classList.toggle('hidden', !won);
    this.el.btnRespawn.classList.toggle('hidden', won);

    var mins = Math.floor(stats.elapsed / 60);
    var secs = Math.floor(stats.elapsed % 60);
    this.el.statTime.textContent = (mins < 10 ? '0' : '') + mins + ':' + (secs < 10 ? '0' : '') + secs;
    this.el.statKills.textContent = String(stats.kills);
    this.el.statTuvi.textContent = String(stats.tuviEarned);
    this.el.statRealm.textContent = stats.realmName + ' (' + stats.exploredPct + '%)';
  };

  TK.UIController = UIController;
})(window.TK = window.TK || {});
