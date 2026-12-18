// sprites.js
// 주인공(뛰기·걷기·야구방망이 공격·중립) 및 좀비(대기·비틀거림·쓰러짐·엎드림 + 1형·2형·3형) 스프라이트 시트 렌더러
// 각 셀 해상도: 240 x 290 (하단 중앙 기준 정렬)

const CELL_W = 240;
const CELL_H = 290;

const SPRITE_SHEETS = {
  player: new Image(),
  zombieStates: new Image(), // 대기(Row 0, 4f), 비틀거림(Row 1, 7f), 쓰러짐(Row 2, 6f), 엎드림(Row 3, 1f)
  zombie1: new Image(),      // 1형 걷기(Row 0, 8f), 1형 물기 공격(Row 1, 6f)
  zombie2: new Image(),      // 2형 걷기(Row 0, 8f), 2형 할퀴기 공격(Row 1, 6f)
  zombie3: new Image()       // 3형 기기(Row 0, 6f), 3형 독액 뱉기 공격(Row 1, 5f)
};

let loadedCount = 0;
const TOTAL_SHEETS = 5;

function onSheetLoad() {
  loadedCount++;
  if (loadedCount >= TOTAL_SHEETS) {
    renderPreviews();
  }
}

Object.values(SPRITE_SHEETS).forEach(img => {
  img.onload = onSheetLoad;
});

SPRITE_SHEETS.player.src = 'player_spritesheet.png';
SPRITE_SHEETS.zombieStates.src = 'zombie_states_spritesheet.png';
SPRITE_SHEETS.zombie1.src = 'zombie1_spritesheet.png';
SPRITE_SHEETS.zombie2.src = 'zombie2_spritesheet.png';
SPRITE_SHEETS.zombie3.src = 'zombie3_spritesheet.png';

/**
 * 인간이 야구방망이를 휘두르는 자연스러운 타이밍 커브 (9프레임 매핑)
 * - 준비 동작(0,1): 약간 여유 있게 백스윙
 * - 임팩트 스윙(2,3,4,5): 빠르게 휘두름
 * - 팔로우스루 및 복귀(6,7,8): 자연스럽게 감속
 */
function getNaturalBatFrame(progress) {
  // progress: 0.0 -> 1.0 (전체 약 0.54초)
  if (progress < 0.14) return 0;
  if (progress < 0.25) return 1;
  if (progress < 0.34) return 2;
  if (progress < 0.43) return 3;
  if (progress < 0.52) return 4;
  if (progress < 0.62) return 5;
  if (progress < 0.74) return 6;
  if (progress < 0.87) return 7;
  return 8;
}

/**
 * 주인공 캐릭터 렌더링 (player_spritesheet.png)
 * - Row 0: RUNNING / 뛰기 (8프레임, Shift + 이동)
 * - Row 1: WALKING / 걷기 (8프레임, 일반 이동)
 * - Row 2: ATTACKING (WITH BAT) / 공격 (9프레임, 자연스러운 야구방망이 스윙 속도)
 * - Row 3: NEUTRAL STANCE / 중립 자세 (1프레임, 대기)
 * 이동 방향에 따라 좌우 반전 및 미세한 상하 기울임/보폭 모션 반영
 */
function renderPlayer(ctx, player, time) {
  const img = SPRITE_SHEETS.player;
  ctx.save();

  // 바닥 그림자
  ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
  ctx.beginPath();
  ctx.ellipse(player.x, player.y + 18, player.isRunning ? 18 : 15, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  // 피격 무적 시간 깜빡임
  if (player.invulnTimer > 0 && Math.floor(time * 20) % 2 === 0) {
    ctx.globalAlpha = 0.55;
  }

  let row = 3;
  let col = 0;
  let tilt = 0;

  if (player.attackTimer > 0) {
    // Row 2: 야구방망이 공격 (자연스러운 인간 스윙 속도)
    row = 2;
    const progress = 1 - (player.attackTimer / player.attackDuration);
    col = getNaturalBatFrame(progress);
  } else if (player.isMoving) {
    if (player.isRunning) {
      // Row 0: Shift 달리기 (8프레임, 속도감 있는 뛰기 모션)
      row = 0;
      col = Math.floor(player.animTime * 13.5) % 8;
      // 이동 방향(위/아래/대각선)에 맞춘 역동적 기울임
      if (player.moveY < -0.2) tilt = -0.05;
      else if (player.moveY > 0.2) tilt = 0.05;
    } else {
      // Row 1: 일반 걷기 (8프레임)
      row = 1;
      col = Math.floor(player.animTime * 9.0) % 8;
      if (player.moveY < -0.2) tilt = -0.03;
      else if (player.moveY > 0.2) tilt = 0.03;
    }
  } else {
    // Row 3: 중립 자세 (대기)
    row = 3;
    col = 0;
  }

  const drawW = 68;
  const drawH = 82;

  ctx.translate(player.x, player.y + 22);
  if (player.facingLeft) {
    ctx.scale(-1, 1);
  }
  if (tilt !== 0) {
    ctx.rotate(tilt);
  }

  if (img.complete && img.naturalWidth > 0) {
    ctx.drawImage(
      img,
      col * CELL_W,
      row * CELL_H,
      CELL_W,
      CELL_H,
      -drawW / 2,
      -drawH,
      drawW,
      drawH
    );
  }

  ctx.restore();
}

/**
 * 좀비 캐릭터 렌더링 (1형·2형·3형 + 대기/비틀거림/쓰러짐/엎드림 통합)
 * - 가만히 있을 때(비추적 상태): 대기(IDLE) 모션 재생
 * - 추적 이동 시: 1형(비틀거림), 2형(2형 걷기), 3형(3형 기기)
 * - 플레이어와 접촉/공격 시: 1형(물기), 2형(할퀴기), 3형(독액 뱉기) 공격 모션 재생
 * - 사망 시: 쓰러짐(COLLAPSE) 6프레임 -> 엎드림(PRONE)
 */
function renderZombie(ctx, zombie, time) {
  ctx.save();

  // 쓰러진 상태(사망) 처리
  if (zombie.dead) {
    const img = SPRITE_SHEETS.zombieStates;
    ctx.globalAlpha = Math.max(0, Math.min(1, zombie.corpseTimer / 1.5));
    const scaleMul = zombie.isBoss ? 1.85 : 1.0;
    ctx.translate(zombie.x, zombie.y + 22 * scaleMul);
    if (zombie.facingLeft) ctx.scale(-1, 1);

    let row = 2;
    let col = 5;
    if (zombie.collapseTimer > 0) {
      // Row 2: 쓰러짐 6프레임 (0..5)
      const p = 1 - (zombie.collapseTimer / zombie.collapseDuration);
      col = Math.min(5, Math.floor(p * 6));
    } else {
      // Row 3: 엎드림 1프레임 (0)
      row = 3;
      col = 0;
    }

    const drawW = 74 * scaleMul;
    const drawH = 86 * scaleMul;
    if (img.complete && img.naturalWidth > 0) {
      ctx.drawImage(img, col * CELL_W, row * CELL_H, CELL_W, CELL_H, -drawW / 2, -drawH, drawW, drawH);
    }
    ctx.restore();
    return;
  }

  const scaleMul = zombie.isBoss ? 1.85 : 1.0;

  // 25단계 좀비 보스 전용 붉은 생체 오라 링
  if (zombie.isBoss) {
    const pulse = 0.75 + Math.sin(time * 5.5) * 0.25;
    ctx.save();
    ctx.strokeStyle = `rgba(239, 68, 68, ${0.75 * pulse})`;
    ctx.fillStyle = `rgba(153, 27, 27, ${0.24 * pulse})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(zombie.x, zombie.y + 24, 38 + pulse * 6, 15 + pulse * 2.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // 바닥 그림자
  ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.beginPath();
  const shadowW = (zombie.type === 3 && zombie.attackAnimTimer <= 0 ? 22 : 16) * scaleMul;
  ctx.ellipse(zombie.x, zombie.y + 18 * (zombie.isBoss ? 1.35 : 1), shadowW, 6 * scaleMul, 0, 0, Math.PI * 2);
  ctx.fill();

  // 이동 중일 때만 미세한 비틀거림 기울기 (대기 중엔 차분하게 흔들림)
  const phase = time * 3.8 + zombie.staggerSeed;
  const wobbleAngle = !zombie.isMoving
    ? 0
    : (zombie.type === 3 ? Math.sin(phase) * 0.03 : Math.sin(phase) * 0.07);

  ctx.translate(zombie.x, zombie.y + 22 * (zombie.isBoss ? 1.35 : 1));
  ctx.rotate(wobbleAngle);

  if (zombie.facingLeft) {
    ctx.scale(-1, 1);
  }

  if (zombie.hitFlash > 0) {
    ctx.filter = 'brightness(2.2) contrast(1.25)';
  } else if (zombie.isBoss) {
    // 25단계 좀비 보스 전용 변이 색감 강조
    ctx.filter = 'hue-rotate(-28deg) saturate(1.55) contrast(1.15)';
  }

  let img = SPRITE_SHEETS.zombieStates;
  let row = 0;
  let col = 0;

  if (zombie.attackAnimTimer > 0) {
    // 플레이어와 닿았을 때(공격 시) 각 유형별 공격 모션 재생
    const p = 1 - (zombie.attackAnimTimer / zombie.attackAnimDuration);
    if (zombie.type === 1) {
      img = SPRITE_SHEETS.zombie1;
      row = 1; // 1형 물기 공격 (6프레임)
      col = Math.min(5, Math.floor(p * 6));
    } else if (zombie.type === 2) {
      img = SPRITE_SHEETS.zombie2;
      row = 1; // 2형 할퀴기 공격 (6프레임)
      col = Math.min(5, Math.floor(p * 6));
    } else {
      img = SPRITE_SHEETS.zombie3;
      row = 1; // 3형 독액 뱉기 공격
      if (p < 0.35) col = 0;
      else if (p < 0.72) col = 1;
      else col = 4;
    }
  } else if (!zombie.isMoving) {
    // 가만히 있을 때: 대기(IDLE) 모션 재생
    if (zombie.type === 1 || zombie.isBoss) {
      img = SPRITE_SHEETS.zombieStates;
      row = 0; // IDLE / 대기 (4프레임)
      col = Math.floor((time * 4.2 + zombie.staggerSeed) % 4);
    } else if (zombie.type === 2) {
      img = SPRITE_SHEETS.zombie2;
      row = 0;
      col = Math.floor((time * 2.4 + zombie.staggerSeed) % 2);
    } else {
      img = SPRITE_SHEETS.zombie3;
      row = 0;
      col = Math.floor((time * 2.0 + zombie.staggerSeed) % 2);
    }
  } else {
    // 플레이어 추적 이동 중
    if (zombie.type === 1) {
      img = SPRITE_SHEETS.zombieStates;
      row = 1;
      col = Math.floor((time * 7.2 + zombie.staggerSeed) % 7);
    } else if (zombie.type === 2) {
      img = SPRITE_SHEETS.zombie2;
      row = 0;
      col = Math.floor((time * (zombie.isBoss ? 7.2 : 8.5) + zombie.staggerSeed) % 8);
    } else {
      img = SPRITE_SHEETS.zombie3;
      row = 0;
      col = Math.floor((time * 6.8 + zombie.staggerSeed) % 6);
    }
  }

  const drawW = 70 * scaleMul;
  const drawH = 84 * scaleMul;

  if (img.complete && img.naturalWidth > 0) {
    ctx.drawImage(
      img,
      col * CELL_W,
      row * CELL_H,
      CELL_W,
      CELL_H,
      -drawW / 2,
      -drawH,
      drawW,
      drawH
    );
  }

  ctx.restore();

  // 보스 이름표 / 체력바 표시
  if (zombie.isBoss) {
    ctx.save();
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#000';
    ctx.fillText('☠️ STAGE 25 BOSS', zombie.x + 1, zombie.y - 126);
    ctx.fillStyle = '#fca5a5';
    ctx.fillText('☠️ STAGE 25 BOSS', zombie.x, zombie.y - 127);

    const barW = 72;
    const barH = 6;
    const bx = zombie.x - barW / 2;
    const by = zombie.y - 120;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(bx, by, barW * Math.max(0, zombie.hp / zombie.maxHp), barH);
    ctx.restore();
  } else if (zombie.hp < zombie.maxHp) {
    const barW = 34;
    const barH = 4;
    const bx = zombie.x - barW / 2;
    const by = zombie.y - 46;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
    ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
    ctx.fillStyle = zombie.type === 1 ? '#ef4444' : (zombie.type === 2 ? '#f97316' : '#84cc16');
    ctx.fillRect(bx, by, barW * Math.max(0, zombie.hp / zombie.maxHp), barH);
  }

  // 추적 감지 시 머리 위 느낌표(!) 잠깐 표시
  if (zombie.alertIconTimer > 0) {
    ctx.save();
    ctx.font = zombie.isBoss ? 'bold 22px sans-serif' : 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ef4444';
    ctx.fillText('!', zombie.x, zombie.y - (zombie.isBoss ? 140 : 50));
    ctx.restore();
  }
}

// 3형 좀비가 발사하는 초록 독액(Spit) 투사체 렌더링
function renderSpitProjectile(ctx, proj) {
  const img = SPRITE_SHEETS.zombie3;
  ctx.save();
  ctx.translate(proj.x, proj.y);
  ctx.rotate(proj.angle);

  if (img.complete && img.naturalWidth > 0) {
    const col = proj.life < 0.2 ? 3 : 2;
    const size = 46;
    ctx.drawImage(
      img,
      col * CELL_W,
      1 * CELL_H,
      CELL_W,
      CELL_H,
      -size / 2,
      -size / 2,
      size,
      size
    );
  } else {
    ctx.fillStyle = '#84cc16';
    ctx.beginPath();
    ctx.arc(0, 0, 7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// 상단 HUD 초상화 및 시작 화면 미리보기 캔버스 렌더링
function renderPreviews() {
  const portrait = document.getElementById('portrait-canvas');
  if (portrait && SPRITE_SHEETS.player.complete && SPRITE_SHEETS.player.naturalWidth > 0) {
    const pctx = portrait.getContext('2d');
    pctx.clearRect(0, 0, portrait.width, portrait.height);
    pctx.drawImage(
      SPRITE_SHEETS.player,
      0, 3 * CELL_H, CELL_W, CELL_H * 0.65,
      -4, 0, 56, 52
    );
  }

  const drawPreviewCell = (canvasId, sheet, col, row) => {
    const c = document.getElementById(canvasId);
    if (!c || !sheet.complete || sheet.naturalWidth === 0) return;
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    g.drawImage(sheet, col * CELL_W, row * CELL_H, CELL_W, CELL_H, 4, 2, c.width - 8, c.height - 4);
  };

  drawPreviewCell('preview-player', SPRITE_SHEETS.player, 0, 3);
  drawPreviewCell('preview-zombie', SPRITE_SHEETS.zombieStates, 0, 0);
  drawPreviewCell('preview-zombie1', SPRITE_SHEETS.zombie1, 1, 1);
  drawPreviewCell('preview-zombie2', SPRITE_SHEETS.zombie2, 3, 1);
  drawPreviewCell('preview-zombie3', SPRITE_SHEETS.zombie3, 2, 0);
}
