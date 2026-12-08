(function (TK) {
  'use strict';

  function VFXSystem() {
    this.particles = [];
    this.afterimages = [];
    this.slashArcs = [];
    this.floatTexts = [];
    this.rings = [];
    this.weather = [];
    this.viewW = 480;
    this.viewH = 270;
    this.flashColor = '#ffffff';
    this.flashTimer = 0;
    this.flashDuration = 0.01;
    this._initWeather();
  }

  VFXSystem.prototype._initWeather = function () {
    this.weather = [];
    for (var i = 0; i < 42; i++) {
      this.weather.push({
        x: Math.random() * this.viewW,
        y: Math.random() * this.viewH,
        speed: 14 + Math.random() * 24,
        phase: Math.random() * Math.PI * 2,
        size: i % 3 === 0 ? 2 : 1
      });
    }
  };

  VFXSystem.prototype.setViewport = function (viewW, viewH) {
    this.viewW = viewW || 480;
    this.viewH = viewH || 270;
  };

  VFXSystem.prototype.reset = function () {
    this.particles = [];
    this.afterimages = [];
    this.slashArcs = [];
    this.floatTexts = [];
    this.rings = [];
    this.flashTimer = 0;
  };

  VFXSystem.prototype._pushParticle = function (p) {
    if (this.particles.length >= 240) this.particles.shift();
    this.particles.push(p);
  };

  VFXSystem.prototype.emitDust = function (x, y, count) {
    var n = count || 6;
    for (var i = 0; i < n; i++) {
      this._pushParticle({
        x: x + (Math.random() - 0.5) * 10,
        y: y + (Math.random() - 0.5) * 6,
        vx: (Math.random() - 0.5) * 45,
        vy: -10 - Math.random() * 24,
        life: 0.22 + Math.random() * 0.16,
        maxLife: 0.38,
        size: i % 2 === 0 ? 2 : 1,
        color: i % 2 === 0 ? '#c8d6eb' : '#7f93b2'
      });
    }
  };

  VFXSystem.prototype.emitSparks = function (x, y, color, count, speed) {
    var n = count || 10;
    var sp = speed || 140;
    for (var i = 0; i < n; i++) {
      var ang = Math.random() * Math.PI * 2;
      var spd = sp * (0.35 + Math.random() * 0.85);
      this._pushParticle({
        x: x,
        y: y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.16 + Math.random() * 0.2,
        maxLife: 0.36,
        size: Math.random() < 0.4 ? 2 : 1,
        color: i % 3 === 0 ? '#ffffff' : color
      });
    }
  };

  VFXSystem.prototype.emitHealAura = function (x, y) {
    for (var i = 0; i < 18; i++) {
      this._pushParticle({
        x: x + (Math.random() - 0.5) * 20,
        y: y - Math.random() * 14,
        vx: (Math.random() - 0.5) * 18,
        vy: -32 - Math.random() * 38,
        life: 0.4 + Math.random() * 0.25,
        maxLife: 0.65,
        size: i % 2 === 0 ? 2 : 1,
        color: i % 3 === 0 ? '#d9ffea' : '#4eff9b'
      });
    }
    this.addShockwave(x, y - 8, 28, '#5bffa4', 0.3);
  };

  VFXSystem.prototype.emitTransformBurst = function (x, y) {
    this.addShockwave(x, y - 12, 92, '#ffdf66', 0.42);
    this.addShockwave(x, y - 12, 60, '#ff4d6a', 0.32);
    this.flashScreen('#fff3b8', 0.2);
    for (var i = 0; i < 32; i++) {
      var ang = (i / 32) * Math.PI * 2;
      var spd = 95 + Math.random() * 170;
      this._pushParticle({
        x: x,
        y: y - 12,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.32 + Math.random() * 0.28,
        maxLife: 0.6,
        size: i % 2 === 0 ? 2 : 3,
        color: i % 3 === 0 ? '#ffffff' : (i % 2 === 0 ? '#ffe066' : '#ff4769')
      });
    }
  };

  VFXSystem.prototype.emitRealmBreakthrough = function (x, y, color) {
    this.addShockwave(x, y - 14, 72, color || '#ffd954', 0.45);
    this.emitSparks(x, y - 14, color || '#ffd954', 24, 150);
  };

  VFXSystem.prototype.emitTeleportBeam = function (x, y) {
    this.addShockwave(x, y, 56, '#5ceeff', 0.38);
    this.emitSparks(x, y - 10, '#7df8ff', 20, 120);
  };

  VFXSystem.prototype.emitQiAura = function (x, y, flyZ, isTransformed) {
    if (Math.random() > 0.65) return;
    this._pushParticle({
      x: x + (Math.random() - 0.5) * 14,
      y: y - (flyZ || 0) + (Math.random() - 0.5) * 6,
      vx: (Math.random() - 0.5) * 18,
      vy: 14 + Math.random() * 18,
      life: 0.2 + Math.random() * 0.16,
      maxLife: 0.36,
      size: 1,
      color: isTransformed ? '#ffcf54' : '#6cf0ff'
    });
  };

  VFXSystem.prototype.emitExhaustPuff = function (x, y) {
    for (var i = 0; i < 12; i++) {
      this._pushParticle({
        x: x + (Math.random() - 0.5) * 14,
        y: y - 12 + (Math.random() - 0.5) * 10,
        vx: (Math.random() - 0.5) * 42,
        vy: -18 - Math.random() * 24,
        life: 0.3 + Math.random() * 0.2,
        maxLife: 0.5,
        size: 2,
        color: i % 2 === 0 ? '#98a6bd' : '#ff7b8e'
      });
    }
  };

  VFXSystem.prototype.emitChestBurst = function (x, y) {
    this.addShockwave(x, y - 6, 36, '#66f2ff', 0.35);
    this.emitSparks(x, y - 8, '#ffe066', 18, 125);
  };

  VFXSystem.prototype.emitBossImpact = function (x, y) {
    this.addShockwave(x, y, 48, '#ff4769', 0.3);
    this.emitSparks(x, y, '#ff4769', 14, 150);
  };

  VFXSystem.prototype.addAfterimage = function (frameRef, x, y, flyZ, tintColor, alpha) {
    if (!frameRef || !frameRef.sheet) return;
    if (this.afterimages.length >= 24) this.afterimages.shift();
    this.afterimages.push({
      ref: frameRef,
      x: x,
      y: y - (flyZ || 0),
      tint: tintColor || '#5ceeff',
      alpha: alpha || 0.5,
      life: 0.18,
      maxLife: 0.18
    });
  };

  VFXSystem.prototype.addSlashArc = function (x, y, angleRad, step, isTransformed, realmIdx, branch) {
    if (this.slashArcs.length >= 12) this.slashArcs.shift();
    this.slashArcs.push({
      x: x,
      y: y,
      angleRad: angleRad,
      step: step,
      isTransformed: isTransformed,
      realmIdx: realmIdx || 0,
      branch: branch || 'none',
      life: step === 3 ? 0.18 : 0.14,
      maxLife: step === 3 ? 0.18 : 0.14
    });
  };

  VFXSystem.prototype.addFloatNumber = function (x, y, text, type) {
    if (this.floatTexts.length >= 40) this.floatTexts.shift();
    var color = '#ffffff';
    var scale = 1;
    if (type === 'crit') { color = '#ffe052'; scale = 2; }
    else if (type === 'heal') { color = '#52ff9b'; scale = 1; }
    else if (type === 'hurt') { color = '#ff576e'; scale = 1; }

    this.floatTexts.push({
      x: x + (Math.random() - 0.5) * 8,
      y: y,
      vy: type === 'crit' ? -46 : -36,
      text: String(text),
      color: color,
      scale: scale,
      life: 0.68,
      maxLife: 0.68
    });
  };

  VFXSystem.prototype.addShockwave = function (x, y, maxR, color, duration) {
    if (this.rings.length >= 10) this.rings.shift();
    this.rings.push({
      x: x,
      y: y,
      maxR: maxR,
      color: color,
      life: duration || 0.3,
      maxLife: duration || 0.3
    });
  };

  VFXSystem.prototype.flashScreen = function (color, duration) {
    this.flashColor = color || '#ffffff';
    this.flashDuration = duration || 0.16;
    this.flashTimer = this.flashDuration;
  };

  VFXSystem.prototype.update = function (dt, viewW, viewH, biomeId) {
    if (viewW && viewH) {
      this.viewW = viewW;
      this.viewH = viewH;
    }
    var i;
    var weatherStyle = (TK.CFG.BIOMES[biomeId] || TK.CFG.BIOMES.town).weather;

    for (i = 0; i < this.weather.length; i++) {
      var w = this.weather[i];
      w.phase += dt * 2.4;
      if (weatherStyle === 'embers' || weatherStyle === 'sparks') {
        w.y -= w.speed * dt;
        w.x += Math.sin(w.phase) * 14 * dt;
        if (w.y < -4) { w.y = this.viewH + 4; w.x = Math.random() * this.viewW; }
      } else {
        w.y += w.speed * dt;
        w.x += (-12 + Math.sin(w.phase) * 10) * dt;
        if (w.y > this.viewH + 4) { w.y = -4; w.x = Math.random() * this.viewW; }
        if (w.x < -4) w.x = this.viewW + 4;
      }
    }

    for (i = this.particles.length - 1; i >= 0; i--) {
      var p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) { this.particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }

    for (i = this.afterimages.length - 1; i >= 0; i--) {
      this.afterimages[i].life -= dt;
      if (this.afterimages[i].life <= 0) this.afterimages.splice(i, 1);
    }

    for (i = this.slashArcs.length - 1; i >= 0; i--) {
      this.slashArcs[i].life -= dt;
      if (this.slashArcs[i].life <= 0) this.slashArcs.splice(i, 1);
    }

    for (i = this.floatTexts.length - 1; i >= 0; i--) {
      var f = this.floatTexts[i];
      f.life -= dt;
      if (f.life <= 0) { this.floatTexts.splice(i, 1); continue; }
      f.y += f.vy * dt;
      f.vy *= 0.92;
    }

    for (i = this.rings.length - 1; i >= 0; i--) {
      this.rings[i].life -= dt;
      if (this.rings[i].life <= 0) this.rings.splice(i, 1);
    }

    if (this.flashTimer > 0) this.flashTimer = Math.max(0, this.flashTimer - dt);
  };

  VFXSystem.prototype.drawAfterimages = function (ctx, camX, camY) {
    for (var i = 0; i < this.afterimages.length; i++) {
      var ai = this.afterimages[i];
      var r = ai.life / ai.maxLife;
      TK.Sprites.drawFrameFast(ctx, ai.ref, ai.x - camX, ai.y - camY, ai.alpha * r);
    }
  };

  VFXSystem.prototype.drawWorld = function (ctx, camX, camY) {
    var i;
    for (i = 0; i < this.rings.length; i++) {
      var rg = this.rings[i];
      var prog = 1 - rg.life / rg.maxLife;
      var rad = Math.round(rg.maxR * prog);
      TK.Sprites.drawPixelCircle(ctx, rg.x - camX, rg.y - camY, rad, rg.color, Math.max(0, 1 - prog));
    }

    for (i = 0; i < this.slashArcs.length; i++) {
      var s = this.slashArcs[i];
      var t = s.life / s.maxLife;
      TK.Sprites.drawSlashArc(ctx, s.x - camX, s.y - camY, s.angleRad, s.step, 0, s.isTransformed, Math.min(1, t * 1.4), s.realmIdx, s.branch);
    }

    for (i = 0; i < this.particles.length; i++) {
      var p = this.particles[i];
      ctx.globalAlpha = Math.min(1, (p.life / p.maxLife) * 1.4);
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x - camX), Math.round(p.y - camY), p.size, p.size);
    }

    for (i = 0; i < this.floatTexts.length; i++) {
      var ft = this.floatTexts[i];
      ctx.globalAlpha = Math.min(1, (ft.life / ft.maxLife) * 1.5);
      TK.drawPixelText(ctx, ft.text, ft.x - camX, ft.y - camY, ft.color, ft.scale);
    }
    ctx.globalAlpha = 1;
  };

  VFXSystem.prototype.drawWeather = function (ctx, viewW, viewH, biomeId) {
    var style = (TK.CFG.BIOMES[biomeId] || TK.CFG.BIOMES.town).weather;
    for (var i = 0; i < this.weather.length; i++) {
      var w = this.weather[i];
      var x = Math.round(w.x);
      var y = Math.round(w.y);
      if (style === 'leaves') {
        ctx.fillStyle = 'rgba(91, 230, 156, 0.55)';
        ctx.fillRect(x, y, 3, 1);
        ctx.fillRect(x + 1, y + 1, 2, 1);
      } else if (style === 'snow') {
        ctx.fillStyle = 'rgba(220, 245, 255, 0.72)';
        ctx.fillRect(x, y, w.size, w.size);
      } else if (style === 'embers') {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 148, 48, 0.78)' : 'rgba(255, 224, 102, 0.72)';
        ctx.fillRect(x, y, w.size, w.size);
      } else if (style === 'sparks') {
        ctx.fillStyle = 'rgba(255, 71, 120, 0.65)';
        ctx.fillRect(x, y, w.size, w.size);
      } else {
        // Town petals / gentle cyan spirit motes
        ctx.fillStyle = i % 2 === 0 ? 'rgba(125, 244, 255, 0.45)' : 'rgba(255, 224, 240, 0.4)';
        ctx.fillRect(x, y, 2, 2);
      }
    }
  };

  VFXSystem.prototype.drawScreenOverlay = function (ctx, viewW, viewH) {
    if (this.flashTimer <= 0) return;
    ctx.save();
    ctx.globalAlpha = (this.flashTimer / this.flashDuration) * 0.4;
    ctx.fillStyle = this.flashColor;
    ctx.fillRect(0, 0, viewW || this.viewW, viewH || this.viewH);
    ctx.restore();
  };

  TK.VFXSystem = VFXSystem;
})(window.TK = window.TK || {});
