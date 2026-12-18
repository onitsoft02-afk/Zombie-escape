// game.js
// 폐허가 된 병원 탑다운 도트 RPG 메인 엔진 및 게임 루프

const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');
const minimapCanvas = document.getElementById('minimap-canvas');
const minimapCtx = minimapCanvas.getContext('2d');

const TILE_SIZE = 48;
const MAP_COLS = 36;
const MAP_ROWS = 28;

// 총 50단계 시스템 & 25단계 좀비 보스
const MAX_STAGE = 50;
const BOSS_STAGE = 25;

// 좀비 감지 및 추적 해제 거리 (블럭 단위)
const ZOMBIE_DETECT_BLOCKS = 3;   // 3블럭 이내 접근 시 추적 시작
const ZOMBIE_STOP_BLOCKS = 15;    // 15블럭 이상 떨어져야 추적 중지 후 대기 모션
const ZOMBIE_DETECT_DIST = ZOMBIE_DETECT_BLOCKS * TILE_SIZE;
const ZOMBIE_STOP_DIST = ZOMBIE_STOP_BLOCKS * TILE_SIZE;

// 타일 코드
const T_VOID = 0;
const T_WALL = 1;
const T_FLOOR = 2;
const T_BLOOD_FLOOR = 3;
const T_CRACK_FLOOR = 4;
const T_LAB_FLOOR = 5;
const T_EXIT_GATE = 6; // 방역 탈출문 타일

// 효과음 합성기 (Web Audio API)
class SoundFX {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }
  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }
  tone(freq, type, duration, vol = 0.12, slideTo = null) {
    if (this.muted || !this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, this.ctx.currentTime + duration);
    }
    gain.gain.setValueAtTime(vol, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + duration);
  }
  swing() { this.tone(240, 'triangle', 0.16, 0.12, 90); }
  hit() { this.tone(140, 'square', 0.14, 0.16, 45); }
  spit() { this.tone(320, 'sine', 0.14, 0.11, 140); }
  playerHurt() { this.tone(110, 'sawtooth', 0.22, 0.18, 55); }
  keyFound() {
    this.tone(587, 'square', 0.1, 0.13);
    setTimeout(() => this.tone(880, 'square', 0.22, 0.13), 90);
  }
  heal() {
    this.tone(440, 'sine', 0.12, 0.13);
    setTimeout(() => this.tone(660, 'sine', 0.18, 0.13), 100);
  }
  vaccineCure() {
    [523, 659, 784, 1046].forEach((f, i) => {
      setTimeout(() => this.tone(f, 'triangle', 0.2, 0.15), i * 95);
    });
  }
  denied() {
    this.tone(190, 'sawtooth', 0.16, 0.16);
    setTimeout(() => this.tone(145, 'sawtooth', 0.26, 0.16), 150);
  }
  victory() {
    [523, 659, 784, 1046, 1318].forEach((f, i) => {
      setTimeout(() => this.tone(f, 'square', 0.25, 0.14), i * 110);
    });
  }
}

const sfx = new SoundFX();

// 병원 방 구역 정의
const ROOM_ZONES = [
  { name: '101호 병실 (일반 병동)', x: 2, y: 2, w: 9, h: 7, type: 'ward' },
  { name: '102호 병실 (중환자 병동)', x: 2, y: 11, w: 9, h: 7, type: 'ward' },
  { name: '103호 병실 (격리 병동)', x: 2, y: 19, w: 9, h: 6, type: 'ward' },
  { name: '201호 병실 (외과 병동)', x: 25, y: 2, w: 9, h: 7, type: 'ward' },
  { name: '202호 병실 (응급 처치실)', x: 25, y: 11, w: 9, h: 7, type: 'ward' },
  { name: '203호 병실 (폐쇄 병동)', x: 25, y: 19, w: 9, h: 6, type: 'ward' },
  { name: '백신 연구·보관실', x: 13, y: 2, w: 10, h: 6, type: 'lab' },
  { name: '병원 중앙 복도', x: 12, y: 9, w: 12, h: 11, type: 'hall' },
  { name: '병원 정문 로비 (탈출구)', x: 13, y: 20, w: 10, h: 6, type: 'lobby' }
];

// 게임 전역 상태
let gameState = 'title'; // 'title' | 'playing' | 'gameover' | 'victory'
let currentStage = 1;    // 1 ~ 50단계
let stageBossDefeated = false; // 25단계 좀비 보스 처치 여부
let mapGrid = [];
let decorations = [];
let searchContainers = [];
let lockedBox = null;
let exitGate = null;
let zombies = [];
let spitProjectiles = [];
let particles = [];
let floatingTexts = [];
let bannerTimer = 0;

// 입력 상태
const keys = {};
let mousePos = { x: 0, y: 0, worldX: 0, worldY: 0 };

// 주인공 상태 (자연스러운 야구방망이 휘두르기 속도, 이동 방향 전환, Shift 달리기)
const player = {
  x: 18 * TILE_SIZE,
  y: 15 * TILE_SIZE,
  radius: 15,
  walkSpeed: 175,
  runSpeed: 280,
  dir: 'right',
  facingLeft: false,
  moveX: 0,
  moveY: 0,
  animTime: 0,
  isMoving: false,
  isRunning: false,
  hp: 100,
  maxHp: 100,
  level: 1,
  exp: 0,
  nextExp: 50,
  atk: 28,
  infected: true,
  hasVaccine: false,
  keysFound: 0,
  keysNeeded: 2,
  attackTimer: 0,
  attackDuration: 0.54, // 인간이 보통 야구방망이를 자연스럽게 휘두르는 속도 (약 0.54초)
  attackCooldown: 0,
  attackAngle: 0,
  attackHitIds: new Set(),
  invulnTimer: 0
};

// 카메라
const camera = { x: 0, y: 0 };

// 맵 생성 함수 (폐허가 된 병원 구조)
function buildHospitalMap() {
  mapGrid = Array.from({ length: MAP_ROWS }, () => Array(MAP_COLS).fill(T_WALL));
  decorations = [];
  searchContainers = [];

  const carveRect = (rx, ry, rw, rh, floorType = T_FLOOR) => {
    for (let r = ry; r < ry + rh; r++) {
      for (let c = rx; c < rx + rw; c++) {
        if (r > 0 && r < MAP_ROWS - 1 && c > 0 && c < MAP_COLS - 1) {
          mapGrid[r][c] = floorType;
        }
      }
    }
  };

  ROOM_ZONES.forEach(z => {
    const fType = z.type === 'lab' ? T_LAB_FLOOR : T_FLOOR;
    carveRect(z.x, z.y, z.w, z.h, fType);
  });

  // 좌측 병실 통로
  carveRect(11, 5, 3, 2, T_FLOOR);
  carveRect(11, 14, 2, 2, T_FLOOR);
  carveRect(11, 21, 3, 2, T_FLOOR);

  // 우측 병실 통로
  carveRect(22, 5, 3, 2, T_FLOOR);
  carveRect(24, 14, 2, 2, T_FLOOR);
  carveRect(22, 21, 3, 2, T_FLOOR);

  // 중앙 복도 세로 확장 & 연구실 입구
  carveRect(14, 8, 8, 13, T_FLOOR);
  carveRect(17, 8, 2, 2, T_LAB_FLOOR);

  // 폐허 디테일: 깨진 타일 & 핏자국 바닥 배치
  const rngSeed = (r, c) => ((r * 73 + c * 37) % 100);
  for (let r = 1; r < MAP_ROWS - 1; r++) {
    for (let c = 1; c < MAP_COLS - 1; c++) {
      if (mapGrid[r][c] === T_FLOOR) {
        const v = rngSeed(r, c);
        if (v < 11) mapGrid[r][c] = T_BLOOD_FLOOR;
        else if (v < 24) mapGrid[r][c] = T_CRACK_FLOOR;
      }
    }
  }

  // 탈출문 (로비 남쪽 중앙)
  mapGrid[26][17] = T_EXIT_GATE;
  mapGrid[26][18] = T_EXIT_GATE;
  exitGate = {
    x: 18 * TILE_SIZE,
    y: 26 * TILE_SIZE,
    isOpen: false,
    scanPulse: 0
  };

  // 잠긴 상자 (백신 연구·보관실 중앙 상단)
  lockedBox = {
    x: 18 * TILE_SIZE,
    y: 4 * TILE_SIZE,
    radius: 22,
    opened: false
  };

  // 병실 침대들
  const bedCoords = [
    { c: 3.5, r: 3.2, broken: false }, { c: 7.5, r: 3.2, broken: true },
    { c: 3.5, r: 12.2, broken: true }, { c: 7.5, r: 12.2, broken: false },
    { c: 3.5, r: 20.2, broken: false },
    { c: 27.5, r: 3.2, broken: true }, { c: 31.5, r: 3.2, broken: false },
    { c: 27.5, r: 12.2, broken: false }, { c: 31.5, r: 12.2, broken: true },
    { c: 31.5, r: 20.2, broken: false }
  ];
  bedCoords.forEach(b => {
    decorations.push({
      type: 'bed',
      x: b.c * TILE_SIZE,
      y: b.r * TILE_SIZE,
      w: 58,
      h: 36,
      broken: b.broken,
      solid: true
    });
  });

  // 병실별 수색 가구
  const wardLockers = [
    { id: 0, room: '101호 병실', label: '101호 병실 철제 사물함', c: 3.2, r: 7.5 },
    { id: 1, room: '102호 병실', label: '102호 병실 환자용 서랍장', c: 3.2, r: 16.5 },
    { id: 2, room: '103호 병실', label: '103호 격리병실 약품 캐비닛', c: 3.2, r: 23.8 },
    { id: 3, room: '201호 병실', label: '201호 외과병실 의료 보관함', c: 32.5, r: 7.5 },
    { id: 4, room: '202호 병실', label: '202호 응급처치실 수납장', c: 32.5, r: 16.5 },
    { id: 5, room: '203호 병실', label: '203호 폐쇄병실 잠긴 서랍', c: 32.5, r: 23.8 }
  ];

  const leftKeyIdx = Math.floor(Math.random() * 3);
  const rightKeyIdx = 3 + Math.floor(Math.random() * 3);

  wardLockers.forEach((lk, idx) => {
    let itemType = 'medkit';
    if (idx === leftKeyIdx || idx === rightKeyIdx) {
      itemType = 'key';
    } else if (idx % 2 === 1) {
      itemType = 'tonic';
    }

    searchContainers.push({
      id: lk.id,
      room: lk.room,
      label: lk.label,
      x: lk.c * TILE_SIZE,
      y: lk.r * TILE_SIZE,
      radius: 22,
      searched: false,
      itemType
    });
  });
}

// 현재 단계의 구역 테마 이름 반환 (1~50단계)
function getStageSectorName(stage) {
  if (stage === BOSS_STAGE) return '☠️ 25단계 특수 격리동 (좀비 보스 출현!)';
  if (stage === MAX_STAGE) return '🏁 최종 50단계 지상 1층 정문 로비';
  if (stage <= 10) return `${stage}단계 폐병동 저층부`;
  if (stage <= 24) return `${stage}단계 위험 격리 병동`;
  if (stage <= 39) return `${stage}단계 지하 바이러스 연구동`;
  return `${stage}단계 중앙 방역 통제 구역`;
}

// 좀비 스폰 (단계별 난이도 스케일링 + 25단계 좀비 보스 출현!)
function spawnZombiesForStage(stage) {
  zombies = [];
  stageBossDefeated = (stage !== BOSS_STAGE);

  const baseSpawnPool = [
    // 좌측 병실
    { c: 6, r: 5.5, type: 1 }, { c: 8.5, r: 6.5, type: 2 },
    { c: 5.5, r: 14.5, type: 2 }, { c: 8.5, r: 15.5, type: 3 },
    { c: 6, r: 22, type: 1 }, { c: 8.5, r: 23, type: 3 },
    // 우측 병실
    { c: 28, r: 5.5, type: 1 }, { c: 30.5, r: 6.5, type: 2 },
    { c: 28, r: 14.5, type: 3 }, { c: 31, r: 15, type: 1 },
    { c: 28.5, r: 22, type: 2 }, { c: 30.5, r: 23, type: 1 },
    // 중앙 복도 및 연구실 입구
    { c: 15.0, r: 10.2, type: 1 }, { c: 21.0, r: 10.2, type: 2 },
    { c: 14.5, r: 19.2, type: 1 }, { c: 21.5, r: 19.2, type: 3 },
    { c: 17.8, r: 6.5, type: 2 },
    // 후반 단계 추가 스폰 포인트
    { c: 4.5, r: 6.5, type: 3 }, { c: 29.5, r: 6.5, type: 3 },
    { c: 4.5, r: 16.0, type: 1 }, { c: 30.0, r: 16.0, type: 2 },
    { c: 16.0, r: 12.0, type: 2 }, { c: 20.0, r: 12.0, type: 3 },
    { c: 18.0, r: 21.5, type: 2 }
  ];

  // 단계별 난이도 배율 (1단계 ~ 50단계)
  const hpMult = 1 + (stage - 1) * 0.085;
  const atkMult = 1 + (stage - 1) * 0.04;
  const speedBonus = Math.min(34, (stage - 1) * 0.7);
  const count = stage === BOSS_STAGE
    ? 8 // 25단계는 보스 + 정예 호위 좀비 8마리
    : Math.min(baseSpawnPool.length, 10 + Math.floor((stage - 1) * 0.3));

  for (let i = 0; i < count; i++) {
    const sp = baseSpawnPool[i];
    const type = ((sp.type + stage - 1) % 3) + 1;
    const stats = type === 1
      ? { hp: 72, speed: 88, atk: 14, animDur: 0.56 }
      : type === 2
      ? { hp: 62, speed: 104, atk: 16, animDur: 0.48 }
      : { hp: 56, speed: 68, atk: 12, animDur: 0.65 };

    const scaledHp = Math.round(stats.hp * hpMult);
    zombies.push({
      id: i,
      type,
      isBoss: false,
      x: sp.c * TILE_SIZE,
      y: sp.r * TILE_SIZE,
      vx: 0,
      vy: 0,
      knockVx: 0,
      knockVy: 0,
      radius: 15,
      hp: scaledHp,
      maxHp: scaledHp,
      baseSpeed: stats.speed + speedBonus,
      atk: Math.round(stats.atk * atkMult),
      attackCooldown: 0,
      spitCooldown: 1.8,
      attackAnimTimer: 0,
      attackAnimDuration: stats.animDur,
      hitFlash: 0,
      staggerSeed: Math.random() * Math.PI * 2,
      facingLeft: sp.c > 18,
      alerted: false,
      alertIconTimer: 0,
      isMoving: false,
      dead: false,
      collapseTimer: 0,
      collapseDuration: 0.65,
      corpseTimer: 0
    });
  }

  // 25단계 좀비 보스 출현!
  if (stage === BOSS_STAGE) {
    const bossMaxHp = 950;
    zombies.push({
      id: 9999,
      type: 2, // 강력한 할퀴기 공격 모션 + 3발 독액 확산 패턴 보유
      isBoss: true,
      name: '변이 감염체 좀비 보스',
      x: 18 * TILE_SIZE,
      y: 10.5 * TILE_SIZE,
      vx: 0,
      vy: 0,
      knockVx: 0,
      knockVy: 0,
      radius: 28,
      hp: bossMaxHp,
      maxHp: bossMaxHp,
      baseSpeed: 102,
      atk: 26,
      attackCooldown: 0,
      spitCooldown: 2.6,
      attackAnimTimer: 0,
      attackAnimDuration: 0.55,
      hitFlash: 0,
      staggerSeed: 0,
      facingLeft: false,
      alerted: false,
      alertIconTimer: 0,
      isMoving: false,
      dead: false,
      collapseTimer: 0,
      collapseDuration: 0.85,
      corpseTimer: 0
    });
  }
}

// 특정 단계 로드 (resetPlayer=true면 새 게임, false면 다음 단계로 성장 유지하며 이동)
function loadStage(stageNum, resetPlayer = false) {
  currentStage = Math.max(1, Math.min(MAX_STAGE, stageNum));

  buildHospitalMap();
  spawnZombiesForStage(currentStage);

  player.x = 18 * TILE_SIZE;
  player.y = 16 * TILE_SIZE;
  player.infected = true; // 각 층의 방역 게이트 통과를 위해 해당 층의 백신(혈청) 투여 필요
  player.hasVaccine = false;
  player.keysFound = 0;
  player.attackTimer = 0;
  player.attackCooldown = 0;
  player.attackHitIds.clear();
  player.invulnTimer = 0.8;
  player.dir = 'right';
  player.facingLeft = false;
  player.isMoving = false;
  player.isRunning = false;
  player.animTime = 0;

  if (resetPlayer) {
    // 선택한 시작 단계에 맞춰 공정한 기본 레벨/스탯 보정
    const startLv = Math.max(1, Math.floor((currentStage - 1) * 0.45) + 1);
    player.level = startLv;
    player.exp = 0;
    player.nextExp = Math.round(50 * Math.pow(1.25, startLv - 1));
    player.maxHp = 100 + (startLv - 1) * 18;
    player.hp = player.maxHp;
    player.atk = 28 + (startLv - 1) * 7;
  } else {
    // 다음 단계 진출 시 체력 40% 보너스 회복
    player.hp = Math.min(player.maxHp, player.hp + Math.round(player.maxHp * 0.4));
  }

  spitProjectiles = [];
  particles = [];
  floatingTexts = [];

  camera.x = player.x - canvas.width / 2;
  camera.y = player.y - canvas.height / 2;

  updateHUD();
  updateBossHUD();

  if (currentStage === BOSS_STAGE) {
    sfx.denied();
    showBanner('☠️ [경고! 25단계 보스전] 거대한 [변이 감염체 좀비 보스]가 중앙 복도에 출현했습니다! 보스를 쓰러뜨리고 백신을 투여해 탈출하세요!', 7);
  } else if (currentStage === MAX_STAGE) {
    showBanner('🏁 [최종 50단계] 병원 마지막 층입니다! 열쇠 2개를 찾아 완전 백신을 투여하고 정문 로비로 최종 탈출하세요!', 6.5);
  } else if (currentStage === 1) {
    showBanner('⚠️ [1/50단계] 좀비 바이러스에 감염되었습니다. 병실들을 수색해 열쇠(2개)를 찾아 잠긴 상자 속 백신을 투여하세요!', 6);
  } else {
    showBanner(`🚪 [${currentStage} / ${MAX_STAGE}단계] ${getStageSectorName(currentStage)}에 진입했습니다! 열쇠와 백신을 찾아 다음 층으로 돌파하세요.`, 5);
  }
}

// 게임 초기화 및 시작
function initGame(startStage = 1) {
  loadStage(startStage, true);
}

function showBanner(msg, durationSec = 4) {
  const banner = document.getElementById('message-banner');
  const textEl = document.getElementById('banner-text');
  textEl.textContent = msg;
  banner.classList.remove('hidden');
  bannerTimer = durationSec;
}

function addFloatingText(x, y, text, color = '#f8fafc') {
  floatingTexts.push({ x, y, text, color, life: 0.9, maxLife: 0.9 });
}

function addParticles(x, y, color, count = 8) {
  for (let i = 0; i < count; i++) {
    const ang = Math.random() * Math.PI * 2;
    const spd = 40 + Math.random() * 110;
    particles.push({
      x, y,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd,
      size: 3 + Math.random() * 3,
      color,
      life: 0.35 + Math.random() * 0.25
    });
  }
}

// 벽 및 침대 충돌 검사
function isPointBlocked(px, py, radius = 14) {
  const minC = Math.floor((px - radius) / TILE_SIZE);
  const maxC = Math.floor((px + radius) / TILE_SIZE);
  const minR = Math.floor((py - radius) / TILE_SIZE);
  const maxR = Math.floor((py + radius) / TILE_SIZE);

  for (let r = minR; r <= maxR; r++) {
    for (let c = minC; c <= maxC; c++) {
      if (r < 0 || r >= MAP_ROWS || c < 0 || c >= MAP_COLS) return true;
      const tile = mapGrid[r][c];
      if (tile === T_WALL || tile === T_VOID || (tile === T_EXIT_GATE && !exitGate.isOpen)) {
        return true;
      }
    }
  }

  for (const dec of decorations) {
    if (!dec.solid) continue;
    if (
      px + radius > dec.x - dec.w / 2 &&
      px - radius < dec.x + dec.w / 2 &&
      py + radius > dec.y - dec.h / 2 &&
      py - radius < dec.y + dec.h / 2
    ) {
      return true;
    }
  }

  return false;
}

// 야구방망이 휘두르기 시작 (인간 스윙 속도에 맞춰 공격 모션 진행 중 임팩트 구간에 타격 판정)
function performBatSwing(useMouseAngle = false) {
  if (player.attackCooldown > 0 || gameState !== 'playing') return;

  sfx.init();
  sfx.swing();

  player.attackTimer = player.attackDuration; // 0.54초 (자연스러운 야구방망이 휘두르기)
  player.attackCooldown = 0.58;
  player.attackHitIds.clear();

  if (useMouseAngle) {
    const dx = mousePos.worldX - player.x;
    const dy = mousePos.worldY - player.y;
    player.attackAngle = Math.atan2(dy, dx);
    if (dx < -4) player.facingLeft = true;
    else if (dx > 4) player.facingLeft = false;

    if (Math.abs(dx) > Math.abs(dy)) {
      player.dir = dx >= 0 ? 'right' : 'left';
    } else {
      player.dir = dy >= 0 ? 'down' : 'up';
    }
  } else {
    if (player.dir === 'right') { player.attackAngle = 0; player.facingLeft = false; }
    else if (player.dir === 'left') { player.attackAngle = Math.PI; player.facingLeft = true; }
    else if (player.dir === 'down') { player.attackAngle = Math.PI / 2; }
    else if (player.dir === 'up') { player.attackAngle = -Math.PI / 2; }
  }
}

// 야구방망이 임팩트 구간(스윙이 정점을 지나는 구간) 타격 판정
function processBatHitWindow() {
  if (player.attackTimer <= 0) return;

  const progress = 1 - (player.attackTimer / player.attackDuration);
  // 0.16 ~ 0.62 구간: 백스윙 이후 방망이가 실제로 앞을 힘껏 가로지르는 순간
  if (progress < 0.16 || progress > 0.62) return;

  const reach = 74;
  let hitCount = 0;

  for (const z of zombies) {
    if (z.dead || player.attackHitIds.has(z.id)) continue;

    const dx = z.x - player.x;
    const dy = z.y - player.y;
    const dist = Math.hypot(dx, dy);

    if (dist <= reach + z.radius) {
      const angleToZombie = Math.atan2(dy, dx);
      let diff = angleToZombie - player.attackAngle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;

      if (Math.abs(diff) <= 1.25 || dist < 32) {
        player.attackHitIds.add(z.id);
        hitCount++;

        const isCrit = Math.random() < 0.25;
        const dmg = Math.round(player.atk * (isCrit ? 1.4 : 1.0));
        z.hp -= dmg;
        z.hitFlash = 0.16;
        z.alerted = true; // 공격당하면 즉시 추적 시작

        // 넉백 (보스는 묵직해서 넉백 저항)
        const kbPower = z.isBoss ? 75 : 240;
        const nx = dist > 0 ? dx / dist : Math.cos(player.attackAngle);
        const ny = dist > 0 ? dy / dist : Math.sin(player.attackAngle);
        z.knockVx = nx * kbPower;
        z.knockVy = ny * kbPower;

        addParticles(z.x, z.y, '#65a30d', z.isBoss ? 12 : 7);
        addParticles(z.x, z.y, '#dc2626', z.isBoss ? 10 : 5);
        addFloatingText(z.x, z.y - (z.isBoss ? 60 : 24), isCrit ? `홈런! -${dmg}` : `-${dmg}`, isCrit ? '#facc15' : '#f8fafc');

        if (z.isBoss) {
          updateBossHUD();
        }

        if (z.hp <= 0) {
          z.dead = true;
          z.collapseTimer = z.collapseDuration;
          z.corpseTimer = z.isBoss ? 8.0 : 5.0;
          z.vx = 0;
          z.vy = 0;
          addParticles(z.x, z.y, z.isBoss ? '#ef4444' : '#4d7c0f', z.isBoss ? 32 : 12);

          if (z.isBoss) {
            stageBossDefeated = true;
            player.hp = Math.min(player.maxHp, player.hp + 50);
            player.atk += 8;
            sfx.victory();
            gainExp(220);
            updateBossHUD();
            updateHUD();
            showBanner('🏆 25단계 [좀비 보스]를 물리쳤습니다! (공격력 +8, 체력 회복) 이제 백신을 투여하고 방역 탈출문으로 26단계로 나아가세요!', 6.5);
          } else {
            gainExp(25 + Math.floor(currentStage * 1.5));
          }
        }
      }
    }
  }

  if (hitCount > 0) {
    sfx.hit();
  }
}

function gainExp(amount) {
  player.exp += amount;
  if (player.exp >= player.nextExp) {
    player.exp -= player.nextExp;
    player.level++;
    player.nextExp = Math.round(player.nextExp * 1.4);
    player.maxHp += 20;
    player.hp = Math.min(player.maxHp, player.hp + 35);
    player.atk += 7;
    sfx.heal();
    addFloatingText(player.x, player.y - 36, `LEVEL UP! (Lv.${player.level})`, '#38bdf8');
  }
  updateHUD();
}

function getNearestInteractable() {
  const interactDist = 64;

  for (const sc of searchContainers) {
    if (sc.searched) continue;
    const d = Math.hypot(player.x - sc.x, player.y - sc.y);
    if (d <= interactDist) {
      return { type: 'container', target: sc, prompt: `${sc.label} 수색하기` };
    }
  }

  if (lockedBox && !lockedBox.opened) {
    const d = Math.hypot(player.x - lockedBox.x, player.y - lockedBox.y);
    if (d <= interactDist + 8) {
      const prompt = player.keysFound >= player.keysNeeded
        ? '잠긴 상자 열기 (백신 획득)'
        : `잠긴 백신 상자 확인 (열쇠 ${player.keysFound}/${player.keysNeeded})`;
      return { type: 'lockedBox', target: lockedBox, prompt };
    }
  }

  if (exitGate) {
    const d = Math.hypot(player.x - exitGate.x, player.y - exitGate.y);
    if (d <= interactDist + 18) {
      let prompt = '';
      if (currentStage === BOSS_STAGE && !stageBossDefeated) {
        prompt = '방역 탈출문 봉쇄됨 (25단계 좀비 보스 처치 필요)';
      } else if (player.infected) {
        prompt = '방역 탈출문 생체 스캔 시도';
      } else if (currentStage < MAX_STAGE) {
        prompt = `방역 탈출문 통과 → ${currentStage + 1}단계 이동!`;
      } else {
        prompt = '방역 탈출문 열고 병원 최종 탈출하기!';
      }
      return { type: 'exitGate', target: exitGate, prompt };
    }
  }

  return null;
}

function triggerInteraction() {
  if (gameState !== 'playing') return;
  sfx.init();

  const inter = getNearestInteractable();
  if (!inter) return;

  if (inter.type === 'container') {
    const sc = inter.target;
    sc.searched = true;

    if (sc.itemType === 'key') {
      player.keysFound++;
      sfx.keyFound();
      addParticles(sc.x, sc.y, '#facc15', 16);
      addFloatingText(sc.x, sc.y - 24, '🗝️ 특수 보관함 열쇠 획득!', '#facc15');
      if (player.keysFound >= player.keysNeeded) {
        showBanner(`🗝️ 열쇠를 모두 찾았습니다! (${player.keysFound}/${player.keysNeeded}) 이제 북쪽 [백신 연구·보관실]의 잠긴 상자를 여세요!`, 5);
      } else {
        showBanner(`🗝️ [${sc.label}]에서 숨겨진 열쇠를 찾았습니다! (${player.keysFound}/${player.keysNeeded}) 다른 병실도 수색하세요.`, 4.5);
      }
    } else if (sc.itemType === 'medkit') {
      const healAmt = 35;
      player.hp = Math.min(player.maxHp, player.hp + healAmt);
      sfx.heal();
      addParticles(sc.x, sc.y, '#4ade80', 12);
      addFloatingText(sc.x, sc.y - 24, `🩹 구급 붕대 발견 (+${healAmt} HP)`, '#4ade80');
      showBanner(`🩹 [${sc.label}]에서 구급 붕대를 찾아 체력을 ${healAmt} 회복했습니다. 열쇠는 다른 병실에 있습니다.`, 3.5);
    } else {
      player.hp = Math.min(player.maxHp, player.hp + 15);
      gainExp(20);
      sfx.heal();
      addParticles(sc.x, sc.y, '#38bdf8', 12);
      addFloatingText(sc.x, sc.y - 24, '💊 의료용 영양제 (+15 HP, +20 EXP)', '#38bdf8');
      showBanner(`💊 [${sc.label}]에서 의료용 영양제를 발견했습니다. 열쇠를 찾기 위해 다른 병실을 수색하세요.`, 3.5);
    }
    updateHUD();
  } else if (inter.type === 'lockedBox') {
    if (player.keysFound < player.keysNeeded) {
      sfx.denied();
      addFloatingText(lockedBox.x, lockedBox.y - 26, `🔒 열쇠 부족 (${player.keysFound}/${player.keysNeeded})`, '#f87171');
      showBanner(`🔒 굳게 잠긴 특수 백신 상자입니다. 병실들에 숨겨진 열쇠 ${player.keysNeeded}개를 모두 찾아야 열 수 있습니다! (현재 ${player.keysFound}/${player.keysNeeded})`, 4.5);
    } else {
      lockedBox.opened = true;
      player.hasVaccine = true;
      player.infected = false;
      player.hp = player.maxHp;
      sfx.vaccineCure();
      addParticles(lockedBox.x, lockedBox.y, '#10b981', 26);
      addFloatingText(player.x, player.y - 30, '💉 백신 투여 완료! 바이러스 완치!', '#34d399');
      showBanner('💉 잠긴 상자를 열어 [항바이러스 백신]을 투여했습니다! 감염이 완치되었습니다. 이제 남쪽 로비의 탈출문으로 향하세요!', 6);
      updateHUD();
    }
  } else if (inter.type === 'exitGate') {
    if (currentStage === BOSS_STAGE && !stageBossDefeated) {
      sfx.denied();
      exitGate.scanPulse = 1.0;
      addFloatingText(exitGate.x, exitGate.y - 30, '☠️ 보스 처치 필요!', '#ef4444');
      showBanner('☠️ [25단계 방역 봉쇄] 강력한 변이 감염체(좀비 보스)가 구역 내에 감지되어 탈출문이 잠겨 있습니다! 좀비 보스를 먼저 쓰러뜨리세요!', 5.5);
    } else if (player.infected) {
      sfx.denied();
      exitGate.scanPulse = 1.0;
      addFloatingText(exitGate.x, exitGate.y - 30, '🚨 감염자 출입 거부!', '#ef4444');
      showBanner('🚨 [방역 탈출문 경고] 생체 스캔 결과 좀비 바이러스 감염이 확인되었습니다! 감염되지 않은 인간만 나갈 수 있습니다. 백신을 먼저 투여하세요!', 5.5);
    } else if (currentStage < MAX_STAGE) {
      exitGate.isOpen = true;
      sfx.keyFound();
      loadStage(currentStage + 1, false);
    } else {
      exitGate.isOpen = true;
      sfx.victory();
      endGame(true);
    }
  }
}

// 25단계 좀비 보스 상단 체력바 HUD 업데이트
function updateBossHUD() {
  const bossHud = document.getElementById('boss-hud');
  if (!bossHud) return;
  const boss = zombies.find(z => z.isBoss && !z.dead);
  if (!boss || currentStage !== BOSS_STAGE) {
    bossHud.classList.add('hidden');
    return;
  }
  bossHud.classList.remove('hidden');
  const pct = Math.max(0, Math.min(100, (boss.hp / boss.maxHp) * 100));
  document.getElementById('boss-hp-fill').style.width = `${pct}%`;
  document.getElementById('boss-hp-text').textContent = `${Math.max(0, Math.ceil(boss.hp))} / ${boss.maxHp}`;
}

function updateHUD() {
  document.getElementById('level-badge').textContent = `Lv.${player.level}`;

  // 단계 배지 업데이트 (1 ~ 50단계)
  const stageBadge = document.getElementById('stage-badge');
  if (stageBadge) {
    stageBadge.textContent = currentStage === BOSS_STAGE
      ? `STAGE ${currentStage} / ${MAX_STAGE} (BOSS)`
      : `STAGE ${currentStage} / ${MAX_STAGE}`;
    stageBadge.className = 'stage-badge' +
      (currentStage === BOSS_STAGE ? ' boss-stage' : (currentStage === MAX_STAGE ? ' final-stage' : ''));
  }

  const hpPct = Math.max(0, Math.min(100, (player.hp / player.maxHp) * 100));
  document.getElementById('hp-fill').style.width = `${hpPct}%`;
  document.getElementById('hp-text').textContent = `${Math.ceil(player.hp)} / ${player.maxHp}`;

  const expPct = Math.max(0, Math.min(100, (player.exp / player.nextExp) * 100));
  document.getElementById('exp-fill').style.width = `${expPct}%`;
  document.getElementById('exp-text').textContent = `${player.exp} / ${player.nextExp} (ATK ${player.atk})`;

  document.getElementById('bat-power').textContent = `공격력 ${player.atk}`;

  const infBadge = document.getElementById('infection-badge');
  const infText = document.getElementById('infection-text');
  if (player.infected) {
    infBadge.className = 'badge-infected';
    infText.textContent = '바이러스 감염됨 (탈출문 통과 불가)';
  } else {
    infBadge.className = 'badge-cured';
    infText.textContent = currentStage === MAX_STAGE
      ? '최종 백신 완치 (병원 탈출 가능!)'
      : `방역 백신 완치 (${currentStage + 1}단계 이동 가능)`;
  }

  const keySlot = document.getElementById('slot-key');
  document.getElementById('key-count').textContent = `${player.keysFound} / ${player.keysNeeded} 개`;
  if (player.keysFound >= player.keysNeeded) keySlot.classList.add('obtained');
  else keySlot.classList.remove('obtained');

  const vacSlot = document.getElementById('slot-vaccine');
  const vacStatus = document.getElementById('vaccine-status');
  if (player.hasVaccine) {
    vacSlot.classList.add('cured');
    vacStatus.textContent = '투여 완료 (완치)';
  } else {
    vacSlot.classList.remove('cured');
    vacStatus.textContent = '미획득 (상자 잠김)';
  }

  const qHeader = document.getElementById('quest-header-title');
  if (qHeader) {
    qHeader.textContent = currentStage === BOSS_STAGE
      ? '☠️ 25단계 보스전 목표'
      : `📋 ${currentStage} / ${MAX_STAGE}단계 목표`;
  }

  const qBoss = document.getElementById('q-boss');
  const qKeys = document.getElementById('q-keys');
  const qBox = document.getElementById('q-box');
  const qExit = document.getElementById('q-exit');

  qKeys.textContent = `병실들을 수색해 숨겨진 열쇠 2개 찾기 (${player.keysFound}/${player.keysNeeded})`;
  qExit.textContent = currentStage < MAX_STAGE
    ? `로비의 방역 탈출문을 통해 ${currentStage + 1}단계로 이동하기`
    : '최종 50단계 방역 탈출문을 열고 병원 완전히 탈출하기!';

  if (qBoss) {
    if (currentStage === BOSS_STAGE) {
      qBoss.classList.remove('hidden');
      qBoss.className = stageBossDefeated ? 'done' : 'active';
      qBoss.textContent = stageBossDefeated
        ? '25단계 좀비 보스 처치 완료!'
        : '☠️ 중앙 복도의 25단계 좀비 보스 처치하기';
    } else {
      qBoss.className = 'hidden';
    }
  }

  if (player.keysFound < player.keysNeeded) {
    qKeys.className = 'active';
    qBox.className = '';
    qExit.className = '';
  } else if (!player.hasVaccine) {
    qKeys.className = 'done';
    qBox.className = 'active';
    qExit.className = '';
  } else {
    qKeys.className = 'done';
    qBox.className = 'done';
    qExit.className = (currentStage === BOSS_STAGE && !stageBossDefeated) ? '' : 'active';
  }
}

function updateCurrentZoneName() {
  const pc = player.x / TILE_SIZE;
  const pr = player.y / TILE_SIZE;
  let current = '폐병원 복도';
  for (const z of ROOM_ZONES) {
    if (pc >= z.x && pc <= z.x + z.w && pr >= z.y && pr <= z.y + z.h) {
      current = z.name;
      break;
    }
  }
  document.getElementById('zone-name').textContent = current;
}

function endGame(isVictory) {
  gameState = isVictory ? 'victory' : 'gameover';
  const overlay = document.getElementById('overlay-screen');
  const title = document.getElementById('overlay-title');
  const desc = document.getElementById('overlay-desc');
  const btn = document.getElementById('start-btn');

  const stageSelect = document.getElementById('start-stage-select');
  if (stageSelect) {
    stageSelect.value = isVictory ? '1' : String(currentStage);
  }

  overlay.classList.remove('hidden');

  if (isVictory) {
    title.textContent = '🎉 50단계 최종 돌파 — 폐병원 탈출 성공!';
    desc.innerHTML = `
      25단계의 거대한 <strong>좀비 보스</strong>와 50단계에 걸친 폐병원의 공포를 모두 이겨냈습니다!<br />
      생체 스캐너에 <strong>바이러스 음성(정상 인간)</strong> 판정이 뜨며 최후의 방역 탈출문이 열렸습니다!<br /><br />
      <strong>최종 돌파:</strong> ${MAX_STAGE} / ${MAX_STAGE}단계 &nbsp;|&nbsp; <strong>달성 레벨:</strong> Lv.${player.level} &nbsp;|&nbsp; <strong>남은 체력:</strong> ${Math.ceil(player.hp)} / ${player.maxHp}
    `;
    btn.textContent = '처음부터 다시 플레이하기';
  } else {
    title.textContent = `💀 ${currentStage}단계에서 쓰러졌습니다...`;
    desc.innerHTML = `
      <strong>${currentStage} / ${MAX_STAGE}단계</strong>에서 몰려오는 좀비들의 습격을 견디지 못하고 쓰러졌습니다.<br />
      <strong>Shift</strong> 키로 빠르게 달아나거나 야구방망이로 좀비를 밀쳐내며 다시 도전해 보세요!
    `;
    btn.textContent = `${currentStage}단계부터 다시 도전하기`;
  }
}

// 플레이어 피해 처리
function damagePlayer(amount) {
  if (player.invulnTimer > 0 || gameState !== 'playing') return;
  player.invulnTimer = 0.6;
  player.hp = Math.max(0, player.hp - amount);
  sfx.playerHurt();
  addParticles(player.x, player.y, '#ef4444', 10);
  addFloatingText(player.x, player.y - 26, `-${amount}`, '#ef4444');
  updateHUD();

  if (player.hp <= 0) {
    endGame(false);
  }
}

// 메인 업데이트 루프
function update(dt, time) {
  if (gameState !== 'playing') return;

  if (player.attackTimer > 0) player.attackTimer = Math.max(0, player.attackTimer - dt);
  if (player.attackCooldown > 0) player.attackCooldown = Math.max(0, player.attackCooldown - dt);
  if (player.invulnTimer > 0) player.invulnTimer = Math.max(0, player.invulnTimer - dt);
  if (exitGate && exitGate.scanPulse > 0) exitGate.scanPulse = Math.max(0, exitGate.scanPulse - dt);

  // 야구방망이 휘두르는 중 임팩트 타이밍 타격 판정
  processBatHitWindow();

  if (bannerTimer > 0) {
    bannerTimer -= dt;
    if (bannerTimer <= 0) {
      document.getElementById('message-banner').classList.add('hidden');
    }
  }

  // 플레이어 이동 처리 (WASD/방향키 + Shift 달리기 + 이동 방향에 따른 모션 반전/전환)
  let mx = 0;
  let my = 0;
  if (keys['KeyW'] || keys['ArrowUp']) my -= 1;
  if (keys['KeyS'] || keys['ArrowDown']) my += 1;
  if (keys['KeyA'] || keys['ArrowLeft']) mx -= 1;
  if (keys['KeyD'] || keys['ArrowRight']) mx += 1;

  const shiftHeld = !!(keys['ShiftLeft'] || keys['ShiftRight']);
  player.isMoving = (mx !== 0 || my !== 0);
  player.isRunning = player.isMoving && shiftHeld;

  if (player.isMoving) {
    const len = Math.hypot(mx, my);
    mx /= len;
    my /= len;
    player.moveX = mx;
    player.moveY = my;
    player.animTime += dt;

    // 이동 방향에 맞춰 캐릭터 방향 및 스프라이트 방향 전환 (걷기 & Shift 달리기 모두 적용)
    if (player.attackTimer <= 0) {
      if (mx < -0.01) {
        player.facingLeft = true;
      } else if (mx > 0.01) {
        player.facingLeft = false;
      }

      if (Math.abs(mx) >= Math.abs(my)) {
        player.dir = mx > 0 ? 'right' : 'left';
      } else {
        player.dir = my > 0 ? 'down' : 'up';
      }
    }

    const currentSpeed = player.isRunning ? player.runSpeed : player.walkSpeed;
    // 공격 중에는 자연스럽게 살짝 감속
    const moveFactor = player.attackTimer > 0 ? 0.6 : 1.0;
    const nextX = player.x + mx * currentSpeed * moveFactor * dt;
    const nextY = player.y + my * currentSpeed * moveFactor * dt;

    if (!isPointBlocked(nextX, player.y, player.radius)) player.x = nextX;
    if (!isPointBlocked(player.x, nextY, player.radius)) player.y = nextY;
  } else {
    player.moveX = 0;
    player.moveY = 0;
  }

  updateCurrentZoneName();

  // 좀비 업데이트
  // 규칙:
  // 1) 플레이어가 3블럭(ZOMBIE_DETECT_DIST) 안에 접근하면 플레이어 위치로 추적 이동
  // 2) 한번 3블럭 안으로 접근해 추적이 시작되면 15블럭(ZOMBIE_STOP_DIST) 이상 떨어져야 멈춤
  // 3) 가만히 있을 때는 이동하지 않고 대기(IDLE) 모션 수행
  // 4) 플레이어와 서로 닿으면 공격 모션(1형 물기 / 2형 할퀴기 / 3형 독액 뱉기)을 보여줌
  for (let i = zombies.length - 1; i >= 0; i--) {
    const z = zombies[i];

    // 쓰러진 좀비(사망 애니메이션 및 시체 페이드)
    if (z.dead) {
      if (z.collapseTimer > 0) z.collapseTimer = Math.max(0, z.collapseTimer - dt);
      else {
        z.corpseTimer -= dt;
        if (z.corpseTimer <= 0) zombies.splice(i, 1);
      }
      continue;
    }

    if (z.hitFlash > 0) z.hitFlash = Math.max(0, z.hitFlash - dt);
    if (z.attackCooldown > 0) z.attackCooldown = Math.max(0, z.attackCooldown - dt);
    if (z.spitCooldown > 0) z.spitCooldown = Math.max(0, z.spitCooldown - dt);
    if (z.attackAnimTimer > 0) z.attackAnimTimer = Math.max(0, z.attackAnimTimer - dt);
    if (z.alertIconTimer > 0) z.alertIconTimer = Math.max(0, z.alertIconTimer - dt);

    const dx = player.x - z.x;
    const dy = player.y - z.y;
    const dist = Math.hypot(dx, dy);

    // 3블럭 이내 감지 -> 추적 시작 / 15블럭 이상 이탈 -> 정지(대기)
    if (!z.alerted) {
      if (dist <= ZOMBIE_DETECT_DIST) {
        z.alerted = true;
        z.alertIconTimer = 0.75;
      }
    } else {
      if (dist >= ZOMBIE_STOP_DIST) {
        z.alerted = false;
      }
    }

    const contactDist = player.radius + z.radius + 10; // 서로 닿는 거리 (40px)
    const isTouching = dist <= contactDist;

    if (z.alerted) {
      // 플레이어 방향 바라보기
      if (Math.abs(dx) > 2) {
        z.facingLeft = dx < 0;
      }

      if (isTouching) {
        // 플레이어와 서로 닿음 -> 공격 모션 표시 & 데미지 적용
        z.vx = 0;
        z.vy = 0;
        z.isMoving = false;

        if (z.attackAnimTimer <= 0) {
          z.attackAnimTimer = z.attackAnimDuration;
        }
        if (z.attackCooldown <= 0) {
          z.attackCooldown = 1.0;
          damagePlayer(z.atk);
          if (gameState !== 'playing') return;
        }
      } else {
        // 25단계 좀비 보스 특수 패턴: 추적 중 3방향 독액 탄막 발사
        if (z.isBoss && dist <= 6.5 * TILE_SIZE && dist > contactDist + 12 && z.spitCooldown <= 0) {
          z.spitCooldown = 3.0;
          z.attackAnimTimer = z.attackAnimDuration;
          z.vx = 0;
          z.vy = 0;
          z.isMoving = false;

          const baseAngle = Math.atan2(dy, dx);
          sfx.spit();
          [-0.26, 0, 0.26].forEach(offset => {
            const ang = baseAngle + offset;
            spitProjectiles.push({
              x: z.x + Math.cos(ang) * 24,
              y: z.y - 12 + Math.sin(ang) * 24,
              vx: Math.cos(ang) * 265,
              vy: Math.sin(ang) * 265,
              angle: ang,
              life: 1.8,
              dmg: 18
            });
          });
        } else if (z.type === 3 && dist <= 4.5 * TILE_SIZE && dist > contactDist + 16 && z.spitCooldown <= 0) {
          // 3형 좀비가 추적 중 사거리 내에 있으면 독액 발사
          z.spitCooldown = 2.8;
          z.attackAnimTimer = z.attackAnimDuration;
          z.vx = 0;
          z.vy = 0;
          z.isMoving = false;

          const angle = Math.atan2(dy, dx);
          sfx.spit();
          spitProjectiles.push({
            x: z.x + Math.cos(angle) * 14,
            y: z.y - 6 + Math.sin(angle) * 14,
            vx: Math.cos(angle) * 230,
            vy: Math.sin(angle) * 230,
            angle,
            life: 1.5,
            dmg: 12
          });
        } else if (z.attackAnimTimer > 0 && (z.type === 3 || z.isBoss)) {
          z.vx = 0;
          z.vy = 0;
          z.isMoving = false;
        } else {
          // 플레이어 위치로 비틀거리며 이동
          const limpFactor = 0.65 + 0.55 * Math.pow(Math.sin(time * 3.4 + z.staggerSeed), 2);
          const staggerDrift = Math.sin(time * 4.2 + z.staggerSeed) * 0.18;
          const targetAngle = Math.atan2(dy, dx) + staggerDrift;
          const spd = z.baseSpeed * limpFactor;
          z.vx = Math.cos(targetAngle) * spd;
          z.vy = Math.sin(targetAngle) * spd;
          z.isMoving = true;
        }
      }
    } else {
      // 가만히 있을 때: 이동 멈추고 대기(IDLE) 모션 수행
      z.vx = 0;
      z.vy = 0;
      z.isMoving = false;
    }

    // 넉백 감쇠 적용 및 이동
    const totalVx = z.vx + z.knockVx;
    const totalVy = z.vy + z.knockVy;
    z.knockVx *= Math.pow(0.05, dt);
    z.knockVy *= Math.pow(0.05, dt);

    if (Math.abs(totalVx) > 0.5 || Math.abs(totalVy) > 0.5) {
      const nx = z.x + totalVx * dt;
      const ny = z.y + totalVy * dt;
      if (!isPointBlocked(nx, z.y, z.radius)) z.x = nx;
      if (!isPointBlocked(z.x, ny, z.radius)) z.y = ny;
    }
  }

  // 살아있는 좀비끼리 겹침 완화
  for (let i = 0; i < zombies.length; i++) {
    const a = zombies[i];
    if (a.dead) continue;
    for (let j = i + 1; j < zombies.length; j++) {
      const b = zombies[j];
      if (b.dead) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const minDist = a.radius + b.radius;
      if (d > 0 && d < minDist) {
        const push = (minDist - d) * 0.5;
        const ux = dx / d;
        const uy = dy / d;
        if (!isPointBlocked(a.x - ux * push, a.y - uy * push, a.radius)) {
          a.x -= ux * push;
          a.y -= uy * push;
        }
        if (!isPointBlocked(b.x + ux * push, b.y + uy * push, b.radius)) {
          b.x += ux * push;
          b.y += uy * push;
        }
      }
    }
  }

  // 3형 좀비 독액 투사체 업데이트
  for (let i = spitProjectiles.length - 1; i >= 0; i--) {
    const p = spitProjectiles[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;

    if (p.life <= 0 || isPointBlocked(p.x, p.y, 5)) {
      addParticles(p.x, p.y, '#84cc16', 6);
      spitProjectiles.splice(i, 1);
      continue;
    }

    if (Math.hypot(player.x - p.x, player.y - p.y) < player.radius + 10) {
      addParticles(p.x, p.y, '#84cc16', 10);
      spitProjectiles.splice(i, 1);
      damagePlayer(p.dmg);
      if (gameState !== 'playing') return;
    }
  }

  // 파티클 업데이트
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }

  // 플로팅 텍스트 업데이트
  for (let i = floatingTexts.length - 1; i >= 0; i--) {
    const ft = floatingTexts[i];
    ft.y -= 28 * dt;
    ft.life -= dt;
    if (ft.life <= 0) floatingTexts.splice(i, 1);
  }

  // 상호작용 프롬프트 표시 여부
  const inter = getNearestInteractable();
  const promptEl = document.getElementById('interact-prompt');
  if (inter) {
    document.getElementById('interact-text').textContent = inter.prompt;
    promptEl.classList.remove('hidden');
  } else {
    promptEl.classList.add('hidden');
  }

  // 카메라 스무스 추적
  const targetCamX = player.x - canvas.width / 2;
  const targetCamY = player.y - canvas.height / 2;
  camera.x += (targetCamX - camera.x) * Math.min(1, dt * 10);
  camera.y += (targetCamY - camera.y) * Math.min(1, dt * 10);

  mousePos.worldX = mousePos.x + camera.x;
  mousePos.worldY = mousePos.y + camera.y;
}

// 폐허가 된 병원 타일 및 오브젝트 렌더링
function renderHospitalWorld(time) {
  const startCol = Math.max(0, Math.floor(camera.x / TILE_SIZE) - 1);
  const endCol = Math.min(MAP_COLS - 1, Math.ceil((camera.x + canvas.width) / TILE_SIZE) + 1);
  const startRow = Math.max(0, Math.floor(camera.y / TILE_SIZE) - 1);
  const endRow = Math.min(MAP_ROWS - 1, Math.ceil((camera.y + canvas.height) / TILE_SIZE) + 1);

  for (let r = startRow; r <= endRow; r++) {
    for (let c = startCol; c <= endCol; c++) {
      const tile = mapGrid[r][c];
      const tx = c * TILE_SIZE;
      const ty = r * TILE_SIZE;

      if (tile === T_WALL) {
        ctx.fillStyle = '#1e2533';
        ctx.fillRect(tx, ty, TILE_SIZE, TILE_SIZE);
        ctx.fillStyle = '#2d3748';
        ctx.fillRect(tx, ty, TILE_SIZE, 10);
        ctx.fillStyle = '#111621';
        ctx.fillRect(tx, ty + TILE_SIZE - 4, TILE_SIZE, 4);
        if ((r + c) % 3 === 0) {
          ctx.fillStyle = '#141a24';
          ctx.fillRect(tx + 12, ty + 16, 4, 14);
          ctx.fillRect(tx + 16, ty + 24, 10, 4);
        }
      } else if (tile === T_FLOOR || tile === T_BLOOD_FLOOR || tile === T_CRACK_FLOOR) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#2a3240' : '#252c39';
        ctx.fillRect(tx, ty, TILE_SIZE, TILE_SIZE);
        ctx.strokeStyle = '#1e2430';
        ctx.lineWidth = 1;
        ctx.strokeRect(tx, ty, TILE_SIZE, TILE_SIZE);

        if (tile === T_CRACK_FLOOR) {
          ctx.fillStyle = '#131720';
          ctx.fillRect(tx + 10, ty + 14, 14, 3);
          ctx.fillRect(tx + 20, ty + 17, 3, 12);
          ctx.fillRect(tx + 23, ty + 26, 10, 2);
        } else if (tile === T_BLOOD_FLOOR) {
          ctx.fillStyle = 'rgba(136, 19, 25, 0.55)';
          ctx.fillRect(tx + 12, ty + 14, 18, 12);
          ctx.fillRect(tx + 18, ty + 10, 10, 20);
          ctx.fillRect(tx + 32, ty + 28, 6, 6);
        }
      } else if (tile === T_LAB_FLOOR) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#1e333d' : '#192b34';
        ctx.fillRect(tx, ty, TILE_SIZE, TILE_SIZE);
        ctx.strokeStyle = '#132229';
        ctx.strokeRect(tx, ty, TILE_SIZE, TILE_SIZE);
      } else if (tile === T_EXIT_GATE) {
        ctx.fillStyle = '#111827';
        ctx.fillRect(tx, ty, TILE_SIZE, TILE_SIZE);
      }
    }
  }

  // 방 번호 스텐실
  ctx.save();
  ctx.font = 'bold 13px sans-serif';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.textAlign = 'center';
  ROOM_ZONES.forEach(z => {
    const cx = (z.x + z.w / 2) * TILE_SIZE;
    const cy = (z.y + z.h / 2) * TILE_SIZE;
    ctx.fillText(z.name, cx, cy);
  });
  ctx.restore();

  // 병실 침대
  for (const dec of decorations) {
    if (dec.type === 'bed') {
      const bx = dec.x - dec.w / 2;
      const by = dec.y - dec.h / 2;
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.fillRect(bx + 3, by + 4, dec.w, dec.h);
      ctx.fillStyle = '#475569';
      ctx.fillRect(bx, by, dec.w, dec.h);
      ctx.fillStyle = dec.broken ? '#94a3b8' : '#cbd5e1';
      ctx.fillRect(bx + 4, by + 4, dec.w - 8, dec.h - 8);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(bx + 6, by + 6, 12, dec.h - 12);
      if (dec.broken) {
        ctx.fillStyle = 'rgba(153, 27, 27, 0.7)';
        ctx.fillRect(bx + 22, by + 10, 18, 14);
        ctx.fillRect(bx + 18, by + 16, 12, 10);
      }
    }
  }

  // 병실 수색 가구
  for (const sc of searchContainers) {
    const sx = sc.x - 18;
    const sy = sc.y - 16;

    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(sx + 2, sy + 3, 36, 32);

    ctx.fillStyle = sc.searched ? '#1e293b' : '#334155';
    ctx.fillRect(sx, sy, 36, 32);
    ctx.strokeStyle = sc.searched ? '#475569' : '#fbbf24';
    ctx.lineWidth = 2;
    ctx.strokeRect(sx, sy, 36, 32);

    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(sx + 6, sy + 8, 24, 3);
    ctx.fillRect(sx + 6, sy + 20, 24, 3);

    if (!sc.searched) {
      const bounce = Math.sin(time * 5) * 3;
      ctx.fillStyle = '#facc15';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('🔍수색', sc.x, sy - 6 + bounce);
    } else {
      ctx.fillStyle = '#64748b';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('수색완료', sc.x, sy - 5);
    }
  }

  // 잠긴 백신 상자
  if (lockedBox) {
    const lx = lockedBox.x - 24;
    const ly = lockedBox.y - 18;

    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(lx + 3, ly + 4, 48, 36);

    ctx.fillStyle = lockedBox.opened ? '#064e3b' : '#1e293b';
    ctx.fillRect(lx, ly, 48, 36);
    ctx.strokeStyle = lockedBox.opened ? '#10b981' : '#f59e0b';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(lx, ly, 48, 36);

    ctx.fillStyle = lockedBox.opened ? '#34d399' : '#ef4444';
    ctx.fillRect(lockedBox.x - 3, lockedBox.y - 9, 6, 18);
    ctx.fillRect(lockedBox.x - 9, lockedBox.y - 3, 18, 6);

    const bounce = Math.sin(time * 4.5) * 3;
    ctx.font = 'bold 12.5px sans-serif';
    ctx.textAlign = 'center';
    if (!lockedBox.opened) {
      ctx.fillStyle = player.keysFound >= player.keysNeeded ? '#4ade80' : '#fbbf24';
      const label = player.keysFound >= player.keysNeeded
        ? '🔓 잠긴 상자 (열기 가능!)'
        : `🔒 잠긴 백신 상자 (열쇠 ${player.keysFound}/${player.keysNeeded})`;
      ctx.fillText(label, lockedBox.x, ly - 8 + bounce);
    } else {
      ctx.fillStyle = '#34d399';
      ctx.fillText('💉 백신 획득 완료', lockedBox.x, ly - 8);
    }
  }

  // 방역 탈출문
  if (exitGate) {
    const gx = 17 * TILE_SIZE;
    const gy = 26 * TILE_SIZE;
    const gw = TILE_SIZE * 2;
    const gh = TILE_SIZE;

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(gx, gy, gw, gh);

    const bossBlocked = (currentStage === BOSS_STAGE && !stageBossDefeated);
    const isCured = !player.infected && !bossBlocked;
    ctx.strokeStyle = isCured ? '#10b981' : '#ef4444';
    ctx.lineWidth = 3;
    ctx.strokeRect(gx + 2, gy + 2, gw - 4, gh - 4);

    ctx.fillStyle = isCured ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.38)';
    ctx.fillRect(gx + 4, gy + 10, gw - 8, gh - 20);

    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = isCured ? '#34d399' : '#fca5a5';
    const gateLabel = bossBlocked
      ? '☠️ [25단계 방역 봉쇄] 좀비 보스 처치 필요!'
      : isCured
      ? (currentStage < MAX_STAGE
          ? `🟢 [방역 탈출문] 통과 가능 → ${currentStage + 1}단계 이동`
          : '🟢 [최종 탈출문] 비감염 확인 (병원 탈출!)')
      : '🔴 [방역 탈출문] 감염자 출입 불가 (백신 필요)';
    ctx.fillText(gateLabel, exitGate.x, gy - 10);
  }
}

function renderLightingOverlay() {
  const screenPX = player.x - camera.x;
  const screenPY = player.y - camera.y;

  const grad = ctx.createRadialGradient(screenPX, screenPY, 90, screenPX, screenPY, 420);
  grad.addColorStop(0, 'rgba(6, 9, 15, 0.0)');
  grad.addColorStop(0.6, 'rgba(6, 9, 15, 0.42)');
  grad.addColorStop(1, 'rgba(4, 6, 11, 0.82)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}

function renderMinimap() {
  minimapCtx.clearRect(0, 0, minimapCanvas.width, minimapCanvas.height);
  const scaleX = minimapCanvas.width / MAP_COLS;
  const scaleY = minimapCanvas.height / MAP_ROWS;

  for (let r = 0; r < MAP_ROWS; r++) {
    for (let c = 0; c < MAP_COLS; c++) {
      const t = mapGrid[r][c];
      if (t === T_WALL) minimapCtx.fillStyle = '#1e293b';
      else if (t === T_EXIT_GATE) minimapCtx.fillStyle = player.infected ? '#ef4444' : '#10b981';
      else minimapCtx.fillStyle = '#0f172a';
      minimapCtx.fillRect(c * scaleX, r * scaleY, Math.ceil(scaleX), Math.ceil(scaleY));
    }
  }

  searchContainers.forEach(sc => {
    if (!sc.searched) {
      minimapCtx.fillStyle = '#facc15';
      minimapCtx.fillRect((sc.x / TILE_SIZE) * scaleX - 2, (sc.y / TILE_SIZE) * scaleY - 2, 4, 4);
    }
  });

  if (lockedBox && !lockedBox.opened) {
    minimapCtx.fillStyle = '#f97316';
    minimapCtx.fillRect((lockedBox.x / TILE_SIZE) * scaleX - 2.5, (lockedBox.y / TILE_SIZE) * scaleY - 2.5, 5, 5);
  }

  zombies.forEach(z => {
    if (z.dead) return;
    if (z.isBoss) {
      minimapCtx.fillStyle = '#f43f5e';
      minimapCtx.fillRect((z.x / TILE_SIZE) * scaleX - 3.5, (z.y / TILE_SIZE) * scaleY - 3.5, 7, 7);
    } else {
      minimapCtx.fillStyle = z.alerted ? '#ef4444' : '#65a30d';
      minimapCtx.fillRect((z.x / TILE_SIZE) * scaleX - 1.5, (z.y / TILE_SIZE) * scaleY - 1.5, 3, 3);
    }
  });

  minimapCtx.fillStyle = '#38bdf8';
  minimapCtx.fillRect((player.x / TILE_SIZE) * scaleX - 2.5, (player.y / TILE_SIZE) * scaleY - 2.5, 5, 5);
}

// 전체 화면 렌더링 (Y좌표 정렬로 탑다운 원근감 적용)
function render(time) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(-Math.floor(camera.x), -Math.floor(camera.y));

  renderHospitalWorld(time);

  // 쓰러진 좀비 먼저 바닥에 렌더링
  for (const z of zombies) {
    if (z.dead) renderZombie(ctx, z, time);
  }

  // 살아있는 좀비와 플레이어를 Y축 기준으로 정렬해 자연스럽게 겹치도록 렌더링
  const drawList = [{ kind: 'player', y: player.y }];
  for (const z of zombies) {
    if (!z.dead) drawList.push({ kind: 'zombie', y: z.y, ref: z });
  }
  drawList.sort((a, b) => a.y - b.y);

  for (const item of drawList) {
    if (item.kind === 'player') renderPlayer(ctx, player, time);
    else renderZombie(ctx, item.ref, time);
  }

  // 3형 독액 투사체
  for (const proj of spitProjectiles) {
    renderSpitProjectile(ctx, proj);
  }

  // 파티클
  for (const p of particles) {
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }

  // 플로팅 텍스트
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'center';
  for (const ft of floatingTexts) {
    ctx.globalAlpha = Math.max(0, ft.life / ft.maxLife);
    ctx.fillStyle = '#000';
    ctx.fillText(ft.text, ft.x + 1, ft.y + 1);
    ctx.fillStyle = ft.color;
    ctx.fillText(ft.text, ft.x, ft.y);
  }
  ctx.globalAlpha = 1;

  ctx.restore();

  renderLightingOverlay();
  renderMinimap();
}

// 메인 루프
let lastTime = performance.now();
function gameLoop(now) {
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  const elapsed = now / 1000;

  update(dt, elapsed);
  render(elapsed);

  requestAnimationFrame(gameLoop);
}

// 이벤트 리스너
window.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'Space') {
    e.preventDefault();
    performBatSwing(false);
  } else if (e.code === 'KeyE' || e.code === 'KeyF') {
    e.preventDefault();
    triggerInteraction();
  } else if (e.code === 'KeyM') {
    sfx.muted = !sfx.muted;
    showBanner(sfx.muted ? '🔇 효과음이 꺼졌습니다.' : '🔊 효과음이 켜졌습니다.', 2);
  }
});

window.addEventListener('keyup', e => {
  keys[e.code] = false;
});

// 창 포커스 잃었을 때 키 눌림 고착 방지
window.addEventListener('blur', () => {
  for (const k in keys) keys[k] = false;
});

canvas.addEventListener('mousemove', e => {
  const rect = canvas.getBoundingClientRect();
  mousePos.x = (e.clientX - rect.left) * (canvas.width / rect.width);
  mousePos.y = (e.clientY - rect.top) * (canvas.height / rect.height);
});

canvas.addEventListener('mousedown', e => {
  if (e.button === 0 && gameState === 'playing') {
    const rect = canvas.getBoundingClientRect();
    mousePos.x = (e.clientX - rect.left) * (canvas.width / rect.width);
    mousePos.y = (e.clientY - rect.top) * (canvas.height / rect.height);
    mousePos.worldX = mousePos.x + camera.x;
    mousePos.worldY = mousePos.y + camera.y;
    performBatSwing(true);
  }
});

document.getElementById('start-btn').addEventListener('click', () => {
  sfx.init();
  document.getElementById('overlay-screen').classList.add('hidden');
  gameState = 'playing';

  const stageSelect = document.getElementById('start-stage-select');
  const chosenStage = stageSelect ? parseInt(stageSelect.value, 10) || 1 : 1;
  initGame(chosenStage);
});

// 1~50단계 선택 드롭다운 채우기 (25단계 보스전 / 50단계 최종 탈출 강조)
(function populateStageSelector() {
  const select = document.getElementById('start-stage-select');
  if (!select) return;
  select.innerHTML = '';
  for (let s = 1; s <= MAX_STAGE; s++) {
    const opt = document.createElement('option');
    opt.value = String(s);
    if (s === 1) opt.textContent = '1단계부터 시작 (기본 진행)';
    else if (s === BOSS_STAGE) opt.textContent = '25단계 — ☠️ 좀비 보스전';
    else if (s === MAX_STAGE) opt.textContent = '50단계 — 🏁 최종 탈출';
    else opt.textContent = `${s}단계 (${getStageSectorName(s)})`;
    select.appendChild(opt);
  }
  select.value = '1';
})();

// 초기 화면 준비
renderPreviews();
buildHospitalMap();
camera.x = player.x - canvas.width / 2;
camera.y = player.y - canvas.height / 2;
requestAnimationFrame(gameLoop);
