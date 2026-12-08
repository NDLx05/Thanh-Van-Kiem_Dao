(function (TK) {
  'use strict';

  function InputManager(game) {
    this.game = game;
    this.keys = {};
    this.inputMode = 'desktop'; // 'desktop' | 'touch'
    this.portraitBlocked = false;
    this.atkHeld = false;
    this._joyRestCenterX = 0;
    this._joyRestCenterY = 0;
    this.state = {
      moveX: 0,
      moveY: 0
    };

    this.joy = {
      active: false,
      pointerId: null,
      originX: 0,
      originY: 0,
      dx: 0,
      dy: 0,
      maxR: 34
    };

    this.el = {
      touchControls: document.getElementById('touch-controls'),
      joyZone: document.getElementById('touch-joy-zone'),
      joyBase: document.getElementById('touch-joy-base'),
      joyKnob: document.getElementById('touch-joy-knob'),
      btnAtk: document.getElementById('btn-touch-attack'),
      btnDash: document.getElementById('btn-touch-dash'),
      btnFly: document.getElementById('btn-touch-fly'),
      btnPill: document.getElementById('btn-touch-pill'),
      btnTransform: document.getElementById('btn-touch-transform'),
      btnInteract: document.getElementById('btn-touch-interact'),
      portraitOverlay: document.getElementById('portrait-overlay'),
      hints: document.getElementById('hud-hints')
    };

    this._initDeviceMode();
    this._bindKeyboardMouse();
    this._bindTouch();
    this.refreshLayout();
  }

  InputManager.prototype._isCoarseTouchDevice = function () {
    var coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    var hoverNone = window.matchMedia && window.matchMedia('(hover: none)').matches;
    var points = navigator.maxTouchPoints || 0;
    return !!(coarse || (hoverNone && points > 0));
  };

  InputManager.prototype._initDeviceMode = function () {
    if (this._isCoarseTouchDevice()) {
      this.setInputMode('touch');
    } else {
      this.setInputMode('desktop');
    }
    this.checkOrientation();
  };

  InputManager.prototype.refreshLayout = function () {
    if (!this.el.joyBase || this.joy.active) return;
    var rect = this.el.joyBase.getBoundingClientRect();
    if (rect.width > 0) {
      this._joyRestCenterX = rect.left + rect.width * 0.5;
      this._joyRestCenterY = rect.top + rect.height * 0.5;
    }
  };

  InputManager.prototype.setInputMode = function (mode) {
    this.inputMode = mode === 'touch' ? 'touch' : 'desktop';
    if (this.el.touchControls) {
      this.el.touchControls.classList.toggle('hidden', this.inputMode !== 'touch');
    }
    if (this.el.hints) {
      this.el.hints.classList.toggle('hidden', this.inputMode === 'touch');
    }
    if (this.inputMode === 'touch') {
      this.refreshLayout();
    }
  };

  InputManager.prototype.checkOrientation = function () {
    var isPortrait = window.innerHeight > window.innerWidth;
    var blocked = this._isCoarseTouchDevice() && isPortrait;
    this.portraitBlocked = blocked;
    if (this.el.portraitOverlay) {
      this.el.portraitOverlay.classList.toggle('hidden', !blocked);
    }
    return blocked;
  };

  InputManager.prototype.getSoftAimAngle = function (maxRange) {
    var g = this.game;
    var p = g.player;
    var range = maxRange || TK.CFG.SOFT_AIM_RANGE;
    var best = null;
    var bestD = range;
    var targets = g.getAllCombatTargets();
    for (var i = 0; i < targets.length; i++) {
      var t = targets[i];
      if (!t.alive) continue;
      var d = TK.dist(p.x, p.y, t.x, t.y);
      if (d <= bestD) {
        bestD = d;
        best = t;
      }
    }
    if (best) return TK.angleTo(p.x, p.y, best.x, best.y);
    return p.aimAngle;
  };

  InputManager.prototype._bindKeyboardMouse = function () {
    var self = this;

    window.addEventListener('keydown', function (e) {
      self.game.audio.unlock();
      var code = e.code;

      if (code === 'Tab' || code === 'Space' || code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight') {
        e.preventDefault();
      }

      if (self.inputMode !== 'desktop') {
        self.setInputMode('desktop');
      }

      if (self.portraitBlocked) return;

      // Global mute & modal shortcuts
      if (code === 'KeyN') {
        self.game.audio.toggleMute();
        self.game.savePrefs();
        self.game.ui.syncAudioButtons();
        return;
      }

      if (self.game.mode === 'title') {
        if (code === 'Enter' || code === 'Space') {
          self.game.startOrContinueFromTitle();
        }
        return;
      }

      if (code === 'Tab') {
        if (self.game.mode === 'playing' || self.game.mode === 'potential') {
          self.game.toggleModal('potential');
        }
        return;
      }

      if (code === 'KeyM') {
        if (self.game.mode === 'playing' || self.game.mode === 'worldmap') {
          self.game.toggleModal('worldmap');
        }
        return;
      }

      if (code === 'Escape') {
        if (self.game.mode === 'potential' || self.game.mode === 'worldmap') {
          self.game.toggleModal(null);
        }
        return;
      }

      if (self.game.mode !== 'playing') return;

      if (!self.keys[code]) {
        if (code === 'Space' || code === 'ShiftLeft' || code === 'ShiftRight') {
          self.game.player.toggleFlight(self.game, self.game.world);
        } else if (code === 'KeyJ') {
          self.game.player.startAttack(self.game, self.getSoftAimAngle(TK.CFG.SOFT_AIM_RANGE));
        } else if (code === 'KeyK') {
          self.updateMoveAxes();
          self.game.player.startDash(self.game, self.state.moveX, self.state.moveY);
        } else if (code === 'KeyQ') {
          self.game.player.usePill(self.game);
        } else if (code === 'KeyR') {
          self.game.player.triggerTransform(self.game);
        } else if (code === 'KeyE') {
          self.game.triggerInteract();
        }
      }
      self.keys[code] = true;
    });

    window.addEventListener('keyup', function (e) {
      self.keys[e.code] = false;
    });

    window.addEventListener('blur', function () {
      self.keys = {};
      self.atkHeld = false;
      self.joy.active = false;
      self.joy.dx = 0;
      self.joy.dy = 0;
      if (self.el.joyBase) self.el.joyBase.style.transform = 'translate3d(0px, 0px, 0)';
      if (self.el.joyKnob) self.el.joyKnob.style.transform = 'translate3d(0px, 0px, 0)';
      var btns = [self.el.btnAtk, self.el.btnDash, self.el.btnFly, self.el.btnPill, self.el.btnTransform, self.el.btnInteract];
      for (var i = 0; i < btns.length; i++) {
        if (btns[i]) btns[i].classList.remove('pressed');
      }
      self.game.audio.setFlyingHum(false, false);
    });

    var canvas = this.game.canvas;
    canvas.addEventListener('mousedown', function (e) {
      self.game.audio.unlock();
      if (self.game.mode !== 'playing' || self.portraitBlocked) return;
      if (e.button === 0) {
        var rect = canvas.getBoundingClientRect();
        var sx = ((e.clientX - rect.left) / rect.width) * self.game.viewW;
        var sy = ((e.clientY - rect.top) / rect.height) * self.game.viewH;
        var wx = sx + self.game.camX;
        var wy = sy + self.game.camY;
        var ang = TK.angleTo(self.game.player.x, self.game.player.y - self.game.player.flyZ - 14, wx, wy);
        self.game.player.startAttack(self.game, ang);
      } else if (e.button === 2) {
        self.updateMoveAxes();
        self.game.player.startDash(self.game, self.state.moveX, self.state.moveY);
      }
    });
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  };

  InputManager.prototype._bindTouch = function () {
    var self = this;

    // Auto-switch to touch mode on any touch event
    window.addEventListener('touchstart', function () {
      self.game.audio.unlock();
      self.setInputMode('touch');
    }, { passive: true });

    var jz = this.el.joyZone;
    if (jz) {
      jz.addEventListener('pointerdown', function (e) {
        if (e.pointerType === 'mouse' && !self._isCoarseTouchDevice()) return;
        e.preventDefault();
        self.setInputMode('touch');
        self.game.audio.unlock();
        if (self.game.mode !== 'playing' || self.portraitBlocked) return;
        if (self._joyRestCenterX <= 0) self.refreshLayout();
        var restX = self._joyRestCenterX;
        var restY = self._joyRestCenterY;
        var dx0 = e.clientX - restX;
        var dy0 = e.clientY - restY;
        var d0 = Math.hypot(dx0, dy0);
        if (d0 > 44) {
          var offX = Math.max(-34, Math.min(34, dx0));
          var offY = Math.max(-34, Math.min(34, dy0));
          self.joy.originX = restX + offX;
          self.joy.originY = restY + offY;
          if (self.el.joyBase) {
            self.el.joyBase.style.transform = 'translate3d(' + Math.round(offX) + 'px, ' + Math.round(offY) + 'px, 0)';
          }
        } else {
          self.joy.originX = restX;
          self.joy.originY = restY;
          if (self.el.joyBase) {
            self.el.joyBase.style.transform = 'translate3d(0px, 0px, 0)';
          }
        }
        self.joy.active = true;
        self.joy.pointerId = e.pointerId;
        self._updateJoystick(e.clientX, e.clientY);
        if (jz.setPointerCapture) {
          try { jz.setPointerCapture(e.pointerId); } catch (err) {}
        }
      });

      jz.addEventListener('pointermove', function (e) {
        if (!self.joy.active || e.pointerId !== self.joy.pointerId) return;
        e.preventDefault();
        self._updateJoystick(e.clientX, e.clientY);
      });

      var endJoy = function (e) {
        if (!self.joy.active || e.pointerId !== self.joy.pointerId) return;
        self.joy.active = false;
        self.joy.pointerId = null;
        self.joy.dx = 0;
        self.joy.dy = 0;
        if (self.el.joyBase) self.el.joyBase.style.transform = 'translate3d(0px, 0px, 0)';
        if (self.el.joyKnob) self.el.joyKnob.style.transform = 'translate3d(0px, 0px, 0)';
      };
      jz.addEventListener('pointerup', endJoy);
      jz.addEventListener('pointercancel', endJoy);
      jz.addEventListener('lostpointercapture', endJoy);
    }

    function bindActionBtn(btn, fn, opts) {
      if (!btn) return;
      var holdAtk = !!(opts && opts.holdAtk);
      btn.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        e.stopPropagation();
        self.setInputMode('touch');
        self.game.audio.unlock();
        btn.classList.add('pressed');
        if (btn.setPointerCapture) {
          try { btn.setPointerCapture(e.pointerId); } catch (err) {}
        }
        if (holdAtk) self.atkHeld = true;
        if (self.game.mode !== 'playing' || self.portraitBlocked) return;
        fn();
      });
      var release = function () {
        btn.classList.remove('pressed');
        if (holdAtk) self.atkHeld = false;
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
      btn.addEventListener('click', function (e) {
        // Prevent synthetic mouse click double-firing after pointerdown!
        e.preventDefault();
        e.stopPropagation();
      });
    }

    bindActionBtn(this.el.btnAtk, function () {
      self.game.player.startAttack(self.game, self.getSoftAimAngle(TK.CFG.SOFT_AIM_RANGE));
    }, { holdAtk: true });
    bindActionBtn(this.el.btnDash, function () {
      self.updateMoveAxes();
      self.game.player.startDash(self.game, self.state.moveX, self.state.moveY);
    });
    bindActionBtn(this.el.btnFly, function () {
      self.game.player.toggleFlight(self.game, self.game.world);
    });
    bindActionBtn(this.el.btnPill, function () {
      self.game.player.usePill(self.game);
    });
    bindActionBtn(this.el.btnTransform, function () {
      self.game.player.triggerTransform(self.game);
    });
    bindActionBtn(this.el.btnInteract, function () {
      self.game.triggerInteract();
    });
  };

  InputManager.prototype._updateJoystick = function (cx, cy) {
    var dx = cx - this.joy.originX;
    var dy = cy - this.joy.originY;
    var d = Math.hypot(dx, dy);
    var maxR = this.joy.maxR;
    var vx = dx;
    var vy = dy;
    if (d > maxR) {
      vx = (dx / d) * maxR;
      vy = (dy / d) * maxR;
    }
    var norm = d / maxR;
    if (norm <= 0.08 || d === 0) {
      this.joy.dx = 0;
      this.joy.dy = 0;
    } else {
      var mag = Math.min(1, (norm - 0.08) / 0.57);
      this.joy.dx = (dx / d) * mag;
      this.joy.dy = (dy / d) * mag;
    }
    if (this.el.joyKnob) {
      this.el.joyKnob.style.transform = 'translate3d(' + Math.round(vx) + 'px, ' + Math.round(vy) + 'px, 0)';
    }
  };

  InputManager.prototype.updateMoveAxes = function () {
    var kx = ((this.keys.KeyD || this.keys.ArrowRight) ? 1 : 0) - ((this.keys.KeyA || this.keys.ArrowLeft) ? 1 : 0);
    var ky = ((this.keys.KeyS || this.keys.ArrowDown) ? 1 : 0) - ((this.keys.KeyW || this.keys.ArrowUp) ? 1 : 0);
    if (this.joy.active && (Math.abs(this.joy.dx) > 0.01 || Math.abs(this.joy.dy) > 0.01)) {
      this.state.moveX = this.joy.dx;
      this.state.moveY = this.joy.dy;
    } else {
      this.state.moveX = kx;
      this.state.moveY = ky;
    }
    return this.state;
  };

  TK.InputManager = InputManager;
})(window.TK = window.TK || {});
