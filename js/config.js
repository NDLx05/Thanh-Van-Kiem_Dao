(function (TK) {
  'use strict';

  var CFG = {
    WORLD_W: 4800,
    WORLD_H: 3600,
    TILE: 16,
    COLS: 300,
    ROWS: 225,
    CHUNK_SIZE: 512,
    CHUNK_COLS: 10,
    CHUNK_ROWS: 8,
    CHUNK_CACHE_MAX: 12,
    FOG_CELL: 80,
    FOG_COLS: 60,
    FOG_ROWS: 45,
    FOG_RADIUS_GROUND: 360,
    FOG_RADIUS_FLY: 520,
    DAY_CYCLE_DURATION: 180,
    INITIAL_DAY_TIME: 0.22,

    SPAWN: { x: 2400, y: 1864 },
    TOWN_SAFE_RECT: { x: 1700, y: 1240, w: 1400, h: 1120 },
    BOSS_PLAZA: {
      x: 2048,
      y: 2896,
      w: 704,
      h: 560,
      triggerY: 2928,
      triggerMinX: 2120,
      triggerMaxX: 2680,
      gateY: 2896,
      bossSpawnX: 2400,
      bossSpawnY: 3248
    },

    TILE_CLASS: { SOLID: 0, HAZARD: 1, WALL: 2 },

    MOVE_SPEED: 132,
    FLY_SPEED: 215,
    FLY_ELEVATION: 18,

    BASE_MAX_HP: 120,
    BASE_MAX_QI: 100,
    BASE_DMG: 22,

    FLY_QI_COST: 24,
    QI_REGEN_GROUND: 30,
    QI_REGEN_CIRCLE_BONUS: 80,
    QI_DEPLETE_RECOVER_RATIO: 0.25,

    DASH_SPEED: 340,
    DASH_DURATION: 0.16,
    DASH_IFRAME: 0.24,
    DASH_CD: 0.45,
    DASH_QI: 14,

    COMBO_WINDOW: 0.56,
    SWORD_WAVE_SPEED: 300,
    SWORD_WAVE_RANGE: 190,
    SOFT_AIM_RANGE: 175,
    SOFT_AIM_WAVE_RANGE: 210,
    INTERACT_RADIUS: 48,

    MAX_PILLS: 3,
    PILL_HEAL_RATIO: 0.45,

    MAX_RAGE: 100,
    TRANSFORM_DURATION: 10.0,
    TRANSFORM_DMG_MULT: 1.6,
    TRANSFORM_SPEED_MULT: 1.3,
    TRANSFORM_FLY_COST_MULT: 0.5,
    EXHAUST_DURATION: 3.0,
    EXHAUST_SPEED_MULT: 0.7,

    HITSTOP_LIGHT: 0.042,
    HITSTOP_HEAVY: 0.058,
    HITSTOP_TRANSFORM: 0.065,

    SAVE_KEY: 'tk_openworld_save_v1',
    PREFS_KEY: 'tk_openworld_prefs_v1',
    SAVE_VERSION: 1,
    AUTOSAVE_INTERVAL_SEC: 15,

    REALMS: [
      { idx: 0, name: 'Luyện Khí',  minUpgrades: 0,  color: '#5ceeff', hpBonus: 0,  qiBonus: 0,  dmgBonus: 0  },
      { idx: 1, name: 'Trúc Cơ',    minUpgrades: 3,  color: '#4effb8', hpBonus: 10, qiBonus: 10, dmgBonus: 3  },
      { idx: 2, name: 'Kim Đan',    minUpgrades: 7,  color: '#ffd954', hpBonus: 25, qiBonus: 20, dmgBonus: 6  },
      { idx: 3, name: 'Nguyên Anh', minUpgrades: 12, color: '#c782ff', hpBonus: 45, qiBonus: 30, dmgBonus: 10 },
      { idx: 4, name: 'Hóa Thần',   minUpgrades: 18, color: '#fff4b8', hpBonus: 70, qiBonus: 45, dmgBonus: 15 }
    ],

    BIOMES: {
      town:   { id: 'town',   index: 0, name: 'Thanh Vân Trấn',     weather: 'petals', accent: '#6cf2ff', recommended: 'Khu An Toàn' },
      bamboo: { id: 'bamboo', index: 1, name: 'Trúc Hải Mê Lâm',    weather: 'leaves', accent: '#5be69c', recommended: 'Luyện Khí → Trúc Cơ' },
      ice:    { id: 'ice',    index: 2, name: 'Hàn Băng Tuyết Cốc', weather: 'snow',   accent: '#7ee6ff', recommended: 'Trúc Cơ → Kim Đan' },
      fire:   { id: 'fire',   index: 3, name: 'Địa Hỏa Liệt Cốc',   weather: 'embers', accent: '#ff7d3b', recommended: 'Kim Đan → Nguyên Anh' },
      demon:  { id: 'demon',  index: 4, name: 'Ma Đàn Cổ Điện',     weather: 'sparks', accent: '#ff4778', recommended: 'Nguyên Anh → Hóa Thần' }
    },

    WAYPOINTS: [
      { id: 'wp_town',   biomeId: 'town',   name: 'Thanh Vân Trấn',     x: 2400, y: 1800, circleR: 48, unlockR: 72, initialUnlocked: true  },
      { id: 'wp_bamboo', biomeId: 'bamboo', name: 'Trúc Hải Mê Lâm',    x: 3472, y: 1800, circleR: 48, unlockR: 72, initialUnlocked: false },
      { id: 'wp_ice',    biomeId: 'ice',    name: 'Hàn Băng Tuyết Cốc', x: 2400, y: 960,  circleR: 48, unlockR: 72, initialUnlocked: false },
      { id: 'wp_fire',   biomeId: 'fire',   name: 'Địa Hỏa Liệt Cốc',   x: 1376, y: 1800, circleR: 48, unlockR: 72, initialUnlocked: false },
      { id: 'wp_demon',  biomeId: 'demon',  name: 'Ma Đàn Cổ Điện',     x: 2400, y: 2656, circleR: 48, unlockR: 72, initialUnlocked: false }
    ],

    CHESTS: [
      { id: 'chest_town_1',   biomeId: 'town',   x: 2912, y: 1408, tuvi: 50,  flightGated: true  },
      { id: 'chest_bamboo_1', biomeId: 'bamboo', x: 3488, y: 1440, tuvi: 65,  flightGated: false },
      { id: 'chest_bamboo_2', biomeId: 'bamboo', x: 3864, y: 1320, tuvi: 85,  flightGated: true  },
      { id: 'chest_bamboo_3', biomeId: 'bamboo', x: 4264, y: 2368, tuvi: 95,  flightGated: true  },
      { id: 'chest_ice_1',    biomeId: 'ice',    x: 1888, y: 864,  tuvi: 80,  flightGated: false },
      { id: 'chest_ice_2',    biomeId: 'ice',    x: 1568, y: 520,  tuvi: 110, flightGated: true  },
      { id: 'chest_ice_3',    biomeId: 'ice',    x: 3248, y: 488,  tuvi: 115, flightGated: true  },
      { id: 'chest_fire_1',   biomeId: 'fire',   x: 1456, y: 1424, tuvi: 90,  flightGated: false },
      { id: 'chest_fire_2',   biomeId: 'fire',   x: 640,  y: 1232, tuvi: 135, flightGated: true  },
      { id: 'chest_fire_3',   biomeId: 'fire',   x: 704,  y: 2400, tuvi: 140, flightGated: true  },
      { id: 'chest_demon_1',  biomeId: 'demon',  x: 1680, y: 2952, tuvi: 160, flightGated: true  },
      { id: 'chest_demon_2',  biomeId: 'demon',  x: 3120, y: 2952, tuvi: 160, flightGated: true  }
    ],

    UPGRADES: {
      cancot:   { key: 'cancot',   name: 'Cân Cốt',   baseCost: 30, stepCost: 20, maxLv: 10, hpPerLv: 25, drPerLv: 0.04, maxDr: 0.45 },
      linhmach: { key: 'linhmach', name: 'Linh Mạch', baseCost: 30, stepCost: 20, maxLv: 10, qiPerLv: 20, regenPctPerLv: 0.18 },
      kiemy:    { key: 'kiemy',    name: 'Kiếm Ý',    baseCost: 30, stepCost: 20, maxLv: 10, dmgPerLv: 6, waveRangePctPerLv: 0.14 }
    },

    ENEMY_TYPES: {
      bamboo_melee:  { id: 'bamboo_melee',  name: 'Trúc Yêu Đao Khách', biome: 'bamboo', kind: 'melee',  maxHp: 65,  dmg: 14, speed: 68,  aggroR: 195, atkR: 30,  tuvi: 28, projKind: null,        spark: '#5be69c' },
      bamboo_ranged: { id: 'bamboo_ranged', name: 'Mê Lâm Tà Tu',       biome: 'bamboo', kind: 'ranged', maxHp: 50,  dmg: 13, speed: 52,  aggroR: 255, atkR: 185, tuvi: 32, projKind: 'jadeDart',  spark: '#70ffae' },
      ice_melee:     { id: 'ice_melee',     name: 'Băng Giáp Ma Binh',   biome: 'ice',    kind: 'melee',  maxHp: 90,  dmg: 18, speed: 64,  aggroR: 205, atkR: 32,  tuvi: 40, projKind: null,        spark: '#7ee6ff' },
      ice_ranged:    { id: 'ice_ranged',    name: 'Sương Hàn Pháp Sư',   biome: 'ice',    kind: 'ranged', maxHp: 68,  dmg: 17, speed: 50,  aggroR: 265, atkR: 195, tuvi: 44, projKind: 'iceShard',  spark: '#aef4ff' },
      fire_melee:    { id: 'fire_melee',    name: 'Xích Diễm Hỏa Ma',    biome: 'fire',   kind: 'melee',  maxHp: 118, dmg: 22, speed: 74,  aggroR: 210, atkR: 32,  tuvi: 54, projKind: null,        spark: '#ff7d3b' },
      fire_ranged:   { id: 'fire_ranged',   name: 'Phần Viêm Tà Sĩ',     biome: 'fire',   kind: 'ranged', maxHp: 88,  dmg: 21, speed: 56,  aggroR: 270, atkR: 205, tuvi: 58, projKind: 'fireOrb',   spark: '#ffae52' },
      demon_melee:   { id: 'demon_melee',   name: 'Huyết Ma Hộ Vệ',      biome: 'demon',  kind: 'melee',  maxHp: 145, dmg: 26, speed: 78,  aggroR: 220, atkR: 34,  tuvi: 68, projKind: null,        spark: '#ff4778' },
      demon_ranged:  { id: 'demon_ranged',  name: 'U Minh Huyết Sư',     biome: 'demon',  kind: 'ranged', maxHp: 108, dmg: 24, speed: 58,  aggroR: 275, atkR: 210, tuvi: 74, projKind: 'evilOrb',   spark: '#e05cff' }
    },

    // 27 biome enemies placed on guaranteed solid terrain outside TOWN_SAFE_RECT & BOSS_PLAZA
    ENEMY_SPAWNS: [
      // East: Trúc Hải Mê Lâm (7)
      { id: 'e_b1', type: 'bamboo_melee',  x: 3240, y: 1760 },
      { id: 'e_b2', type: 'bamboo_melee',  x: 3340, y: 1960 },
      { id: 'e_b3', type: 'bamboo_ranged', x: 3580, y: 1560 },
      { id: 'e_b4', type: 'bamboo_melee',  x: 3760, y: 1840 },
      { id: 'e_b5', type: 'bamboo_ranged', x: 3940, y: 2040 },
      { id: 'e_b6', type: 'bamboo_melee',  x: 4120, y: 1620 },
      { id: 'e_b7', type: 'bamboo_ranged', x: 4220, y: 1940 },

      // North: Hàn Băng Tuyết Cốc (7)
      { id: 'e_i1', type: 'ice_melee',     x: 2180, y: 1080 },
      { id: 'e_i2', type: 'ice_ranged',    x: 2640, y: 1080 },
      { id: 'e_i3', type: 'ice_melee',     x: 1960, y: 820  },
      { id: 'e_i4', type: 'ice_ranged',    x: 2860, y: 840  },
      { id: 'e_i5', type: 'ice_melee',     x: 2240, y: 660  },
      { id: 'e_i6', type: 'ice_ranged',    x: 2620, y: 660  },
      { id: 'e_i7', type: 'ice_melee',     x: 2040, y: 460  },

      // West: Địa Hỏa Liệt Cốc (7)
      { id: 'e_f1', type: 'fire_melee',    x: 1520, y: 1740 },
      { id: 'e_f2', type: 'fire_ranged',   x: 1460, y: 1960 },
      { id: 'e_f3', type: 'fire_melee',    x: 1360, y: 1520 },
      { id: 'e_f4', type: 'fire_ranged',   x: 1080, y: 1780 },
      { id: 'e_f5', type: 'fire_melee',    x: 1060, y: 2040 },
      { id: 'e_f6', type: 'fire_ranged',   x: 780,  y: 1640 },
      { id: 'e_f7', type: 'fire_melee',    x: 760,  y: 1940 },

      // South Approach: Ma Đàn Cổ Điện outer approach (6, north of BOSS_PLAZA)
      { id: 'e_d1', type: 'demon_melee',   x: 2220, y: 2480 },
      { id: 'e_d2', type: 'demon_ranged',  x: 2580, y: 2480 },
      { id: 'e_d3', type: 'demon_melee',   x: 2060, y: 2620 },
      { id: 'e_d4', type: 'demon_ranged',  x: 2740, y: 2620 },
      { id: 'e_d5', type: 'demon_melee',   x: 2200, y: 2780 },
      { id: 'e_d6', type: 'demon_ranged',  x: 2600, y: 2780 }
    ],

    MINIBOSSES: [
      { id: 'mb_bamboo', name: 'Bích Trúc Kiếm Tôn', biome: 'bamboo', x: 4384, y: 1800, maxHp: 420, dmg: 22, speed: 84, tuvi: 140, spark: '#5be69c' },
      { id: 'mb_ice',    name: 'Huyền Băng Tán Tiên', biome: 'ice',    x: 2400, y: 368,  maxHp: 560, dmg: 26, speed: 78, tuvi: 180, spark: '#7ee6ff' },
      { id: 'mb_fire',   name: 'Địa Hỏa Ma Tướng',   biome: 'fire',   x: 512,  y: 1800, maxHp: 720, dmg: 30, speed: 88, tuvi: 220, spark: '#ff7d3b' }
    ],

    FINAL_BOSS: {
      id: 'boss_final',
      name: 'HỘ PHÁP MA TƯỚNG',
      biome: 'demon',
      x: 2400,
      y: 3248,
      maxHp: 1100,
      dmgSweep: 26,
      dmgDash: 30,
      dmgRain: 24,
      tuvi: 350
    }
  };

  TK.CFG = Object.freeze(CFG);
})(window.TK = window.TK || {});
