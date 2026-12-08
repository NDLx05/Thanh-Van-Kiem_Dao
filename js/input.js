(function (TK) {
  'use strict';

  function InputManager(game) {
    this.game = game;
    this.keys = {};
    this.inputMode = 'desktop'; // 'desktop' | 'touch'
    this.portraitBlocked = false;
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

  InputManager.prototype.setInputMode = function (mode) {
    this.inputMode = mode === 'touch' ? 'touch' : 'desktop';
    if (this.el.touchControls) {
      this.el.touchControls.classList.toggle('hidden', this.inputMode !== 'touch');
    }
    if (this.el.hints) {
      this.el.hints.classList.toggle('hidden', this.inputMode === 'touch');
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
      self.joy.active = false;
      self.joy.dx = 0;
      self.joy.dy = 0;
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
        var rect = self.el.joyBase.getBoundingClientRect();
        self.joy.active = true;
        self.joy.pointerId = e.pointerId;
        self.joy.originX = rect.left + rect.width * 0.5;
        self.joy.originY = rect.top + rect.height * 0.5;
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
        self.joy.dx = 0;
        self.joy.dy = 0;
        if (self.el.joyKnob) self.el.joyKnob.style.transform = 'translate(0px, 0px)';
      };
      jz.addEventListener('pointerup', endJoy);
      jz.addEventListener('pointercancel', endJoy);
    }

    function bindActionBtn(btn, fn) {
      if (!btn) return;
      btn.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        e.stopPropagation();
        self.setInputMode('touch');
        self.game.audio.unlock();
        if (self.game.mode !== 'playing' || self.portraitBlocked) return;
        fn();
      });
      btn.addEventListener('click', function (e) {
        // Prevent synthetic mouse click double-firing after pointerdown!
        e.preventDefault();
        e.stopPropagation();
      });
    }

    bindActionBtn(this.el.btnAtk, function () {
      self.game.player.startAttack(self.game, self.getSoftAimAngle(TK.CFG.SOFT_AIM_RANGE));
    });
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
    if (d > maxR) {
      dx = (dx / d) * maxR;
      dy = (dy / d) * maxR;
    }
    this.joy.dx = dx / maxR;
    this.joy.dy = dy / maxR;
    if (this.el.joyKnob) {
      this.el.joyKnob.style.transform = 'translate(' + Math.round(dx) + 'px, ' + Math.round(dy) + 'px)';
    }
  };

  InputManager.prototype.updateMoveAxes = function () {
    var kx = ((this.keys.KeyD || this.keys.ArrowRight) ? 1 : 0) - ((this.keys.KeyA || this.keys.ArrowLeft) ? 1 : 0);
    var ky = ((this.keys.KeyS || this.keys.ArrowDown) ? 1 : 0) - ((this.keys.KeyW || this.keys.ArrowUp) ? 1 : 0);
    if (this.joy.active && (Math.abs(this.joy.dx) > 0.1 || Math.abs(this.joy.dy) > 0.1)) {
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
