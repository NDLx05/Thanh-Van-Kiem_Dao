(function (TK) {
  'use strict';

  var TILE_KEYS = [
    'town_stone',    // 0
    'town_grass',    // 1
    'bamboo_ground', // 2
    'ice_ground',    // 3
    'fire_ground',   // 4
    'demon_ground',  // 5
    'wood_bridge',   // 6
    'wall_stone',    // 7 (WALL)
    'water',         // 8 (HAZARD)
    'lava',          // 9 (HAZARD)
    'ice_water'      // 10 (HAZARD)
  ];

  var BIOME_IDS = ['town', 'bamboo', 'ice', 'fire', 'demon'];
  var CELL_SIZE = 256;

  function hashCoords(a, b) {
    var h = (a * 374761393 + b * 668265263) | 0;
    h = (h ^ (h >> 13)) * 1274126177;
    return (h ^ (h >> 16)) >>> 0;
  }

  function World(sprites) {
    this.sprites = sprites;
    this.width = TK.CFG.WORLD_W;
    this.height = TK.CFG.WORLD_H;
    this.cols = TK.CFG.COLS;
    this.rows = TK.CFG.ROWS;
    this.tileSize = TK.CFG.TILE;

    this.tiles = new Uint8Array(this.cols * this.rows);
    this.biomes = new Uint8Array(this.cols * this.rows);
    this.fogCells = new Uint8Array(TK.CFG.FOG_COLS * TK.CFG.FOG_ROWS);

    this.waypoints = [];
    this.combatCircles = [];
    this.buildings = [];
    this.props = [];
    this.propGrid = {};
    this.propColliders = [];

    this.bossGateLocked = false;
    this.dayTime = TK.CFG.INITIAL_DAY_TIME;

    // 12-slot LRU 512x512 chunk cache
    this.chunkSlots = [];
    this.chunkMap = {};
    this.chunkTick = 0;

    this.worldOverviewCanvas = document.createElement('canvas');
    this.worldOverviewCanvas.width = this.cols;
    this.worldOverviewCanvas.height = this.rows;

    this.fogCanvas = document.createElement('canvas');
    this.fogCanvas.width = TK.CFG.FOG_COLS;
    this.fogCanvas.height = TK.CFG.FOG_ROWS;
    this._fogCtx = this.fogCanvas.getContext('2d');
    this._fogImgData = this._fogCtx.createImageData(TK.CFG.FOG_COLS, TK.CFG.FOG_ROWS);
    this._fogDirty = true;
    this._lastFogKey = '';
    this._exploredCount = 0;
    this._glowCache = {};

    this.reset();
  }

  World.prototype._idx = function (tx, ty) {
    return ty * this.cols + tx;
  };

  World.prototype._setTile = function (tx, ty, tileId) {
    if (tx < 0 || tx >= this.cols || ty < 0 || ty >= this.rows) return;
    this.tiles[ty * this.cols + tx] = tileId;
  };

  World.prototype._fillRectTiles = function (x0, y0, w, h, tileId) {
    for (var y = y0; y < y0 + h; y++) {
      for (var x = x0; x < x0 + w; x++) {
        this._setTile(x, y, tileId);
      }
    }
  };

  World.prototype._fillCircleTiles = function (wx, wy, radPx, tileId) {
    var cx = Math.floor(wx / 16);
    var cy = Math.floor(wy / 16);
    var r = Math.ceil(radPx / 16);
    for (var dy = -r; dy <= r; dy++) {
      for (var dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r) {
          this._setTile(cx + dx, cy + dy, tileId);
        }
      }
    }
  };

  World.prototype._computeBiomeForTile = function (tx, ty) {
    var wx = tx * 16 + 8;
    var wy = ty * 16 + 8;
    var tr = TK.CFG.TOWN_SAFE_RECT;
    if (wx >= tr.x && wx <= tr.x + tr.w && wy >= tr.y && wy <= tr.y + tr.h) return 0; // town
    if (wy < tr.y && Math.abs(wx - 2400) <= 1350) return 2; // ice (North)
    if (wy > tr.y + tr.h && Math.abs(wx - 2400) <= 1350) return 4; // demon (South)
    if (wx > tr.x + tr.w) return 1; // bamboo (East)
    if (wx < tr.x) return 3; // fire (West)
    if (wy < 1800) return 2;
    return 4;
  };

  World.prototype.reset = function () {
    var x, y, i;
    this.bossGateLocked = false;
    this.dayTime = TK.CFG.INITIAL_DAY_TIME;
    this.fogCells.fill(0);
    this._fogDirty = true;
    this._lastFogKey = '';
    this._exploredCount = 0;

    // 1. Assign base biome & ground tiles across 300x225
    var biomeGround = [1, 2, 3, 4, 5]; // town_grass, bamboo, ice, fire, demon
    for (y = 0; y < this.rows; y++) {
      for (x = 0; x < this.cols; x++) {
        var b = this._computeBiomeForTile(x, y);
        var idx = y * this.cols + x;
        this.biomes[idx] = b;
        this.tiles[idx] = biomeGround[b];
      }
    }

    // 2. Town courtyard & 4 cardinal stone roads
    this._fillRectTiles(128, 98, 44, 32, 0); // Plaza stone (2048..2752, 1568..2080)
    // Roads N/S/W/E
    this._fillRectTiles(146, 20, 8, 170, 0);
    this._fillRectTiles(28, 109, 248, 8, 0);

    // 3. East: Trúc Hải Mê Lâm winding river + wooden bridges + island chests
    for (y = 74; y <= 156; y++) {
      var rx = 236 + Math.round(Math.sin(y * 0.14) * 3);
      this._fillRectTiles(rx, y, 5, 1, 8);
    }
    this._fillRectTiles(232, 109, 13, 8, 6); // Main wooden bridge across river on East road
    // Moat around chest_bamboo_2 (3864, 1320 -> tx=241, ty=82)
    this._fillCircleTiles(3864, 1320, 86, 8);
    this._fillCircleTiles(3864, 1320, 42, 2);
    // Moat around chest_bamboo_3 (4264, 2368 -> tx=266, ty=148)
    this._fillCircleTiles(4264, 2368, 92, 8);
    this._fillCircleTiles(4264, 2368, 44, 2);

    // Town Lotus Pond around chest_town_1 (2912, 1408)
    this._fillCircleTiles(2912, 1408, 94, 8);
    this._fillCircleTiles(2912, 1408, 42, 0);

    // 4. North: Hàn Băng Tuyết Cốc frozen lake & icy moat islands
    this._fillRectTiles(85, 24, 130, 24, 10);
    this._fillRectTiles(146, 20, 8, 56, 3); // solid ice bridge up to mb_ice (2400, 368)
    this._fillCircleTiles(2400, 368, 110, 3);
    // Frozen islands for chest_ice_2 (1568,520) & chest_ice_3 (3248,488)
    this._fillCircleTiles(1568, 520, 46, 3);
    this._fillCircleTiles(3248, 488, 92, 10);
    this._fillCircleTiles(3248, 488, 46, 3);

    // 5. West: Địa Hỏa Liệt Cốc 3 broken lava rivers/chasms requiring Ngự Kiếm!
    this._fillRectTiles(72, 74, 7, 78, 9);  // Lava River 1 (x=1152..1264)
    this._fillRectTiles(54, 74, 6, 78, 9);  // Lava River 2 (x=864..960)
    // Broken bridges across Lava River 1 & 2 (gap in middle forces Ngự Kiếm flight!)
    this._fillRectTiles(71, 110, 2, 6, 6);
    this._fillRectTiles(77, 110, 3, 6, 6);
    this._fillRectTiles(53, 110, 2, 6, 6);
    this._fillRectTiles(59, 110, 2, 6, 6);
    // Lava moats for chest_fire_2 (640,1232) & chest_fire_3 (704,2400)
    this._fillCircleTiles(640, 1232, 92, 9);
    this._fillCircleTiles(640, 1232, 44, 4);
    this._fillCircleTiles(704, 2400, 92, 9);
    this._fillCircleTiles(704, 2400, 44, 4);
    // Solid caldera arena for mb_fire (512, 1800)
    this._fillCircleTiles(512, 1800, 136, 4);

    // 6. South: Ma Đàn Cổ Điện & BOSS_PLAZA
    this._fillRectTiles(128, 181, 44, 35, 5); // BOSS_PLAZA stone arena
    // Boss Plaza perimeter walls with top gate opening (tx=142..158, ty=181)
    this._fillRectTiles(126, 179, 16, 2, 7);
    this._fillRectTiles(158, 179, 16, 2, 7);
    this._fillRectTiles(126, 179, 2, 38, 7);
    this._fillRectTiles(172, 179, 2, 38, 7);
    this._fillRectTiles(126, 215, 48, 2, 7);
    // Flanking lava/water moats for chest_demon_1 (1680, 2952) & chest_demon_2 (3120, 2952)
    this._fillCircleTiles(1680, 2952, 96, 9);
    this._fillCircleTiles(1680, 2952, 44, 5);
    this._fillCircleTiles(3120, 2952, 96, 9);
    this._fillCircleTiles(3120, 2952, 44, 5);

    // 7. Outer World Perimeter Walls (3 tiles thick)
    this._fillRectTiles(0, 0, this.cols, 3, 7);
    this._fillRectTiles(0, this.rows - 3, this.cols, 3, 7);
    this._fillRectTiles(0, 0, 3, this.rows, 7);
    this._fillRectTiles(this.cols - 3, 0, 3, this.rows, 7);

    // Guarantee solid footing around Spawn, Waypoints, Enemy Spawns & Mini-Bosses
    this._fillCircleTiles(TK.CFG.SPAWN.x, TK.CFG.SPAWN.y, 64, 0);
    for (i = 0; i < TK.CFG.WAYPOINTS.length; i++) {
      var wp = TK.CFG.WAYPOINTS[i];
      this._fillCircleTiles(wp.x, wp.y, 72, wp.biomeId === 'town' ? 0 : biomeGround[TK.CFG.BIOMES[wp.biomeId].index]);
    }
    for (i = 0; i < TK.CFG.ENEMY_SPAWNS.length; i++) {
      var es = TK.CFG.ENEMY_SPAWNS[i];
      var eb = TK.CFG.ENEMY_TYPES[es.type].biome;
      this._fillCircleTiles(es.x, es.y, 44, biomeGround[TK.CFG.BIOMES[eb].index]);
    }
    for (i = 0; i < TK.CFG.MINIBOSSES.length; i++) {
      var mb = TK.CFG.MINIBOSSES[i];
      this._fillCircleTiles(mb.x, mb.y, 110, biomeGround[TK.CFG.BIOMES[mb.biome].index]);
    }

    // 8. Waypoints & Combat Tụ Linh Trận circles
    this.waypoints = [];
    for (i = 0; i < TK.CFG.WAYPOINTS.length; i++) {
      var wd = TK.CFG.WAYPOINTS[i];
      this.waypoints.push({
        id: wd.id,
        biomeId: wd.biomeId,
        name: wd.name,
        x: wd.x,
        y: wd.y,
        circleR: wd.circleR,
        unlockR: wd.unlockR,
        unlocked: !!wd.initialUnlocked
      });
    }

    this.combatCircles = [
      { id: 'c_bamboo', x: 3960, y: 1800, r: 46 },
      { id: 'c_ice',    x: 2400, y: 560,  r: 46 },
      { id: 'c_fire',   x: 1040, y: 1800, r: 46 },
      { id: 'c_boss',   x: 2400, y: 3040, r: 46 }
    ];

    // 9. Props & Y-Sorted Buildings (zero blocking around spawns/waypoints/chests/portals)
    this.props = [];
    this.buildings = [];
    this.propGrid = {};

    var addProp = function (self, propId, px, py) {
      var meta = TK.Sprites.PROP_META[propId];
      if (!meta) return;
      var obj = { id: propId + '_' + self.props.length, propId: propId, x: px, y: py, meta: meta };
      self.props.push(obj);
      var gx = Math.floor(px / CELL_SIZE);
      var gy = Math.floor(py / CELL_SIZE);
      var key = gx + ',' + gy;
      if (!self.propGrid[key]) self.propGrid[key] = [];
      self.propGrid[key].push(obj);
    };

    // Grand Town Architecture (walkable BEHIND roofs via footY Y-sorting!)
    addProp(this, 'pavilion_main', 2400, 1664);
    addProp(this, 'pavilion_side', 2160, 1704);
    addProp(this, 'pavilion_side', 2640, 1704);
    addProp(this, 'archway_gate', 2400, 1312);
    addProp(this, 'archway_gate', 2400, 2320);

    // Town stone lanterns
    var lanternSpots = [
      [2304, 1756], [2496, 1756], [2304, 1920], [2496, 1920],
      [2080, 1744], [2720, 1744], [2340, 1460], [2460, 1460],
      [2340, 2140], [2460, 2140], [2340, 2720], [2460, 2720]
    ];
    for (i = 0; i < lanternSpots.length; i++) {
      addProp(this, 'stone_lantern', lanternSpots[i][0], lanternSpots[i][1]);
    }

    // Demon Altar & Pillars framing Final Boss Plaza
    addProp(this, 'demon_altar', 2400, 3400);
    addProp(this, 'demon_pillar', 2160, 3040);
    addProp(this, 'demon_pillar', 2640, 3040);
    addProp(this, 'demon_pillar', 2160, 3340);
    addProp(this, 'demon_pillar', 2640, 3340);

    // Natural biome scatter props (bamboo, snow pines, crystals, volcanic rocks, magma vents)
    for (var py = 128; py < this.height - 128; py += 144) {
      for (var px = 128; px < this.width - 128; px += 144) {
        var hVal = hashCoords(px, py);
        if ((hVal % 10) > 4) continue;
        var jx = px + ((hVal >> 4) % 56) - 28;
        var jy = py + ((hVal >> 10) % 56) - 28;
        if (!this._isClearForProp(jx, jy)) continue;
        var bIdx = this.biomes[Math.floor(jy / 16) * this.cols + Math.floor(jx / 16)];
        if (bIdx === 0) {
          addProp(this, (hVal % 2 === 0) ? 'bamboo_cluster_sm' : 'stone_lantern', jx, jy);
        } else if (bIdx === 1) {
          addProp(this, (hVal % 3 === 0) ? 'bamboo_cluster_lg' : 'bamboo_cluster_sm', jx, jy);
        } else if (bIdx === 2) {
          addProp(this, (hVal % 3 === 0) ? 'frost_crystal' : 'snow_pine', jx, jy);
        } else if (bIdx === 3) {
          addProp(this, (hVal % 3 === 0) ? 'magma_vent' : 'volcanic_rock', jx, jy);
        } else {
          addProp(this, 'demon_pillar', jx, jy);
        }
      }
    }

    // Invalidate chunks & bake world overview
    this.chunkSlots = [];
    this.chunkMap = {};
    this._bakeWorldOverview();
    this.revealFog(TK.CFG.SPAWN.x, TK.CFG.SPAWN.y, TK.CFG.FOG_RADIUS_GROUND);
  };

  World.prototype._isClearForProp = function (wx, wy) {
    // Keep roads, spawns, waypoints, chests, enemies, bosses, and water/lava clear
    if (Math.abs(wx - 2400) < 120 || Math.abs(wy - 1800) < 120) return false;
    if (this.getTileClassAt(wx, wy) !== TK.CFG.TILE_CLASS.SOLID) return false;
    var bp = TK.CFG.BOSS_PLAZA;
    if (wx >= bp.x - 40 && wx <= bp.x + bp.w + 40 && wy >= bp.y - 40 && wy <= bp.y + bp.h + 40) return false;
    var i;
    for (i = 0; i < TK.CFG.WAYPOINTS.length; i++) {
      if (Math.hypot(wx - TK.CFG.WAYPOINTS[i].x, wy - TK.CFG.WAYPOINTS[i].y) < 95) return false;
    }
    for (i = 0; i < TK.CFG.CHESTS.length; i++) {
      if (Math.hypot(wx - TK.CFG.CHESTS[i].x, wy - TK.CFG.CHESTS[i].y) < 70) return false;
    }
    for (i = 0; i < TK.CFG.ENEMY_SPAWNS.length; i++) {
      if (Math.hypot(wx - TK.CFG.ENEMY_SPAWNS[i].x, wy - TK.CFG.ENEMY_SPAWNS[i].y) < 64) return false;
    }
    for (i = 0; i < TK.CFG.MINIBOSSES.length; i++) {
      if (Math.hypot(wx - TK.CFG.MINIBOSSES[i].x, wy - TK.CFG.MINIBOSSES[i].y) < 140) return false;
    }
    return true;
  };

  World.prototype._bakeWorldOverview = function () {
    var ctx = this.worldOverviewCanvas.getContext('2d');
    var img = ctx.createImageData(this.cols, this.rows);
    var data = img.data;
    var tileCols = [
      [62, 78, 108],  // 0 town_stone
      [39, 88, 69],   // 1 town_grass
      [34, 79, 60],   // 2 bamboo_ground
      [65, 110, 152], // 3 ice_ground
      [78, 38, 36],   // 4 fire_ground
      [54, 31, 69],   // 5 demon_ground
      [135, 86, 46],  // 6 wood_bridge
      [25, 32, 48],   // 7 wall_stone
      [34, 118, 168], // 8 water
      [226, 86, 26],  // 9 lava
      [96, 185, 224]  // 10 ice_water
    ];
    for (var i = 0; i < this.tiles.length; i++) {
      var c = tileCols[this.tiles[i]] || tileCols[0];
      var p = i * 4;
      data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; data[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  };

  World.prototype.getTileAt = function (wx, wy) {
    var tx = Math.max(0, Math.min(this.cols - 1, Math.floor(wx / 16)));
    var ty = Math.max(0, Math.min(this.rows - 1, Math.floor(wy / 16)));
    return this.tiles[ty * this.cols + tx];
  };

  World.prototype.getTileClassAt = function (wx, wy) {
    if (wx < 0 || wx >= this.width || wy < 0 || wy >= this.height) return TK.CFG.TILE_CLASS.WALL;
    var t = this.getTileAt(wx, wy);
    if (t === 7) return TK.CFG.TILE_CLASS.WALL;
    if (t >= 8) return TK.CFG.TILE_CLASS.HAZARD;
    return TK.CFG.TILE_CLASS.SOLID;
  };

  World.prototype.getHazardKindAt = function (wx, wy) {
    var t = this.getTileAt(wx, wy);
    if (t === 8) return 'water';
    if (t === 9) return 'lava';
    if (t === 10) return 'ice_water';
    return null;
  };

  World.prototype.getBiomeAt = function (wx, wy) {
    var tx = Math.max(0, Math.min(this.cols - 1, Math.floor(wx / 16)));
    var ty = Math.max(0, Math.min(this.rows - 1, Math.floor(wy / 16)));
    return BIOME_IDS[this.biomes[ty * this.cols + tx]] || 'town';
  };

  World.prototype.getBiomeInfo = function (biomeId) {
    return TK.CFG.BIOMES[biomeId] || TK.CFG.BIOMES.town;
  };

  World.prototype.isPointSafeSolid = function (wx, wy, margin) {
    var m = margin || 8;
    var pts = [[wx, wy], [wx - m, wy - m], [wx + m, wy - m], [wx - m, wy + m], [wx + m, wy + m]];
    for (var i = 0; i < pts.length; i++) {
      if (this.getTileClassAt(pts[i][0], pts[i][1]) !== TK.CFG.TILE_CLASS.SOLID) return false;
    }
    return this._propPassable(wx - m, wy - m, m * 2, m * 2);
  };

  World.prototype.findNearestSafeSolid = function (wx, wy) {
    if (this.isPointSafeSolid(wx, wy, 10)) return { x: wx, y: wy };
    for (var r = 16; r <= 320; r += 16) {
      for (var a = 0; a < 16; a++) {
        var ang = (a / 16) * Math.PI * 2;
        var cx = Math.max(64, Math.min(this.width - 64, wx + Math.cos(ang) * r));
        var cy = Math.max(64, Math.min(this.height - 64, wy + Math.sin(ang) * r));
        if (this.isPointSafeSolid(cx, cy, 10)) {
          return { x: Math.round(cx), y: Math.round(cy) };
        }
      }
    }
    return { x: TK.CFG.SPAWN.x, y: TK.CFG.SPAWN.y };
  };

  World.prototype._propPassable = function (rx, ry, rw, rh) {
    var gx0 = Math.floor(rx / CELL_SIZE) - 1;
    var gx1 = Math.floor((rx + rw) / CELL_SIZE) + 1;
    var gy0 = Math.floor(ry / CELL_SIZE) - 1;
    var gy1 = Math.floor((ry + rh) / CELL_SIZE) + 1;
    for (var gy = gy0; gy <= gy1; gy++) {
      for (var gx = gx0; gx <= gx1; gx++) {
        var list = this.propGrid[gx + ',' + gy];
        if (!list) continue;
        for (var i = 0; i < list.length; i++) {
          var pr = list[i];
          var meta = pr.meta;
          var ox = pr.x - meta.anchorX;
          var oy = pr.y - meta.footY;
          if (meta.collRect) {
            var cr = meta.collRect;
            if (rx < ox + cr.x + cr.w && rx + rw > ox + cr.x && ry < oy + cr.y + cr.h && ry + rh > oy + cr.y) {
              return false;
            }
          } else if (meta.collRects) {
            for (var c = 0; c < meta.collRects.length; c++) {
              var crs = meta.collRects[c];
              if (rx < ox + crs.x + crs.w && rx + rw > ox + crs.x && ry < oy + crs.y + crs.h && ry + rh > oy + crs.y) {
                return false;
              }
            }
          }
        }
      }
    }
    return true;
  };

  World.prototype.isRectPassable = function (x, y, w, h, canFly, isEnemy) {
    if (x < 48 || x + w > this.width - 48 || y < 48 || y + h > this.height - 48) return false;
    var bp = TK.CFG.BOSS_PLAZA;
    if (this.bossGateLocked) {
      // Keep combatants inside Boss Plaza once gate seals
      if (y < bp.gateY + 8) return false;
      if (x < bp.x + 20 || x + w > bp.x + bp.w - 20 || y + h > bp.y + bp.h - 20) return false;
    }

    var tx0 = Math.floor(x / 16);
    var tx1 = Math.floor((x + w) / 16);
    var ty0 = Math.floor(y / 16);
    var ty1 = Math.floor((y + h) / 16);
    for (var ty = ty0; ty <= ty1; ty++) {
      for (var tx = tx0; tx <= tx1; tx++) {
        var t = this.tiles[ty * this.cols + tx];
        if (t === 7) return false; // WALL blocks everyone
        if (t >= 8 && !canFly) return false; // HAZARD blocks ground units
      }
    }

    if (!canFly && !this._propPassable(x, y, w, h)) return false;

    // Enemies stay out of safe center town
    if (isEnemy) {
      var tr = TK.CFG.TOWN_SAFE_RECT;
      if (x + w > tr.x && x < tr.x + tr.w && y + h > tr.y && y < tr.y + tr.h) return false;
    }
    return true;
  };

  World.prototype.resolveMove = function (ent, dx, dy, canFly, isEnemy) {
    var hw = ent.w ? ent.w * 0.5 : (ent.radius || 8);
    var hh = ent.h ? ent.h * 0.5 : (ent.radius || 8);
    if (dx !== 0) {
      var nx = ent.x + dx;
      if (this.isRectPassable(nx - hw, ent.y - hh, hw * 2, hh * 2, canFly, isEnemy)) {
        ent.x = nx;
      }
    }
    if (dy !== 0) {
      var ny = ent.y + dy;
      if (this.isRectPassable(ent.x - hw, ny - hh, hw * 2, hh * 2, canFly, isEnemy)) {
        ent.y = ny;
      }
    }
  };

  World.prototype.isInSpiritCircle = function (wx, wy) {
    var i;
    for (i = 0; i < this.waypoints.length; i++) {
      if (Math.hypot(wx - this.waypoints[i].x, wy - this.waypoints[i].y) <= this.waypoints[i].circleR) {
        return true;
      }
    }
    for (i = 0; i < this.combatCircles.length; i++) {
      if (Math.hypot(wx - this.combatCircles[i].x, wy - this.combatCircles[i].y) <= this.combatCircles[i].r) {
        return true;
      }
    }
    return false;
  };

  World.prototype.unlockWaypoint = function (id, game) {
    for (var i = 0; i < this.waypoints.length; i++) {
      var wp = this.waypoints[i];
      if (wp.id === id && !wp.unlocked) {
        wp.unlocked = true;
        if (game) {
          game.audio.waypointUnlock();
          game.vfx.emitTeleportBeam(wp.x, wp.y);
          game.ui.showToast('Khai mở Trận Pháp: ' + wp.name + '!', 2.0);
          game.scheduleSave();
        }
        return true;
      }
    }
    return false;
  };

  World.prototype.getWaypointById = function (id) {
    for (var i = 0; i < this.waypoints.length; i++) {
      if (this.waypoints[i].id === id) return this.waypoints[i];
    }
    return null;
  };

  World.prototype.getUnlockedWaypoints = function () {
    var out = [];
    for (var i = 0; i < this.waypoints.length; i++) {
      if (this.waypoints[i].unlocked) out.push(this.waypoints[i].id);
    }
    return out;
  };

  World.prototype.canFastTravel = function () {
    return !this.bossGateLocked;
  };

  World.prototype.getNearestInteractable = function (x, y, radius, chests) {
    var r = radius || TK.CFG.INTERACT_RADIUS;
    var best = null;
    var bestD = r;
    if (chests) {
      for (var i = 0; i < chests.length; i++) {
        var ch = chests[i];
        if (ch.opened) continue;
        var d = Math.hypot(x - ch.x, y - ch.y);
        if (d <= bestD) {
          bestD = d;
          best = { type: 'chest', target: ch, label: 'Mở Rương (+' + ch.tuvi + ' Tu Vi)' };
        }
      }
    }
    if (!best) {
      for (var w = 0; w < this.waypoints.length; w++) {
        var wp = this.waypoints[w];
        var wd = Math.hypot(x - wp.x, y - wp.y);
        if (wd <= r) {
          best = { type: 'waypoint', target: wp, label: wp.unlocked ? 'Truyền Tống (' + wp.name + ')' : 'Khai mở Trận Pháp' };
          break;
        }
      }
    }
    return best;
  };

  World.prototype.revealFog = function (wx, wy, radius) {
    var c0 = Math.max(0, Math.floor((wx - radius) / TK.CFG.FOG_CELL));
    var c1 = Math.min(TK.CFG.FOG_COLS - 1, Math.floor((wx + radius) / TK.CFG.FOG_CELL));
    var r0 = Math.max(0, Math.floor((wy - radius) / TK.CFG.FOG_CELL));
    var r1 = Math.min(TK.CFG.FOG_ROWS - 1, Math.floor((wy + radius) / TK.CFG.FOG_CELL));
    var radSq = radius * radius;
    var changed = false;
    for (var r = r0; r <= r1; r++) {
      var rowOff = r * TK.CFG.FOG_COLS;
      for (var c = c0; c <= c1; c++) {
        var idx = rowOff + c;
        if (this.fogCells[idx]) continue;
        var cx = c * TK.CFG.FOG_CELL + TK.CFG.FOG_CELL * 0.5;
        var cy = r * TK.CFG.FOG_CELL + TK.CFG.FOG_CELL * 0.5;
        var dx = cx - wx;
        var dy = cy - wy;
        if (dx * dx + dy * dy <= radSq) {
          this.fogCells[idx] = 1;
          this._exploredCount++;
          changed = true;
        }
      }
    }
    if (changed) this._fogDirty = true;
  };

  World.prototype.getFogArray = function () { return this.fogCells; };
  World.prototype.setFogArray = function (arr) {
    if (!arr || arr.length !== this.fogCells.length) return;
    this.fogCells.set(arr);
    var cnt = 0;
    for (var i = 0; i < this.fogCells.length; i++) {
      if (this.fogCells[i]) cnt++;
    }
    this._exploredCount = cnt;
    this._fogDirty = true;
    this._lastFogKey = '';
  };

  World.prototype.getExploredPercent = function () {
    return Math.round((this._exploredCount / this.fogCells.length) * 100);
  };

  World.prototype.getDayPhase = function () {
    var t = this.dayTime;
    if (t < 0.25) return 'Bình Minh';
    if (t < 0.58) return 'Ban Ngày';
    if (t < 0.75) return 'Hoàng Hôn';
    return 'Ban Đêm';
  };

  World.prototype.setDayTime = function (t) {
    this.dayTime = ((Number(t) || 0) % 1 + 1) % 1;
  };

  World.prototype.setBossGateLocked = function (locked) {
    this.bossGateLocked = !!locked;
  };

  World.prototype.update = function (dt, player, game) {
    this.dayTime = (this.dayTime + dt / TK.CFG.DAY_CYCLE_DURATION) % 1;
    if (!player) return;

    var fKey = ((player.x / 40) | 0) + ',' + ((player.y / 40) | 0) + ',' + (player.isFlying ? 1 : 0);
    if (fKey !== this._lastFogKey) {
      this._lastFogKey = fKey;
      var fogR = player.isFlying ? TK.CFG.FOG_RADIUS_FLY : TK.CFG.FOG_RADIUS_GROUND;
      this.revealFog(player.x, player.y, fogR);
    }

    for (var i = 0; i < this.waypoints.length; i++) {
      var wp = this.waypoints[i];
      if (!wp.unlocked && Math.hypot(player.x - wp.x, player.y - wp.y) <= wp.unlockR) {
        this.unlockWaypoint(wp.id, game);
      }
    }
  };

  // --- 12-SLOT RECYCLED 512x512 CHUNK CACHE ---
  World.prototype._getChunk = function (cx, cy) {
    var key = cx + ',' + cy;
    this.chunkTick++;
    if (this.chunkMap[key]) {
      this.chunkMap[key].lastUsed = this.chunkTick;
      return this.chunkMap[key];
    }

    var slot;
    if (this.chunkSlots.length < TK.CFG.CHUNK_CACHE_MAX) {
      var c = document.createElement('canvas');
      c.width = TK.CFG.CHUNK_SIZE;
      c.height = TK.CFG.CHUNK_SIZE;
      c.getContext('2d').imageSmoothingEnabled = false;
      slot = { key: key, cx: cx, cy: cy, canvas: c, lastUsed: this.chunkTick };
      this.chunkSlots.push(slot);
    } else {
      // Recycle least-recently-used chunk canvas (zero allocation!)
      var lru = this.chunkSlots[0];
      for (var i = 1; i < this.chunkSlots.length; i++) {
        if (this.chunkSlots[i].lastUsed < lru.lastUsed) lru = this.chunkSlots[i];
      }
      delete this.chunkMap[lru.key];
      slot = lru;
      slot.key = key;
      slot.cx = cx;
      slot.cy = cy;
      slot.lastUsed = this.chunkTick;
    }
    this.chunkMap[key] = slot;

    var ctx = slot.canvas.getContext('2d');
    var txStart = cx * 32;
    var tyStart = cy * 32;
    for (var ly = 0; ly < 32; ly++) {
      var ty = tyStart + ly;
      if (ty >= this.rows) break;
      for (var lx = 0; lx < 32; lx++) {
        var tx = txStart + lx;
        if (tx >= this.cols) break;
        var tid = this.tiles[ty * this.cols + tx];
        var tKey = TILE_KEYS[tid] || 'town_stone';
        var vIdx = hashCoords(tx, ty) % 4;
        this.sprites.drawTile16(ctx, tKey, lx * 16, ly * 16, tx, ty, vIdx);

        // Organic hazard transition edges
        if (tid === 8 || tid === 9 || tid === 10) {
          var style = tid === 9 ? 'lava' : (tid === 8 ? 'water' : 'ice');
          if (ty > 0 && this.tiles[(ty - 1) * this.cols + tx] < 8) this.sprites.drawTransitionEdge16(ctx, style, 'top', lx * 16, ly * 16);
          if (ty < this.rows - 1 && this.tiles[(ty + 1) * this.cols + tx] < 8) this.sprites.drawTransitionEdge16(ctx, style, 'bottom', lx * 16, ly * 16);
          if (tx > 0 && this.tiles[ty * this.cols + tx - 1] < 8) this.sprites.drawTransitionEdge16(ctx, style, 'left', lx * 16, ly * 16);
          if (tx < this.cols - 1 && this.tiles[ty * this.cols + tx + 1] < 8) this.sprites.drawTransitionEdge16(ctx, style, 'right', lx * 16, ly * 16);
        }
      }
    }
    return slot;
  };

  World.prototype.getChunkStats = function () {
    return {
      cached: this.chunkSlots.length,
      maxSlots: TK.CFG.CHUNK_CACHE_MAX,
      active: this.chunkSlots.length
    };
  };

  World.prototype.drawTerrain = function (ctx, camX, camY, viewW, viewH, time) {
    var cs = TK.CFG.CHUNK_SIZE;
    var cx0 = Math.max(0, Math.floor(camX / cs));
    var cx1 = Math.min(TK.CFG.CHUNK_COLS - 1, Math.floor((camX + viewW) / cs));
    var cy0 = Math.max(0, Math.floor(camY / cs));
    var cy1 = Math.min(TK.CFG.CHUNK_ROWS - 1, Math.floor((camY + viewH) / cs));

    for (var cy = cy0; cy <= cy1; cy++) {
      for (var cx = cx0; cx <= cx1; cx++) {
        var chunk = this._getChunk(cx, cy);
        ctx.drawImage(chunk.canvas, Math.round(cx * cs - camX), Math.round(cy * cs - camY));
      }
    }

    // Animated water / lava / ice shimmer strictly over visible frustum
    var animFrame = Math.floor((time || 0) * 4.5);
    var tx0 = Math.max(0, Math.floor(camX / 16));
    var tx1 = Math.min(this.cols - 1, Math.floor((camX + viewW) / 16));
    var ty0 = Math.max(0, Math.floor(camY / 16));
    var ty1 = Math.min(this.rows - 1, Math.floor((camY + viewH) / 16));
    for (var ty = ty0; ty <= ty1; ty++) {
      var dy = Math.round(ty * 16 - camY);
      for (var tx = tx0; tx <= tx1; tx++) {
        var tid = this.tiles[ty * this.cols + tx];
        if (tid === 8) this.sprites.drawAnimTile16(ctx, 'water', Math.round(tx * 16 - camX), dy, tx, ty, animFrame);
        else if (tid === 9) this.sprites.drawAnimTile16(ctx, 'lava', Math.round(tx * 16 - camX), dy, tx, ty, animFrame);
        else if (tid === 10) this.sprites.drawAnimTile16(ctx, 'ice_shimmer', Math.round(tx * 16 - camX), dy, tx, ty, animFrame);
      }
    }
  };

  World.prototype.drawGroundOverlays = function (ctx, camX, camY, viewW, viewH, time) {
    var f = Math.floor((time || 0) * 5);
    var i;
    for (i = 0; i < this.waypoints.length; i++) {
      var wp = this.waypoints[i];
      if (wp.x + 64 < camX || wp.x - 64 > camX + viewW || wp.y + 64 < camY || wp.y - 64 > camY + viewH) continue;
      this.sprites.drawProp(ctx, 'tulinhtran', wp.x - camX, wp.y - camY, f, wp.unlocked ? 0.95 : 0.45);
    }
    for (i = 0; i < this.combatCircles.length; i++) {
      var cc = this.combatCircles[i];
      if (cc.x + 64 < camX || cc.x - 64 > camX + viewW || cc.y + 64 < camY || cc.y - 64 > camY + viewH) continue;
      this.sprites.drawProp(ctx, 'tulinhtran', cc.x - camX, cc.y - camY, f, 0.85);
    }

    if (this.bossGateLocked) {
      var bp = TK.CFG.BOSS_PLAZA;
      var gy = Math.round(bp.gateY - camY);
      if (gy >= -16 && gy <= viewH + 16) {
        var gx = Math.round(2272 - camX);
        ctx.fillStyle = 'rgba(255, 48, 92, 0.38)';
        ctx.fillRect(gx, gy - 6, 256, 12);
        ctx.fillStyle = '#ff6b8b';
        ctx.fillRect(gx, gy - 2, 256, 3);
      }
    }
  };

  World.prototype.collectYSorted = function (outList, camX, camY, viewW, viewH, time) {
    var f = Math.floor((time || 0) * 4);
    var gx0 = Math.floor((camX - 120) / CELL_SIZE);
    var gx1 = Math.floor((camX + viewW + 120) / CELL_SIZE);
    var gy0 = Math.floor((camY - 120) / CELL_SIZE);
    var gy1 = Math.floor((camY + viewH + 120) / CELL_SIZE);

    for (var gy = gy0; gy <= gy1; gy++) {
      for (var gx = gx0; gx <= gx1; gx++) {
        var list = this.propGrid[gx + ',' + gy];
        if (!list) continue;
        for (var i = 0; i < list.length; i++) {
          var pr = list[i];
          outList.push({ type: 'prop', propId: pr.propId, x: pr.x, y: pr.y, frame: f, sortY: pr.y });
        }
      }
    }

    // Waypoint steles
    for (var w = 0; w < this.waypoints.length; w++) {
      var wp = this.waypoints[w];
      if (wp.x + 64 < camX || wp.x - 64 > camX + viewW || wp.y + 64 < camY || wp.y - 64 > camY + viewH) continue;
      outList.push({
        type: 'prop',
        propId: wp.unlocked ? 'waypoint_open' : 'waypoint_locked',
        x: wp.x,
        y: wp.y - 14,
        frame: f,
        sortY: wp.y - 14
      });
    }
  };

  World.prototype._getGlowSprite = function (color, radius) {
    var key = color + '|' + radius;
    if (this._glowCache[key]) return this._glowCache[key];
    var size = radius * 2;
    var c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    var gctx = c.getContext('2d');
    var grad = gctx.createRadialGradient(radius, radius, 2, radius, radius, radius);
    grad.addColorStop(0, color);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    gctx.fillStyle = grad;
    gctx.fillRect(0, 0, size, size);
    this._glowCache[key] = c;
    return c;
  };

  World.prototype.drawDayNightLighting = function (ctx, camX, camY, viewW, viewH, player, time) {
    var t = this.dayTime;
    var nightFactor = 0;
    var tintCol = null;
    if (t >= 0.72) {
      nightFactor = Math.min(1, (t - 0.72) / 0.12);
      tintCol = 'rgba(10, 18, 44, ' + (0.42 * nightFactor).toFixed(2) + ')';
    } else if (t < 0.14) {
      nightFactor = 1 - t / 0.14;
      tintCol = 'rgba(10, 18, 44, ' + (0.42 * nightFactor).toFixed(2) + ')';
    } else if (t >= 0.58 && t < 0.72) {
      var dusk = (t - 0.58) / 0.14;
      tintCol = 'rgba(92, 42, 34, ' + (0.18 * dusk).toFixed(2) + ')';
      nightFactor = 0.25 * dusk;
    }

    if (tintCol) {
      ctx.fillStyle = tintCol;
      ctx.fillRect(0, 0, viewW, viewH);
    }

    // Pre-baked additive glows ONLY when dusk/night or player transformed/flying (zero per-frame gradient allocations!)
    var isPlayerLit = !!(player && !player.dead && (player.isTransformed() || player.isFlying));
    if (nightFactor <= 0.02 && !isPlayerLit) return;

    var glowStrength = 0.25 + nightFactor * 0.75;
    var prevComp = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = glowStrength;

    if (nightFactor > 0.02) {
      var gx0 = Math.floor((camX - 96) / CELL_SIZE);
      var gx1 = Math.floor((camX + viewW + 96) / CELL_SIZE);
      var gy0 = Math.floor((camY - 96) / CELL_SIZE);
      var gy1 = Math.floor((camY + viewH + 96) / CELL_SIZE);
      for (var gy = gy0; gy <= gy1; gy++) {
        for (var gx = gx0; gx <= gx1; gx++) {
          var list = this.propGrid[gx + ',' + gy];
          if (!list) continue;
          for (var i = 0; i < list.length; i++) {
            var pr = list[i];
            var gl = pr.meta.glow;
            if (!gl) continue;
            var sx = Math.round(pr.x + gl.ox - camX);
            var sy = Math.round(pr.y + gl.oy - camY);
            var rad = gl.radius;
            if (sx + rad < 0 || sx - rad > viewW || sy + rad < 0 || sy - rad > viewH) continue;
            ctx.drawImage(this._getGlowSprite(gl.color, rad), sx - rad, sy - rad);
          }
        }
      }
    }

    if (player && !player.dead && (nightFactor > 0.05 || isPlayerLit)) {
      var px = Math.round(player.x - camX);
      var py = Math.round(player.y - (player.flyZ || 0) - 16 - camY);
      var prRad = player.isTransformed() ? 64 : (player.isFlying ? 44 : 26);
      var pCol = player.isTransformed() ? 'rgba(255, 212, 82, 0.34)' : 'rgba(92, 238, 255, 0.22)';
      ctx.drawImage(this._getGlowSprite(pCol, prRad), px - prRad, py - prRad);
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = prevComp;
  };

  World.prototype._drawFogMaskOnMap = function (ctx, w, h) {
    if (this._fogDirty) {
      var data = this._fogImgData.data;
      var cells = this.fogCells;
      for (var i = 0; i < cells.length; i++) {
        var p = i * 4;
        data[p] = 6;
        data[p + 1] = 10;
        data[p + 2] = 20;
        data[p + 3] = cells[i] ? 0 : 210;
      }
      this._fogCtx.putImageData(this._fogImgData, 0, 0);
      this._fogDirty = false;
    }
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.fogCanvas, 0, 0, w, h);
  };

  World.prototype.drawMinimap = function (ctx, w, h, player, chests, bosses) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.worldOverviewCanvas, 0, 0, w, h);
    this._drawFogMaskOnMap(ctx, w, h);

    var sx = w / this.width;
    var sy = h / this.height;
    var i;
    for (i = 0; i < this.waypoints.length; i++) {
      var wp = this.waypoints[i];
      ctx.fillStyle = wp.unlocked ? '#5ceeff' : '#6f7e96';
      ctx.fillRect(Math.round(wp.x * sx) - 2, Math.round(wp.y * sy) - 2, 4, 4);
    }
    if (chests) {
      for (i = 0; i < chests.length; i++) {
        if (chests[i].opened) continue;
        var fc = Math.floor(chests[i].y / TK.CFG.FOG_CELL) * TK.CFG.FOG_COLS + Math.floor(chests[i].x / TK.CFG.FOG_CELL);
        if (!this.fogCells[fc]) continue;
        ctx.fillStyle = '#ffe066';
        ctx.fillRect(Math.round(chests[i].x * sx) - 1, Math.round(chests[i].y * sy) - 1, 2, 2);
      }
    }
    if (bosses) {
      for (i = 0; i < bosses.length; i++) {
        if (!bosses[i].alive) continue;
        ctx.fillStyle = '#ff4769';
        ctx.fillRect(Math.round(bosses[i].x * sx) - 2, Math.round(bosses[i].y * sy) - 2, 4, 4);
      }
    }
    if (player) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(Math.round(player.x * sx) - 2, Math.round(player.y * sy) - 2, 4, 4);
      ctx.fillStyle = '#4eff9b';
      ctx.fillRect(Math.round(player.x * sx) - 1, Math.round(player.y * sy) - 1, 2, 2);
    }
  };

  World.prototype.drawWorldMap = function (ctx, w, h, player, chests, bosses) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.worldOverviewCanvas, 0, 0, w, h);
    this._drawFogMaskOnMap(ctx, w, h);

    var sx = w / this.width;
    var sy = h / this.height;
    var i;

    if (chests) {
      for (i = 0; i < chests.length; i++) {
        if (chests[i].opened) continue;
        var fc = Math.floor(chests[i].y / TK.CFG.FOG_CELL) * TK.CFG.FOG_COLS + Math.floor(chests[i].x / TK.CFG.FOG_CELL);
        if (!this.fogCells[fc]) continue;
        ctx.fillStyle = '#ffe066';
        ctx.fillRect(Math.round(chests[i].x * sx) - 2, Math.round(chests[i].y * sy) - 2, 4, 4);
      }
    }

    if (bosses) {
      for (i = 0; i < bosses.length; i++) {
        if (!bosses[i].alive) continue;
        ctx.fillStyle = '#ff3b5c';
        ctx.fillRect(Math.round(bosses[i].x * sx) - 4, Math.round(bosses[i].y * sy) - 4, 8, 8);
        ctx.strokeStyle = '#fff5f7';
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(bosses[i].x * sx) - 4, Math.round(bosses[i].y * sy) - 4, 8, 8);
      }
    }

    for (i = 0; i < this.waypoints.length; i++) {
      var wp = this.waypoints[i];
      var wx = Math.round(wp.x * sx);
      var wy = Math.round(wp.y * sy);
      ctx.fillStyle = wp.unlocked ? '#5ceeff' : '#4f5d75';
      ctx.fillRect(wx - 5, wy - 5, 10, 10);
      ctx.strokeStyle = wp.unlocked ? '#ffffff' : '#252e40';
      ctx.strokeRect(wx - 5, wy - 5, 10, 10);
    }

    if (player) {
      var px = Math.round(player.x * sx);
      var py = Math.round(player.y * sy);
      ctx.fillStyle = '#4eff9b';
      ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.stroke();
    }
  };

  World.prototype.hitTestWorldMapWaypoint = function (nx, ny) {
    for (var i = 0; i < this.waypoints.length; i++) {
      var wp = this.waypoints[i];
      var wx = wp.x / this.width;
      var wy = wp.y / this.height;
      if (Math.hypot(nx - wx, ny - wy) <= 0.05) {
        return wp;
      }
    }
    return null;
  };

  World.prototype.serializeState = function () {
    return {
      unlockedWaypoints: this.getUnlockedWaypoints(),
      fogCols: TK.CFG.FOG_COLS,
      fogRows: TK.CFG.FOG_ROWS,
      fogB64: TK.SaveManager.encodeFogBitset(this.fogCells)
    };
  };

  World.prototype.deserializeState = function (data) {
    if (!data) return;
    if (Array.isArray(data.unlockedWaypoints)) {
      var set = { wp_town: true };
      for (var i = 0; i < data.unlockedWaypoints.length; i++) set[data.unlockedWaypoints[i]] = true;
      for (var w = 0; w < this.waypoints.length; w++) {
        this.waypoints[w].unlocked = !!set[this.waypoints[w].id];
      }
    }
    if (data.fogB64) {
      this.setFogArray(TK.SaveManager.decodeFogBitset(data.fogB64, this.fogCells.length));
    }
  };

  TK.World = World;
})(window.TK = window.TK || {});
