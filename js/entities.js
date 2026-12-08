(function (TK) {
  'use strict';

  function dist(ax, ay, bx, by) {
    return Math.hypot(bx - ax, by - ay);
  }

  function angleTo(ax, ay, bx, by) {
    return Math.atan2(by - ay, bx - ax);
  }

  function dirFromAngle(rad) {
    var deg = (rad * 180) / Math.PI;
    if (deg >= -45 && deg <= 45) return 'right';
    if (deg > 45 && deg < 135) return 'down';
    if (deg >= -135 && deg < -45) return 'up';
    return 'left';
  }

  function angleDiff(a, b) {
    var d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    return d < -Math.PI ? d + Math.PI * 2 : d;
  }

  TK.dist = dist;
  TK.angleTo = angleTo;
  TK.dirFromAngle = dirFromAngle;
  TK.angleDiff = angleDiff;

  // --- PLAYER ---
  function Player(x, y) {
    this.w = 16;
    this.h = 16;
    this.radius = 9;
    this.reset(x, y);
  }

  Player.prototype.reset = function (x, y) {
    this.x = x !== undefined ? x : TK.CFG.SPAWN.x;
    this.y = y !== undefined ? y : TK.CFG.SPAWN.y;
    this.safeX = this.x;
    this.safeY = this.y;
    this.flyZ = 0;
    this.aimAngle = Math.PI * 0.5;
    this.facing = 'down';

    this.upgrades = { cancot: 0, linhmach: 0, kiemy: 0 };
    this.realmIdx = 0;
    this.tuvi = 0;
    this.totalTuviEarned = 0;
    this.kills = 0;

    this.recomputeStats(false);
    this.hp = this.maxHp;
    this.qi = this.maxQi;
    this.rage = 0;
    this.pills = TK.CFG.MAX_PILLS;

    this.isFlying = false;
    this.qiDepleted = false;
    this.inCircle = false;

    this.dashTimer = 0;
    this.dashCd = 0;
    this.dashVx = 0;
    this.dashVy = 0;
    this.iframeTimer = 0;
    this.hurtTimer = 0;
    this.flashTimer = 0;

    this.attackTimer = 0;
    this.attackDuration = 0.2;
    this.attackAngle = this.aimAngle;
    this.comboStep = 0;
    this.comboResetTimer = 0;
    this.attackHitSet = {};

    this.transformTimer = 0;
    this.exhaustTimer = 0;
    this.animTimer = 0;
    this.afterimageTimer = 0;
    this.dead = false;
  };

  Player.prototype.recomputeStats = function (emitBreakthrough, game) {
    var prevRealm = this.realmIdx || 0;
    var totalUp = (this.upgrades.cancot || 0) + (this.upgrades.linhmach || 0) + (this.upgrades.kiemy || 0);
    var newRealm = 0;
    for (var i = TK.CFG.REALMS.length - 1; i >= 0; i--) {
      if (totalUp >= TK.CFG.REALMS[i].minUpgrades) {
        newRealm = i;
        break;
      }
    }
    this.realmIdx = newRealm;
    var rInfo = TK.CFG.REALMS[newRealm];
    var cc = TK.CFG.UPGRADES.cancot;
    var lm = TK.CFG.UPGRADES.linhmach;
    var ky = TK.CFG.UPGRADES.kiemy;

    this.maxHp = TK.CFG.BASE_MAX_HP + this.upgrades.cancot * cc.hpPerLv + rInfo.hpBonus;
    this.damageReduction = Math.min(cc.maxDr, this.upgrades.cancot * cc.drPerLv);
    this.maxQi = TK.CFG.BASE_MAX_QI + this.upgrades.linhmach * lm.qiPerLv + rInfo.qiBonus;
    this.qiRegenMult = 1 + this.upgrades.linhmach * lm.regenPctPerLv;
    this.baseDamage = TK.CFG.BASE_DMG + this.upgrades.kiemy * ky.dmgPerLv + rInfo.dmgBonus;
    this.waveRangeMult = 1 + this.upgrades.kiemy * ky.waveRangePctPerLv;

    if (TK.Sprites) TK.Sprites.ensurePlayerRealm(this.realmIdx);

    if (emitBreakthrough && newRealm > prevRealm && game) {
      this.hp = this.maxHp;
      this.qi = this.maxQi;
      game.audio.realmBreakthrough();
      game.vfx.emitRealmBreakthrough(this.x, this.y, rInfo.color);
      game.ui.showToast('ĐỘT PHÁ CẢNH GIỚI: ' + rInfo.name.toUpperCase() + '!', 2.6);
    }
  };

  Player.prototype.getRealmInfo = function () {
    return TK.CFG.REALMS[this.realmIdx] || TK.CFG.REALMS[0];
  };

  Player.prototype.isTransformed = function () { return this.transformTimer > 0; };
  Player.prototype.isExhausted = function () { return this.exhaustTimer > 0; };

  Player.prototype.getUpgradeCost = function (branch) {
    var cfg = TK.CFG.UPGRADES[branch];
    var lv = this.upgrades[branch] || 0;
    if (!cfg || lv >= cfg.maxLv) return Infinity;
    return cfg.baseCost + lv * cfg.stepCost;
  };

  Player.prototype.canAffordAnyUpgrade = function () {
    var keys = ['cancot', 'linhmach', 'kiemy'];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (this.upgrades[k] < TK.CFG.UPGRADES[k].maxLv && this.tuvi >= this.getUpgradeCost(k)) return true;
    }
    return false;
  };

  Player.prototype.applyUpgrade = function (branch, game) {
    var cfg = TK.CFG.UPGRADES[branch];
    var lv = this.upgrades[branch] || 0;
    var cost = this.getUpgradeCost(branch);
    if (!cfg || lv >= cfg.maxLv || this.tuvi < cost) return false;

    var oldMaxHp = this.maxHp;
    var oldMaxQi = this.maxQi;
    this.tuvi -= cost;
    this.upgrades[branch] = lv + 1;
    this.recomputeStats(true, game);

    this.hp = Math.min(this.maxHp, this.hp + Math.max(0, this.maxHp - oldMaxHp));
    this.qi = Math.min(this.maxQi, this.qi + Math.max(0, this.maxQi - oldMaxQi));
    if (game) game.scheduleSave();
    return true;
  };

  Player.prototype.getCurrentDamage = function (step) {
    var mult = step === 3 ? 1.45 : step === 2 ? 1.15 : 1.0;
    var trMult = this.isTransformed() ? TK.CFG.TRANSFORM_DMG_MULT : 1.0;
    return Math.round(this.baseDamage * mult * trMult);
  };

  Player.prototype._dropFromFlight = function (game, world, reasonToast) {
    this.isFlying = false;
    if (game && game.audio) game.audio.setFlyingHum(false, false);

    // Safe land guarantee if hovering over water/lava/ice_water!
    if (world && !world.isPointSafeSolid(this.x, this.y, 8)) {
      var safe = world.isPointSafeSolid(this.safeX, this.safeY, 8)
        ? { x: this.safeX, y: this.safeY }
        : world.findNearestSafeSolid(this.x, this.y);
      this.x = safe.x;
      this.y = safe.y;
      if (game && game.vfx) game.vfx.emitDust(this.x, this.y, 10);
    }
    if (reasonToast && game && game.ui) game.ui.showToast(reasonToast, 2.0);
  };

  Player.prototype.toggleFlight = function (game, world, forceState) {
    if (this.dead) return false;
    var want = typeof forceState === 'boolean' ? forceState : !this.isFlying;
    if (!want) {
      if (this.isFlying) {
        this._dropFromFlight(game, world);
        if (game && game.audio) game.audio.flyLand();
      }
      return false;
    }

    if (this.isExhausted()) {
      if (game && game.ui) game.ui.showToast('Đang Hao Kiệt — tạm khóa Ngự Kiếm!', 1.2);
      return false;
    }
    if (this.qiDepleted || this.qi <= 0) {
      if (game && game.ui) game.ui.showToast('Cạn Khí — cần hồi 25% Linh Lực trên đất liền!', 1.4);
      return false;
    }
    this.isFlying = true;
    if (game) {
      game.audio.flyStart();
      game.vfx.emitSparks(this.x, this.y, this.isTransformed() ? '#ffe066' : '#5ceeff', 8, 90);
    }
    return true;
  };

  Player.prototype.usePill = function (game) {
    if (this.dead) return false;
    if (this.pills <= 0) {
      if (game) {
        game.audio.emptyPill();
        game.ui.triggerEmptyPillShake();
        game.ui.showToast('Đã hết Hồi Nguyên Đan! (Nạp lại tại Tụ Linh Trận)', 1.5);
      }
      return false;
    }
    if (this.hp >= this.maxHp) {
      if (game) game.ui.showToast('Sinh lực đã đầy!', 1.1);
      return false;
    }
    this.pills -= 1;
    var heal = Math.round(this.maxHp * TK.CFG.PILL_HEAL_RATIO);
    this.hp = Math.min(this.maxHp, this.hp + heal);
    if (game) {
      game.audio.pill();
      game.vfx.emitHealAura(this.x, this.y);
      game.vfx.addFloatNumber(this.x, this.y - 28, '+' + heal, 'heal');
    }
    return true;
  };

  Player.prototype.refillPills = function (game) {
    if (this.pills < TK.CFG.MAX_PILLS) {
      this.pills = TK.CFG.MAX_PILLS;
      if (game) {
        game.audio.pill();
        game.ui.showToast('Tụ Linh Trận: Đã nạp đầy 3 Hồi Nguyên Đan!', 1.5);
      }
    }
  };

  Player.prototype.triggerTransform = function (game) {
    if (this.dead || this.isTransformed() || this.isExhausted() || this.rage < TK.CFG.MAX_RAGE) {
      return false;
    }
    this.rage = 0;
    this.transformTimer = TK.CFG.TRANSFORM_DURATION;
    this.qiDepleted = false;
    this.qi = Math.max(this.qi, this.maxQi * 0.5);
    this.iframeTimer = Math.max(this.iframeTimer, 0.5);
    if (game) {
      game.audio.transform();
      game.triggerHitstop(TK.CFG.HITSTOP_TRANSFORM);
      game.addShake(6, 0.35);
      game.vfx.emitTransformBurst(this.x, this.y);
      game.ui.showToast('HÓA DẠNG — KIẾM TÂM PHÁP TƯỚNG!', 2.2);
    }
    return true;
  };

  Player.prototype.startDash = function (game, moveX, moveY) {
    if (this.dead || this.dashCd > 0 || this.dashTimer > 0) return false;
    var cost = this.isTransformed() ? TK.CFG.DASH_QI * 0.5 : TK.CFG.DASH_QI;
    if (this.qiDepleted || this.qi < cost) {
      if (game) {
        game.audio.emptyPill();
        game.ui.showToast('Không đủ Linh Lực để Lướt Né!', 1.0);
      }
      return false;
    }
    this.qi = Math.max(0, this.qi - cost);
    var ang = (Math.abs(moveX) > 0.1 || Math.abs(moveY) > 0.1)
      ? Math.atan2(moveY, moveX)
      : this.aimAngle;
    this.aimAngle = ang;
    this.facing = dirFromAngle(ang);
    this.dashVx = Math.cos(ang) * TK.CFG.DASH_SPEED;
    this.dashVy = Math.sin(ang) * TK.CFG.DASH_SPEED;
    this.dashTimer = TK.CFG.DASH_DURATION;
    this.dashCd = TK.CFG.DASH_CD;
    this.iframeTimer = Math.max(this.iframeTimer, TK.CFG.DASH_IFRAME);
    this.attackTimer = 0;

    if (game) {
      game.audio.dash();
      game.vfx.emitDust(this.x, this.y, 5);
    }
    return true;
  };

  Player.prototype.startAttack = function (game, aimAngleOverride) {
    if (this.dead || this.dashTimer > 0 || this.attackTimer > 0.04) return false;
    if (typeof aimAngleOverride === 'number' && Number.isFinite(aimAngleOverride)) {
      this.aimAngle = aimAngleOverride;
    }
    this.facing = dirFromAngle(this.aimAngle);
    this.comboStep = (this.comboResetTimer > 0) ? ((this.comboStep % 3) + 1) : 1;
    this.attackDuration = this.comboStep === 3 ? 0.26 : 0.2;
    this.attackTimer = this.attackDuration;
    this.attackAngle = this.aimAngle;
    this.comboResetTimer = TK.CFG.COMBO_WINDOW;
    this.attackHitSet = {};

    if (game) {
      game.audio.slash(this.comboStep);
      game.vfx.addSlashArc(
        this.x + Math.cos(this.attackAngle) * 14,
        this.y - this.flyZ - 16 + Math.sin(this.attackAngle) * 14,
        this.attackAngle,
        this.comboStep,
        this.isTransformed()
      );

      // 3rd combo hit OR every slash during Hóa Dạng shoots directional Kiếm Khí!
      if (this.comboStep === 3 || this.isTransformed()) {
        var dmg = Math.round(this.getCurrentDamage(this.comboStep) * (this.isTransformed() ? 0.82 : 0.9));
        var range = TK.CFG.SWORD_WAVE_RANGE * this.waveRangeMult * (this.isTransformed() ? 1.2 : 1.0);
        var spd = TK.CFG.SWORD_WAVE_SPEED;
        game.spawnProjectile(new Projectile({
          x: this.x + Math.cos(this.attackAngle) * 18,
          y: this.y + Math.sin(this.attackAngle) * 18,
          vx: Math.cos(this.attackAngle) * spd,
          vy: Math.sin(this.attackAngle) * spd,
          angle: this.attackAngle,
          radius: 12,
          dmg: dmg,
          range: range,
          fromPlayer: true,
          isTransformed: this.isTransformed(),
          kind: this.isTransformed() ? 'playerWaveTrans' : 'playerWave'
        }));
        game.audio.swordWave();
      }
    }
    return true;
  };

  Player.prototype.takeDamage = function (rawDmg, knockX, knockY, game, world) {
    if (this.dead || this.iframeTimer > 0) return false;
    var dmg = Math.max(1, Math.round(rawDmg * (1 - this.damageReduction)));
    this.hp = Math.max(0, this.hp - dmg);
    this.iframeTimer = 0.72;
    this.hurtTimer = 0.18;
    this.flashTimer = 0.14;
    this.dashTimer = 0;

    if (world) {
      world.resolveMove(this, (knockX || 0) * 12, (knockY || 0) * 12, this.isFlying, false);
    }

    if (game) {
      game.audio.playerHurt();
      game.triggerHitstop(TK.CFG.HITSTOP_LIGHT);
      game.addShake(4.2, 0.22);
      game.vfx.emitSparks(this.x, this.y - this.flyZ - 16, '#ff4d6a', 12, 130);
      game.vfx.addFloatNumber(this.x, this.y - this.flyZ - 32, '-' + dmg, 'hurt');
    }

    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
      this.isFlying = false;
      if (game) game.onPlayerDefeat();
    }
    return true;
  };

  Player.prototype.update = function (dt, inputState, world, game) {
    if (this.dead) return;
    this.animTimer += dt;

    if (this.dashCd > 0) this.dashCd = Math.max(0, this.dashCd - dt);
    if (this.iframeTimer > 0) this.iframeTimer = Math.max(0, this.iframeTimer - dt);
    if (this.hurtTimer > 0) this.hurtTimer = Math.max(0, this.hurtTimer - dt);
    if (this.flashTimer > 0) this.flashTimer = Math.max(0, this.flashTimer - dt);
    if (this.comboResetTimer > 0) this.comboResetTimer = Math.max(0, this.comboResetTimer - dt);
    if (this.afterimageTimer > 0) this.afterimageTimer = Math.max(0, this.afterimageTimer - dt);

    // Transformation -> Exhaustion lifecycle
    if (this.transformTimer > 0) {
      this.transformTimer -= dt;
      if (this.afterimageTimer <= 0 && TK.Sprites) {
        var refT = TK.Sprites.getFrameRef('player', 'player', this.facing, this.isFlying ? 'fly' : 'run', Math.floor(this.animTimer * 10), { realm: this.realmIdx, transformed: true });
        game.vfx.addAfterimage(refT, this.x, this.y, this.flyZ, '#ffdf66', 0.42);
        this.afterimageTimer = 0.055;
      }
      if (this.transformTimer <= 0) {
        this.transformTimer = 0;
        this.exhaustTimer = TK.CFG.EXHAUST_DURATION;
        this._dropFromFlight(game, world, 'HAO KIỆT (3s) — Khóa Ngự Kiếm, Giảm Tốc!');
        game.audio.exhaust();
        game.vfx.emitExhaustPuff(this.x, this.y);
      }
    }
    if (this.exhaustTimer > 0) {
      this.exhaustTimer = Math.max(0, this.exhaustTimer - dt);
    }

    var speedMult = this.isTransformed()
      ? TK.CFG.TRANSFORM_SPEED_MULT
      : (this.isExhausted() ? TK.CFG.EXHAUST_SPEED_MULT : 1.0);

    // Movement / Dash
    if (this.dashTimer > 0) {
      this.dashTimer -= dt;
      world.resolveMove(this, this.dashVx * dt, this.dashVy * dt, this.isFlying || true, false);
      if (this.afterimageTimer <= 0 && TK.Sprites) {
        var refD = TK.Sprites.getFrameRef('player', 'player', this.facing, 'dash', 0, { realm: this.realmIdx, transformed: this.isTransformed() });
        game.vfx.addAfterimage(refD, this.x, this.y, this.flyZ, '#6cf0ff', 0.58);
        this.afterimageTimer = 0.032;
      }
      if (this.dashTimer <= 0 && !this.isFlying && !world.isPointSafeSolid(this.x, this.y, 8)) {
        var safeD = world.isPointSafeSolid(this.safeX, this.safeY, 8)
          ? { x: this.safeX, y: this.safeY }
          : world.findNearestSafeSolid(this.x, this.y);
        this.x = safeD.x;
        this.y = safeD.y;
      }
    } else if (this.hurtTimer <= 0) {
      var mx = inputState.moveX || 0;
      var my = inputState.moveY || 0;
      var mag = Math.hypot(mx, my);
      if (mag > 0.01) {
        var nx = mx / Math.max(1, mag);
        var ny = my / Math.max(1, mag);
        var spd = (this.isFlying ? TK.CFG.FLY_SPEED : TK.CFG.MOVE_SPEED) * speedMult;
        if (this.attackTimer > 0.04) spd *= 0.45;
        world.resolveMove(this, nx * spd * dt, ny * spd * dt, this.isFlying, false);
        if (this.attackTimer <= 0.04) {
          this.aimAngle = Math.atan2(ny, nx);
          this.facing = dirFromAngle(this.aimAngle);
        }
      }
    }

    // Track last safe ground checkpoint
    if (!this.isFlying && world.isPointSafeSolid(this.x, this.y, 8)) {
      this.safeX = this.x;
      this.safeY = this.y;
    }

    // Ngự Kiếm Elevation & Qi Drain / Regen
    var targetFlyZ = this.isFlying ? TK.CFG.FLY_ELEVATION : 0;
    this.flyZ += (targetFlyZ - this.flyZ) * Math.min(1, dt * 14);
    game.audio.setFlyingHum(this.isFlying, this.isTransformed());

    this.inCircle = world.isInSpiritCircle(this.x, this.y);
    if (this.inCircle && this.pills < TK.CFG.MAX_PILLS) {
      this.refillPills(game);
    }

    if (this.isFlying) {
      var drain = TK.CFG.FLY_QI_COST * (this.isTransformed() ? TK.CFG.TRANSFORM_FLY_COST_MULT : 1.0);
      this.qi = Math.max(0, this.qi - drain * dt);
      game.vfx.emitQiAura(this.x, this.y, this.flyZ, this.isTransformed());
      if (this.afterimageTimer <= 0 && TK.Sprites) {
        var refF = TK.Sprites.getFrameRef('player', 'player', this.facing, 'fly', Math.floor(this.animTimer * 10), { realm: this.realmIdx, transformed: this.isTransformed() });
        game.vfx.addAfterimage(refF, this.x, this.y, this.flyZ, '#5ceeff', 0.28);
        this.afterimageTimer = 0.085;
      }
      if (this.qi <= 0) {
        this.qi = 0;
        this.qiDepleted = true;
        game.audio.qiDepleted();
        this._dropFromFlight(game, world, 'CẠN KHÍ! Đáp đất hồi 25% Linh Lực!');
      }
    } else {
      var regen = TK.CFG.QI_REGEN_GROUND * this.qiRegenMult;
      if (this.inCircle) regen += TK.CFG.QI_REGEN_CIRCLE_BONUS;
      if (this.qi < this.maxQi) {
        this.qi = Math.min(this.maxQi, this.qi + regen * dt);
      }
      if (this.qiDepleted && this.qi >= this.maxQi * TK.CFG.QI_DEPLETE_RECOVER_RATIO && world.isPointSafeSolid(this.x, this.y, 6)) {
        this.qiDepleted = false;
        game.vfx.emitSparks(this.x, this.y - 12, '#5ceeff', 8, 85);
        game.ui.showToast('Linh Lực đã phục hồi!', 1.2);
      }
      // Gentle resting heal at Town Waypoint
      if (dist(this.x, this.y, TK.CFG.WAYPOINTS[0].x, TK.CFG.WAYPOINTS[0].y) <= TK.CFG.WAYPOINTS[0].circleR && this.hp < this.maxHp) {
        this.hp = Math.min(this.maxHp, this.hp + 12 * dt);
      }
    }

    // Active 360 Melee Hitbox
    if (this.attackTimer > 0) {
      this.attackTimer -= dt;
      var elapsed = this.attackDuration - this.attackTimer;
      if (elapsed >= 0.03 && elapsed <= 0.16) {
        game.resolvePlayerMeleeHit(this.x, this.y, this.attackAngle, this.comboStep, this.attackHitSet);
      }
    }
  };

  Player.prototype.collectYSorted = function (outList, sprites) {
    if (this.dead) return;
    var self = this;
    var anim = 'idle';
    var frame = Math.floor(this.animTimer * 4) % 4;

    if (this.hurtTimer > 0) {
      anim = 'hurt';
      frame = Math.floor(this.animTimer * 12) % 2;
    } else if (this.dashTimer > 0) {
      anim = 'dash';
      frame = this.dashTimer < 0.08 ? 1 : 0;
    } else if (this.attackTimer > 0) {
      anim = 'attack' + this.comboStep;
      var prog = 1 - this.attackTimer / this.attackDuration;
      var fc = sprites.ANIM_FRAMES.player[anim];
      frame = Math.min(fc - 1, Math.floor(prog * fc));
    } else if (this.isFlying) {
      anim = 'fly';
      frame = Math.floor(this.animTimer * 9) % 4;
    } else if (Math.abs((window.TK.game && window.TK.game.input.state.moveX) || 0) > 0.05 || Math.abs((window.TK.game && window.TK.game.input.state.moveY) || 0) > 0.05) {
      anim = 'run';
      frame = Math.floor(this.animTimer * 11) % 6;
    }

    var tint = null;
    if (this.flashTimer > 0) tint = '#ffffff';
    else if (this.qiDepleted && Math.floor(this.animTimer * 14) % 2 === 0) tint = '#98a6bd';

    var alpha = (this.iframeTimer > 0 && this.hurtTimer <= 0 && Math.floor(this.animTimer * 22) % 2 === 0) ? 0.6 : 1;

    outList.push({
      sortY: this.y,
      draw: function (ctx, camX, camY) {
        // Orbiting pixel talismans/swordlets for Trúc Cơ+ (Realm >= 1)
        if (self.realmIdx >= 1 || self.isTransformed()) {
          var orbCount = self.isTransformed() ? 4 : self.realmIdx;
          var rCol = self.isTransformed() ? '#ffe066' : self.getRealmInfo().color;
          for (var i = 0; i < orbCount; i++) {
            var a = self.animTimer * 3.2 + (i * Math.PI * 2) / orbCount;
            var ox = self.x - camX + Math.cos(a) * 14;
            var oy = self.y - self.flyZ - 14 - camY + Math.sin(a) * 6;
            ctx.fillStyle = rCol;
            ctx.fillRect(Math.round(ox) - 1, Math.round(oy) - 1, 2, 2);
          }
        }
        sprites.drawPlayer(ctx, self.x - camX, self.y - camY, {
          dir: self.facing,
          anim: anim,
          frame: frame,
          realm: self.realmIdx,
          transformed: self.isTransformed(),
          tint: tint,
          alpha: alpha,
          flyLiftY: self.flyZ,
          time: self.animTimer
        });
        if (self.isExhausted()) {
          sprites.drawIcon(ctx, 'exhaust', self.x - camX, self.y - self.flyZ - 44 - camY + Math.round(Math.sin(self.animTimer * 9) * 2), 0, 1);
        }
      }
    });
  };

  Player.prototype.serializeState = function () {
    return {
      x: Math.round(this.x),
      y: Math.round(this.y),
      safeX: Math.round(this.safeX),
      safeY: Math.round(this.safeY),
      facing: this.facing,
      hp: Math.round(this.hp),
      qi: Math.round(this.qi),
      rage: Math.round(this.rage),
      pills: this.pills,
      tuvi: this.tuvi,
      totalTuviEarned: this.totalTuviEarned,
      kills: this.kills,
      realm: this.realmIdx,
      upgrades: {
        cancot: this.upgrades.cancot,
        linhmach: this.upgrades.linhmach,
        kiemy: this.upgrades.kiemy
      }
    };
  };

  Player.prototype.deserializeState = function (data, world) {
    if (!data) return;
    this.upgrades = {
      cancot: data.upgrades.cancot || 0,
      linhmach: data.upgrades.linhmach || 0,
      kiemy: data.upgrades.kiemy || 0
    };
    this.recomputeStats(false);
    this.facing = data.facing || 'down';
    this.aimAngle = this.facing === 'right' ? 0 : (this.facing === 'left' ? Math.PI : (this.facing === 'up' ? -Math.PI * 0.5 : Math.PI * 0.5));
    this.hp = Math.max(1, Math.min(this.maxHp, data.hp || this.maxHp));
    this.qi = Math.max(0, Math.min(this.maxQi, data.qi !== undefined ? data.qi : this.maxQi));
    this.rage = Math.max(0, Math.min(TK.CFG.MAX_RAGE, data.rage || 0));
    this.pills = Math.max(0, Math.min(TK.CFG.MAX_PILLS, data.pills !== undefined ? data.pills : TK.CFG.MAX_PILLS));
    this.tuvi = data.tuvi || 0;
    this.totalTuviEarned = data.totalTuviEarned || 0;
    this.kills = data.kills || 0;

    this.safeX = data.safeX || TK.CFG.SPAWN.x;
    this.safeY = data.safeY || TK.CFG.SPAWN.y;
    var px = data.x || TK.CFG.SPAWN.x;
    var py = data.y || TK.CFG.SPAWN.y;

    // Mid-flight / hazard reload safety guard
    if (world && !world.isPointSafeSolid(px, py, 8)) {
      var safe = world.isPointSafeSolid(this.safeX, this.safeY, 8)
        ? { x: this.safeX, y: this.safeY }
        : world.findNearestSafeSolid(px, py);
      px = safe.x;
      py = safe.y;
    }
    this.x = px;
    this.y = py;
    this.isFlying = false;
    this.flyZ = 0;
  };

  // --- PROJECTILE ---
  function Projectile(opts) {
    this.x = opts.x;
    this.y = opts.y;
    this.vx = opts.vx || 0;
    this.vy = opts.vy || 0;
    this.angle = opts.angle !== undefined ? opts.angle : Math.atan2(this.vy, this.vx);
    this.radius = opts.radius || 8;
    this.dmg = opts.dmg || 15;
    this.fromPlayer = !!opts.fromPlayer;
    this.isTransformed = !!opts.isTransformed;
    this.kind = opts.kind || 'evilOrb';
    this.range = opts.range || 240;
    this.traveled = 0;
    this.alive = true;
    this.hitSet = {};
    this.animTimer = 0;
    this.lowGround = !!opts.lowGround; // swept low ground attacks can be jumped/flown over via Ngự Kiếm!
    this.targetY = opts.targetY || null;
  }

  Projectile.prototype.update = function (dt, world, game) {
    if (!this.alive) return;
    this.animTimer += dt;
    var dx = this.vx * dt;
    var dy = this.vy * dt;
    this.x += dx;
    this.y += dy;
    this.traveled += Math.hypot(dx, dy);

    if (this.kind === 'skySword' && this.targetY !== null && this.y >= this.targetY) {
      this.alive = false;
      game.vfx.emitSparks(this.x, this.targetY, '#ff4d6a', 8, 110);
      game.vfx.addShockwave(this.x, this.targetY, 22, '#ff4d6a', 0.24);
      if (dist(this.x, this.targetY, game.player.x, game.player.y) <= 22) {
        game.player.takeDamage(this.dmg, 0, 1, game, world);
      }
      return;
    }

    if (this.traveled >= this.range || this.x < 32 || this.x > world.width - 32 || this.y < 32 || this.y > world.height - 32) {
      this.alive = false;
      return;
    }

    if (this.kind !== 'skySword' && world.getTileClassAt(this.x, this.y) === TK.CFG.TILE_CLASS.WALL) {
      this.alive = false;
    }
  };

  Projectile.prototype.collectYSorted = function (outList, sprites) {
    if (!this.alive) return;
    var self = this;
    outList.push({
      sortY: this.targetY !== null ? this.targetY : this.y,
      draw: function (ctx, camX, camY) {
        var drawY = self.y - (self.fromPlayer ? 12 : (self.kind === 'skySword' ? 0 : 12));
        sprites.drawProjectile(ctx, self.kind, self.x - camX, drawY - camY, self.angle, Math.floor(self.animTimer * 10), 1);
      }
    });
  };

  // --- TU VI ORB ---
  function TuViOrb(x, y, value) {
    this.x = x;
    this.y = y;
    var ang = Math.random() * Math.PI * 2;
    this.vx = Math.cos(ang) * (40 + Math.random() * 55);
    this.vy = Math.sin(ang) * (40 + Math.random() * 55);
    this.value = value || 10;
    this.age = 0;
    this.alive = true;
  }

  TuViOrb.prototype.update = function (dt, player, game) {
    if (!this.alive) return;
    this.age += dt;
    var d = dist(this.x, this.y, player.x, player.y);
    if (this.age > 0.22 && d < 150) {
      var pull = 310;
      var ang = angleTo(this.x, this.y, player.x, player.y);
      this.vx += (Math.cos(ang) * pull - this.vx) * Math.min(1, dt * 11);
      this.vy += (Math.sin(ang) * pull - this.vy) * Math.min(1, dt * 11);
    } else {
      this.vx *= 0.9;
      this.vy *= 0.9;
    }
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    if (d < 18) {
      this.alive = false;
      player.tuvi += this.value;
      player.totalTuviEarned += this.value;
      game.audio.pickup(Math.random() * 2);
      game.vfx.emitSparks(player.x, player.y - player.flyZ - 14, '#66f0ff', 4, 65);
    }
  };

  TuViOrb.prototype.collectYSorted = function (outList, sprites) {
    if (!this.alive) return;
    var self = this;
    outList.push({
      sortY: this.y,
      draw: function (ctx, camX, camY) {
        var bob = Math.round(Math.sin(self.age * 8) * 2);
        sprites.drawIcon(ctx, 'tuviOrb', self.x - camX, self.y - 6 + bob - camY, 0, 1);
      }
    });
  };

  // --- CHEST ---
  function Chest(def) {
    this.id = def.id;
    this.biomeId = def.biomeId;
    this.x = def.x;
    this.y = def.y;
    this.tuvi = def.tuvi;
    this.flightGated = !!def.flightGated;
    this.opened = false;
  }

  Chest.prototype.open = function (player, game) {
    if (this.opened) return false;
    this.opened = true;
    player.tuvi += this.tuvi;
    player.totalTuviEarned += this.tuvi;
    game.audio.chest();
    game.vfx.emitChestBurst(this.x, this.y);
    game.vfx.addFloatNumber(this.x, this.y - 24, '+' + this.tuvi, 'crit');
    game.ui.showToast('Mở Rương Tu Vi +' + this.tuvi + '!', 1.8);
    game.scheduleSave();
    return true;
  };

  Chest.prototype.collectYSorted = function (outList, sprites) {
    var self = this;
    outList.push({
      sortY: this.y,
      draw: function (ctx, camX, camY) {
        sprites.drawProp(ctx, self.opened ? 'chest_open' : 'chest_closed', self.x - camX, self.y - camY, 0, 1);
      }
    });
  };

  // --- BIOME ENEMY ---
  function Enemy(def, idx) {
    var cfg = TK.CFG.ENEMY_TYPES[def.type];
    this.id = def.id || ('e_' + idx);
    this.typeId = def.type;
    this.name = cfg.name;
    this.kind = cfg.kind;
    this.biome = cfg.biome;
    this.x = def.x;
    this.y = def.y;
    this.spawnX = def.x;
    this.spawnY = def.y;
    this.radius = 11;
    this.w = 18;
    this.h = 18;
    this.maxHp = cfg.maxHp;
    this.hp = this.maxHp;
    this.dmg = cfg.dmg;
    this.speed = cfg.speed;
    this.aggroR = cfg.aggroR;
    this.atkR = cfg.atkR;
    this.tuviValue = cfg.tuvi;
    this.projKind = cfg.projKind;
    this.spark = cfg.spark;

    this.facing = 'down';
    this.aimAngle = Math.PI * 0.5;
    this.state = 'patrol';
    this.stateTimer = 0;
    this.patrolAngle = Math.random() * Math.PI * 2;
    this.patrolTimer = 1 + Math.random() * 2;
    this.atkCd = 0.6;
    this.hitDone = false;
    this.hurtTimer = 0;
    this.flashTimer = 0;
    this.animTimer = Math.random() * 2;
    this.alive = true;
    this.isBoss = false;
    this.isMiniBoss = false;
    this.active = false;
  }

  Enemy.prototype.takeDamage = function (dmg, knockX, knockY, isCrit, game) {
    if (!this.alive) return;
    this.hp -= dmg;
    this.flashTimer = 0.12;
    this.hurtTimer = 0.14;
    if (game && game.world) {
      game.world.resolveMove(this, (knockX || 0) * 10, (knockY || 0) * 10, false, true);
    }
    game.vfx.emitSparks(this.x, this.y - 14, isCrit ? '#ffe052' : this.spark, isCrit ? 12 : 8, 120);
    game.vfx.addFloatNumber(this.x, this.y - 26, dmg, isCrit ? 'crit' : 'normal');
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      game.onEnemyKilled(this, 3, this.tuviValue);
    }
  };

  Enemy.prototype.update = function (dt, player, world, game) {
    if (!this.alive) return;
    this.animTimer += dt;
    if (this.flashTimer > 0) this.flashTimer -= dt;
    if (this.hurtTimer > 0) this.hurtTimer -= dt;
    if (this.atkCd > 0) this.atkCd -= dt;

    var d = dist(this.x, this.y, player.x, player.y);
    if (d > 780) { this.active = false; return; }
    this.active = true;

    if (this.hurtTimer > 0) return;

    var ang = angleTo(this.x, this.y, player.x, player.y);

    if (this.state === 'patrol') {
      this.patrolTimer -= dt;
      if (this.patrolTimer <= 0) {
        this.patrolAngle = (dist(this.x, this.y, this.spawnX, this.spawnY) > 120)
          ? angleTo(this.x, this.y, this.spawnX, this.spawnY)
          : Math.random() * Math.PI * 2;
        this.patrolTimer = 1.6 + Math.random() * 1.4;
      }
      var pvx = Math.cos(this.patrolAngle) * (this.speed * 0.45);
      var pvy = Math.sin(this.patrolAngle) * (this.speed * 0.45);
      world.resolveMove(this, pvx * dt, pvy * dt, false, true);
      this.facing = dirFromAngle(this.patrolAngle);

      if (d <= this.aggroR && !player.dead) {
        this.state = 'chase';
      }
    } else if (this.state === 'chase') {
      if (d > this.aggroR * 1.65 || player.dead) {
        this.state = 'patrol';
        return;
      }
      this.aimAngle = ang;
      this.facing = dirFromAngle(ang);
      if (d > this.atkR * 0.85) {
        world.resolveMove(this, Math.cos(ang) * this.speed * dt, Math.sin(ang) * this.speed * dt, false, true);
      }
      if (d <= this.atkR && this.atkCd <= 0) {
        this.state = 'windup';
        this.stateTimer = this.kind === 'ranged' ? 0.56 : 0.42;
      }
    } else if (this.state === 'windup') {
      this.aimAngle = ang;
      this.facing = dirFromAngle(ang);
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.state = 'attack';
        this.stateTimer = 0.22;
        this.hitDone = false;
        if (this.kind === 'ranged') {
          var spd = 175;
          game.spawnProjectile(new Projectile({
            x: this.x + Math.cos(this.aimAngle) * 14,
            y: this.y + Math.sin(this.aimAngle) * 14,
            vx: Math.cos(this.aimAngle) * spd,
            vy: Math.sin(this.aimAngle) * spd,
            angle: this.aimAngle,
            radius: 7,
            dmg: this.dmg,
            range: 280,
            fromPlayer: false,
            kind: this.projKind || 'evilOrb'
          }));
        }
      }
    } else if (this.state === 'attack') {
      this.stateTimer -= dt;
      if (this.kind === 'melee' && !this.hitDone && this.stateTimer < 0.16) {
        this.hitDone = true;
        if (dist(this.x, this.y, player.x, player.y) <= this.atkR + 10) {
          player.takeDamage(this.dmg, Math.cos(this.aimAngle), Math.sin(this.aimAngle), game, world);
        }
      }
      if (this.stateTimer <= 0) {
        this.state = 'chase';
        this.atkCd = this.kind === 'ranged' ? 1.5 : 0.9;
      }
    }
  };

  Enemy.prototype.drawTelegraph = function (ctx, camX, camY) {
    if (!this.alive || this.state !== 'windup') return;
    var sx = Math.round(this.x - camX);
    var sy = Math.round(this.y - camY);
    ctx.save();
    if (this.kind === 'ranged') {
      ctx.strokeStyle = 'rgba(255, 110, 230, 0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy - 10);
      ctx.lineTo(sx + Math.cos(this.aimAngle) * 185, sy - 10 + Math.sin(this.aimAngle) * 185);
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(255, 65, 95, 0.35)';
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.arc(sx, sy, this.atkR + 4, this.aimAngle - 0.8, this.aimAngle + 0.8);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  };

  Enemy.prototype.collectYSorted = function (outList, sprites) {
    if (!this.alive || !this.active) return;
    var self = this;
    var anim = 'idle';
    var frame = 0;
    if (this.hurtTimer > 0) anim = 'hurt';
    else if (this.state === 'windup') { anim = 'windup'; frame = Math.floor(this.animTimer * 10) % 2; }
    else if (this.state === 'attack') { anim = 'attack'; frame = 0; }
    else if (this.state === 'chase' || this.state === 'patrol') { anim = 'walk'; frame = Math.floor(this.animTimer * 7) % 4; }
    else frame = Math.floor(this.animTimer * 3) % 2;

    outList.push({
      sortY: this.y,
      draw: function (ctx, camX, camY) {
        sprites.drawEnemy(ctx, self.typeId, self.x - camX, self.y - camY, {
          dir: self.facing,
          anim: anim,
          frame: frame,
          tint: self.flashTimer > 0 ? '#ffffff' : null,
          alpha: 1
        });
        if (self.state === 'windup') {
          sprites.drawIcon(ctx, 'alert', self.x - camX, self.y - 38 - camY, 0, 1);
        }
        if (self.hp < self.maxHp) {
          var bx = Math.round(self.x - 10 - camX);
          var by = Math.round(self.y - 34 - camY);
          ctx.fillStyle = '#0c0812';
          ctx.fillRect(bx, by, 20, 3);
          ctx.fillStyle = self.spark || '#ff4769';
          ctx.fillRect(bx + 1, by + 1, Math.max(1, Math.round(18 * (self.hp / self.maxHp))), 1);
        }
      }
    });
  };

  // --- REGIONAL MINI-BOSS ---
  function MiniBoss(def) {
    this.id = def.id;
    this.name = def.name;
    this.biome = def.biome;
    this.x = def.x;
    this.y = def.y;
    this.spawnX = def.x;
    this.spawnY = def.y;
    this.radius = 16;
    this.w = 24;
    this.h = 24;
    this.maxHp = def.maxHp;
    this.hp = this.maxHp;
    this.dmg = def.dmg;
    this.speed = def.speed;
    this.tuviValue = def.tuvi;
    this.spark = def.spark;

    this.facing = 'down';
    this.aimAngle = Math.PI * 0.5;
    this.state = 'idle';
    this.stateTimer = 0.7;
    this.skillIdx = 0;
    this.currentSkillLabel = '';
    this.flashTimer = 0;
    this.animTimer = 0;
    this.active = false;
    this.alive = true;
    this.isBoss = false;
    this.isMiniBoss = true;
  }

  MiniBoss.prototype.takeDamage = function (dmg, knockX, knockY, isCrit, game) {
    if (!this.alive) return;
    this.hp = Math.max(0, this.hp - dmg);
    this.flashTimer = 0.1;
    game.vfx.emitSparks(this.x, this.y - 20, isCrit ? '#ffe052' : this.spark, isCrit ? 12 : 8, 140);
    game.vfx.addFloatNumber(this.x, this.y - 42, dmg, isCrit ? 'crit' : 'normal');
    if (this.hp <= 0) {
      this.alive = false;
      this.active = false;
      this.currentSkillLabel = '';
      game.onMiniBossDefeated(this);
    }
  };

  MiniBoss.prototype.update = function (dt, player, world, game) {
    if (!this.alive) return;
    this.animTimer += dt;
    if (this.flashTimer > 0) this.flashTimer -= dt;

    var d = dist(this.x, this.y, player.x, player.y);
    if (!this.active) {
      if (d < 230 && !player.dead) {
        this.active = true;
        game.audio.miniBossRoar();
        game.ui.showToast('TIỂU BOSS: ' + this.name.toUpperCase() + '!', 2.0);
      }
      return;
    }

    if (d > 480 || player.dead) {
      this.active = false;
      this.currentSkillLabel = '';
      return;
    }

    var ang = angleTo(this.x, this.y, player.x, player.y);
    if (this.state === 'idle') {
      this.currentSkillLabel = '';
      this.aimAngle = ang;
      this.facing = dirFromAngle(ang);
      if (d > 64) {
        world.resolveMove(this, Math.cos(ang) * this.speed * dt, Math.sin(ang) * this.speed * dt, false, true);
      }
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        var useRing = (this.skillIdx % 2 === 1);
        this.skillIdx++;
        if (useRing) {
          this.state = 'telegraph2';
          this.stateTimer = 0.65;
          this.currentSkillLabel = 'BÁT PHƯƠNG LINH TRẢM';
        } else {
          this.state = 'telegraph1';
          this.stateTimer = 0.55;
          this.currentSkillLabel = 'TRỌNG KIẾM PHÁ';
        }
        game.audio.bossTelegraph(useRing ? 'rain' : 'sweep');
      }
    } else if (this.state === 'telegraph1') {
      this.aimAngle = ang;
      this.facing = dirFromAngle(ang);
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.state = 'attack1';
        this.stateTimer = 0.25;
        game.vfx.emitSparks(this.x, this.y - 12, this.spark, 12, 130);
        if (dist(this.x, this.y, player.x, player.y) <= 68) {
          player.takeDamage(this.dmg, Math.cos(this.aimAngle), Math.sin(this.aimAngle), game, world);
        }
        game.spawnProjectile(new Projectile({
          x: this.x + Math.cos(this.aimAngle) * 16,
          y: this.y + Math.sin(this.aimAngle) * 16,
          vx: Math.cos(this.aimAngle) * 210,
          vy: Math.sin(this.aimAngle) * 210,
          angle: this.aimAngle,
          radius: 12,
          dmg: Math.round(this.dmg * 0.85),
          range: 240,
          fromPlayer: false,
          kind: this.biome === 'ice' ? 'iceShard' : (this.biome === 'fire' ? 'fireOrb' : 'jadeDart')
        }));
      }
    } else if (this.state === 'attack1' || this.state === 'attack2') {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.state = 'idle';
        this.stateTimer = 0.9;
      }
    } else if (this.state === 'telegraph2') {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.state = 'attack2';
        this.stateTimer = 0.3;
        var pKind = this.biome === 'ice' ? 'iceShard' : (this.biome === 'fire' ? 'fireOrb' : 'jadeDart');
        for (var k = 0; k < 6; k++) {
          var ka = (k * Math.PI * 2) / 6;
          game.spawnProjectile(new Projectile({
            x: this.x + Math.cos(ka) * 16,
            y: this.y + Math.sin(ka) * 16,
            vx: Math.cos(ka) * 175,
            vy: Math.sin(ka) * 175,
            angle: ka,
            radius: 10,
            dmg: Math.round(this.dmg * 0.8),
            range: 220,
            fromPlayer: false,
            kind: pKind
          }));
        }
      }
    }
  };

  MiniBoss.prototype.drawTelegraph = function (ctx, camX, camY) {
    if (!this.alive || !this.active) return;
    var sx = Math.round(this.x - camX);
    var sy = Math.round(this.y - camY);
    if (this.state === 'telegraph1') {
      ctx.fillStyle = 'rgba(255, 71, 105, 0.32)';
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.arc(sx, sy, 68, this.aimAngle - 0.95, this.aimAngle + 0.95);
      ctx.closePath();
      ctx.fill();
    } else if (this.state === 'telegraph2') {
      TK.Sprites.drawPixelCircle(ctx, sx, sy, 58, '#ffcf54', 0.7);
    }
  };

  MiniBoss.prototype.collectYSorted = function (outList, sprites) {
    if (!this.alive) return;
    var self = this;
    var anim = this.state === 'idle' ? 'walk' : this.state;
    var frame = Math.floor(this.animTimer * 6) % 2;
    outList.push({
      sortY: this.y,
      draw: function (ctx, camX, camY) {
        sprites.drawMiniBoss(ctx, self.id, self.x - camX, self.y - camY, {
          dir: self.facing,
          anim: anim,
          frame: frame,
          tint: self.flashTimer > 0 ? '#ffffff' : null,
          alpha: 1
        });
      }
    });
  };

  // --- FINAL BOSS: HỘ PHÁP MA TƯỚNG ---
  function FinalBoss(def) {
    this.id = def.id;
    this.name = def.name;
    this.biome = def.biome;
    this.x = def.x;
    this.y = def.y;
    this.radius = 22;
    this.w = 34;
    this.h = 34;
    this.maxHp = def.maxHp;
    this.hp = this.maxHp;
    this.dmgSweep = def.dmgSweep;
    this.dmgDash = def.dmgDash;
    this.dmgRain = def.dmgRain;
    this.tuviValue = def.tuvi;

    this.facing = 'up';
    this.aimAngle = -Math.PI * 0.5;
    this.state = 'idle';
    this.stateTimer = 0.75;
    this.skillIndex = 0;
    this.skillOrder = ['sweep', 'dash', 'rain'];
    this.currentSkillLabel = '';
    this.dashVx = 0;
    this.dashVy = 0;
    this.dashHitDone = false;
    this.rainSpots = [];
    this.sweepWaveRadius = 0;
    this.sweepWaveHit = false;
    this.flashTimer = 0;
    this.animTimer = 0;
    this.afterimageTimer = 0;
    this.active = false;
    this.alive = true;
    this.isBoss = true;
    this.isMiniBoss = false;
  }

  FinalBoss.prototype.activate = function (game) {
    if (this.active || !this.alive) return;
    this.active = true;
    this.state = 'idle';
    this.stateTimer = 0.75;
    game.audio.bossRoar();
    game.addShake(6, 0.4);
    game.vfx.addShockwave(this.x, this.y, 96, '#ff3b5c', 0.45);
    game.ui.showToast('HỘ PHÁP MA TƯỚNG XUẤT HIỆN!', 2.4);
  };

  FinalBoss.prototype.takeDamage = function (dmg, knockX, knockY, isCrit, game) {
    if (!this.alive || !this.active) return;
    this.hp = Math.max(0, this.hp - dmg);
    this.flashTimer = 0.1;
    game.vfx.emitSparks(this.x, this.y - 26, isCrit ? '#ffe052' : '#ff4769', isCrit ? 13 : 8, 145);
    game.vfx.addFloatNumber(this.x, this.y - 52, dmg, isCrit ? 'crit' : 'normal');
    if (this.hp <= 0) {
      this.alive = false;
      this.active = false;
      this.currentSkillLabel = '';
      this.rainSpots = [];
      game.onFinalBossDefeated(this);
    }
  };

  FinalBoss.prototype.update = function (dt, player, world, game) {
    if (!this.alive || !this.active) return;
    this.animTimer += dt;
    if (this.flashTimer > 0) this.flashTimer -= dt;
    if (this.afterimageTimer > 0) this.afterimageTimer -= dt;

    var rageMult = this.hp < this.maxHp * 0.5 ? 0.84 : 1.0;
    var ang = angleTo(this.x, this.y, player.x, player.y);
    var d = dist(this.x, this.y, player.x, player.y);

    if (this.state === 'idle') {
      this.currentSkillLabel = '';
      this.aimAngle = ang;
      this.facing = dirFromAngle(ang);
      if (d > 82) {
        world.resolveMove(this, Math.cos(ang) * 58 * dt, Math.sin(ang) * 58 * dt, false, true);
      }
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        var sk = this.skillOrder[this.skillIndex % this.skillOrder.length];
        this.skillIndex++;
        if (sk === 'sweep') {
          this.state = 'teleSweep';
          this.stateTimer = 0.72 * rageMult;
          this.currentSkillLabel = 'ĐỊA TRẢM';
        } else if (sk === 'dash') {
          this.state = 'teleDash';
          this.stateTimer = 0.66 * rageMult;
          this.currentSkillLabel = 'MA ẢNH XUNG TRẢM';
        } else {
          this.state = 'teleRain';
          this.stateTimer = 0.82 * rageMult;
          this.currentSkillLabel = 'VẠN MA KIẾM VŨ';
          this.rainSpots = [];
          var bp = TK.CFG.BOSS_PLAZA;
          for (var r = 0; r < 6; r++) {
            var rx = bp.x + 88 + ((r * 197 + Math.round(player.x)) % (bp.w - 176));
            var ry = bp.y + 72 + ((r * 131 + Math.round(player.y)) % (bp.h - 144));
            this.rainSpots.push({ x: rx, y: ry });
          }
        }
        game.audio.bossTelegraph(sk);
      }
    } else if (this.state === 'teleSweep') {
      this.aimAngle = ang;
      this.facing = dirFromAngle(ang);
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.state = 'sweep';
        this.stateTimer = 0.48;
        this.sweepWaveRadius = 24;
        this.sweepWaveHit = false;
        game.addShake(5.5, 0.25);
        game.vfx.emitBossImpact(this.x, this.y);
        // Also send 3 low crimson bossWaves forward!
        for (var w = -1; w <= 1; w++) {
          var wa = this.aimAngle + w * 0.34;
          game.spawnProjectile(new Projectile({
            x: this.x + Math.cos(wa) * 24,
            y: this.y + Math.sin(wa) * 24,
            vx: Math.cos(wa) * 230,
            vy: Math.sin(wa) * 230,
            angle: wa,
            radius: 14,
            dmg: this.dmgSweep,
            range: 420,
            fromPlayer: false,
            lowGround: true,
            kind: 'bossWave'
          }));
        }
      }
    } else if (this.state === 'sweep') {
      this.stateTimer -= dt;
      this.sweepWaveRadius += 280 * dt;
      if (!this.sweepWaveHit && Math.abs(d - this.sweepWaveRadius) <= 24 && player.flyZ < 10) {
        if (player.takeDamage(this.dmgSweep, Math.cos(ang), Math.sin(ang), game, world)) {
          this.sweepWaveHit = true;
        }
      }
      if (this.stateTimer <= 0) {
        this.state = 'idle';
        this.stateTimer = 0.78 * rageMult;
      }
    } else if (this.state === 'teleDash') {
      this.aimAngle = ang;
      this.facing = dirFromAngle(ang);
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.state = 'dash';
        this.stateTimer = 0.42;
        this.dashVx = Math.cos(this.aimAngle) * 375;
        this.dashVy = Math.sin(this.aimAngle) * 375;
        this.dashHitDone = false;
        game.audio.dash();
        game.vfx.emitDust(this.x, this.y, 10);
      }
    } else if (this.state === 'dash') {
      this.stateTimer -= dt;
      world.resolveMove(this, this.dashVx * dt, this.dashVy * dt, false, true);
      if (this.afterimageTimer <= 0 && TK.Sprites) {
        var refB = TK.Sprites.getFrameRef('boss', 'boss_final', this.facing, 'dash', 0, {});
        game.vfx.addAfterimage(refB, this.x, this.y, 0, '#ff3b5c', 0.55);
        this.afterimageTimer = 0.04;
      }
      if (!this.dashHitDone && dist(this.x, this.y, player.x, player.y) <= 32) {
        if (player.takeDamage(this.dmgDash, Math.cos(this.aimAngle), Math.sin(this.aimAngle), game, world)) {
          this.dashHitDone = true;
        }
      }
      if (this.stateTimer <= 0) {
        this.state = 'idle';
        this.stateTimer = 0.82 * rageMult;
        game.addShake(4, 0.18);
      }
    } else if (this.state === 'teleRain') {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.state = 'castRain';
        this.stateTimer = 0.44;
        game.addShake(5.5, 0.25);
        for (var ri = 0; ri < this.rainSpots.length; ri++) {
          var sp = this.rainSpots[ri];
          game.spawnProjectile(new Projectile({
            x: sp.x,
            y: sp.y - 180,
            vx: 0,
            vy: 330,
            angle: Math.PI * 0.5,
            radius: 14,
            dmg: this.dmgRain,
            range: 240,
            fromPlayer: false,
            targetY: sp.y,
            kind: 'skySword'
          }));
        }
      }
    } else if (this.state === 'castRain') {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.rainSpots = [];
        this.state = 'idle';
        this.stateTimer = 0.85 * rageMult;
      }
    }
  };

  FinalBoss.prototype.drawTelegraph = function (ctx, camX, camY) {
    if (!this.alive || !this.active) return;
    var sx = Math.round(this.x - camX);
    var sy = Math.round(this.y - camY);
    var blink = Math.floor(this.animTimer * 16) % 2 === 0;
    var alpha = blink ? 0.55 : 0.28;

    if (this.state === 'teleSweep') {
      TK.Sprites.drawPixelCircle(ctx, sx, sy, 140, '#ff3b5c', alpha);
      ctx.fillStyle = 'rgba(255, 59, 92, 0.2)';
      ctx.beginPath(); ctx.arc(sx, sy, 140, 0, Math.PI * 2); ctx.fill();
    } else if (this.state === 'sweep') {
      TK.Sprites.drawPixelCircle(ctx, sx, sy, Math.round(this.sweepWaveRadius), '#ff6b8b', 0.9);
    } else if (this.state === 'teleDash') {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 65, 95, ' + (alpha + 0.2) + ')';
      ctx.lineWidth = 22;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + Math.cos(this.aimAngle) * 165, sy + Math.sin(this.aimAngle) * 165);
      ctx.stroke();
      ctx.strokeStyle = '#ff9cb0';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    } else if (this.state === 'teleRain') {
      for (var i = 0; i < this.rainSpots.length; i++) {
        var sp = this.rainSpots[i];
        var rx = Math.round(sp.x - camX);
        var ry = Math.round(sp.y - camY);
        ctx.fillStyle = 'rgba(255, 64, 96, 0.24)';
        ctx.beginPath(); ctx.ellipse(rx, ry, 20, 12, 0, 0, Math.PI * 2); ctx.fill();
        TK.Sprites.drawPixelCircle(ctx, rx, ry, 18, '#ffcf54', alpha + 0.2);
      }
    }
  };

  FinalBoss.prototype.collectYSorted = function (outList, sprites) {
    if (!this.alive) return;
    var self = this;
    var anim = this.state === 'idle' ? 'walk' : this.state;
    var frame = Math.floor(this.animTimer * 7) % 3;
    outList.push({
      sortY: this.y,
      draw: function (ctx, camX, camY) {
        sprites.drawBoss(ctx, self.x - camX, self.y - camY, {
          dir: self.facing,
          anim: anim,
          frame: frame,
          tint: self.flashTimer > 0 ? '#ffffff' : null,
          alpha: 1
        });
      }
    });
  };

  TK.Player = Player;
  TK.Projectile = Projectile;
  TK.TuViOrb = TuViOrb;
  TK.Chest = Chest;
  TK.Enemy = Enemy;
  TK.MiniBoss = MiniBoss;
  TK.FinalBoss = FinalBoss;
})(window.TK = window.TK || {});
