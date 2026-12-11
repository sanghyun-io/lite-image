// 편집 복사·붙여넣기 규칙(순수 함수, DOM 없음). SPEC 16.4.
import {
  ASPECTS,
  ADJUST_KEYS,
  normalizeEdits,
  canonicalEdits,
  makeGeom,
  maxRectForAspect,
  shrinkToValid,
  rotateEdits,
  flipEdits,
  frameSize,
} from './edit-geom.js';

export const GROUPS = [
  { id: 'crop', label: '자르기' },
  { id: 'rotate', label: '회전·뒤집기' },
  { id: 'straighten', label: '수평 맞추기' },
  { id: 'adjust', label: '조정' },
  { id: 'filter', label: '필터' },
];

const ADJUST_LABEL = { brightness: '밝기', contrast: '대비', saturation: '채도', temperature: '색온도', sharpen: '선명도' };
const FILTER_LABEL = { mono: '흑백', sepia: '세피아', warm: '따뜻하게', cool: '차갑게', vivid: '선명하게', vintage: '빈티지' };

const isFixed = (aspect) => !!ASPECTS[aspect];

// 회전·뒤집기의 정규 표현(좌우+상하 뒤집기 = 180° 회전)
function orient(e) {
  let rot = e.rot;
  let flipH = e.flipH;
  if (flipH && e.flipV) {
    flipH = false;
    rot = (rot + 180) % 360;
  } else if (e.flipV) {
    flipH = true;
    rot = (rot + 180) % 360;
  }
  return `${rot}|${flipH ? 1 : 0}`;
}

// 각 그룹이 기본값이 아닌가(붙여넣기 대화상자의 기본 체크 상태)
export function groupsInUse(editsIn) {
  const e = normalizeEdits(editsIn);
  return {
    crop: e.crop !== null,
    rotate: e.rot !== 0 || e.flipH || e.flipV,
    straighten: e.straighten !== 0,
    adjust: ADJUST_KEYS.some((k) => e.adjust[k] !== 0),
    filter: e.filter.id !== 'none' && e.filter.strength > 0,
  };
}

// 그룹별 요약 문구
export function describeGroups(editsIn) {
  const e = normalizeEdits(editsIn);
  const out = {};
  if (!e.crop) out.crop = '자르기 없음';
  else if (isFixed(e.aspect)) out.crop = `${e.aspect}${e.aspect !== '1:1' && e.portrait ? ' 세로' : ''} (각 이미지 가운데 최대 영역으로 다시 계산)`;
  else out.crop = '같은 상대 위치·크기';
  const rot = { 0: '', 90: '오른쪽 90°', 180: '180°', 270: '왼쪽 90°' }[e.rot];
  const r = [rot, e.flipH ? '좌우 뒤집기' : '', e.flipV ? '상하 뒤집기' : ''].filter(Boolean);
  out.rotate = r.length ? r.join(', ') : '기본(회전 없음)';
  out.straighten = e.straighten === 0 ? '0°' : `${e.straighten > 0 ? '+' : ''}${e.straighten}°`;
  const a = ADJUST_KEYS.filter((k) => e.adjust[k] !== 0).map((k) => `${ADJUST_LABEL[k]} ${e.adjust[k] > 0 ? '+' : ''}${e.adjust[k]}`);
  out.adjust = a.length ? a.join(', ') : '기본값';
  out.filter = e.filter.id !== 'none' && e.filter.strength > 0 ? `${FILTER_LABEL[e.filter.id]} ${e.filter.strength}%` : '없음';
  return out;
}

// 복사해 둘 값. edits 는 원본(기준 이미지)의 편집, W×H 는 그 이미지의 원본 프레임(EXIF 반영) 크기.
export function makeClip(edits, W, H, name = '') {
  const n = normalizeEdits(edits);
  const [Wp, Hp] = frameSize(n.rot, W, H);
  return { edits: n, Wp, Hp, name };
}

// clip 의 편집 중 groups 에 체크된 그룹만 대상(targetEdits, 크기 W×H)에 적용한 정규형을 돌려준다.
export function transferEdits(clip, targetEdits, W, H, groups) {
  const src = normalizeEdits(clip.edits);
  const t = normalizeEdits(targetEdits);

  // 2. 회전·뒤집기: 편집기 버튼과 같은 연산으로 원본의 방향 상태가 될 때까지 돌린다(대상의 기존 자르기·수평이 같이 돈다).
  if (groups.rotate) {
    const want = orient(src);
    let cur = t;
    outer: for (let f = 0; f < 2; f++) {
      let base = f ? flipEdits(t, 'h') : t;
      for (let k = 0; k < 4; k++) {
        if (orient(base) === want) {
          cur = base;
          break outer;
        }
        base = rotateEdits(base, 1);
      }
    }
    Object.assign(t, cur);
  }
  // 3~4. 수평, 조정, 필터
  if (groups.straighten) t.straighten = src.straighten;
  if (groups.adjust) t.adjust = { ...src.adjust };
  if (groups.filter) t.filter = { ...src.filter };

  // 5. 자르기
  if (groups.crop) {
    if (!src.crop) {
      t.crop = null;
      t.aspect = 'free';
      t.portrait = false;
    } else if (!isFixed(src.aspect)) {
      t.crop = { ...src.crop };
      t.aspect = src.aspect;
      t.portrait = src.portrait;
    } else {
      const g = makeGeom(t, W, H);
      const [pw, ph] = ASPECTS[src.aspect];
      const srcFramePortrait = clip.Hp > clip.Wp;
      const sameDir = src.portrait === srcFramePortrait;
      const tgtFramePortrait = g.Hp > g.Wp;
      const portrait = src.aspect === '1:1' ? false : sameDir ? tgtFramePortrait : !tgtFramePortrait;
      const a = portrait ? ph / pw : pw / ph;
      const r = maxRectForAspect(g, g.Wp / 2, g.Hp / 2, a);
      t.crop = { x: r.x / g.Wp, y: r.y / g.Hp, w: r.w / g.Wp, h: r.h / g.Hp };
      t.aspect = src.aspect;
      t.portrait = portrait;
    }
  }

  // 6. 마무리 보정: 회전·수평이 바뀌어 사각형이 유효하지 않으면 중심·비율을 유지한 채 줄인다.
  if (t.crop) {
    const g = makeGeom(t, W, H);
    const s = shrinkToValid(g, t.crop.x * g.Wp, t.crop.y * g.Hp, t.crop.w * g.Wp, t.crop.h * g.Hp);
    t.crop = { x: s.x / g.Wp, y: s.y / g.Hp, w: s.w / g.Wp, h: s.h / g.Hp };
  }
  return canonicalEdits(t);
}
