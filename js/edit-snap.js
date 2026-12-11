// 자르기 영역 중앙 스냅 판정(순수 함수, DOM 없음). SPEC 15.13.
// 좌표는 기준 프레임 px(수평 맞춤 캔버스). k = 화면(CSS) px 하나가 차지하는 프레임 px 수.
// 붙고 떨어지는 거리는 화면 px 로 판정하므로 줌·dpr 과 무관하다.

export const SNAP_IN = 8; // 붙는 거리(화면 px)
export const SNAP_OUT = 14; // 한 번 붙은 뒤 떨어지는 거리(화면 px)
export const GUIDE_TOL = 0.5; // 가이드 표시 허용 오차(프레임 px)

export const toScreenPx = (framePx, k) => framePx / k;

// 한 축 스냅. raw 는 스냅 전(포인터가 만든) 좌표라서 한 번 붙어도 raw 는 계속 포인터를 따라간다.
// wasSnapped 이면 SNAP_OUT 안에서는 붙은 채로 있고, 넘어서면 raw(포인터 기준 위치)로 돌아간다.
export function snapAxis(raw, target, k, wasSnapped, enabled = true) {
  if (!enabled) return { value: raw, snapped: false };
  const d = toScreenPx(Math.abs(raw - target), k);
  if (d <= (wasSnapped ? SNAP_OUT : SNAP_IN)) return { value: target, snapped: true };
  return { value: raw, snapped: false };
}

// 이동: raw 사각형의 중심을 프레임 중심에 붙인다. 크기는 그대로.
export function snapMove(raw, frame, k, state, enabled = true) {
  const rx = snapAxis(raw.x + raw.w / 2, frame.Wp / 2, k, !!(state && state.x), enabled);
  const ry = snapAxis(raw.y + raw.h / 2, frame.Hp / 2, k, !!(state && state.y), enabled);
  return {
    rect: { x: rx.value - raw.w / 2, y: ry.value - raw.h / 2, w: raw.w, h: raw.h },
    state: { x: rx.snapped, y: ry.snapped },
  };
}

// 크기 조절: 움직이는 변이 프레임 중앙선에 붙도록 포인터 변위(dx, dy)를 고쳐 돌려준다.
// 비율 고정(a 있음)이면 비율 유지가 우선이라 주축 한 축만 스냅한다
//  - 변 핸들(n/s/e/w): 그 변의 축
//  - 모서리 핸들: 비율 때문에 크기를 정하는 쪽 축
// 고쳐진 변위는 기존 resizeRect 에 그대로 넣으면 되므로 비율이 깨지지 않는다.
export function snapResize({ start, h, dx, dy, a, frame, k, state, enabled = true }) {
  const out = { dx, dy, state: { x: false, y: false } };
  if (!enabled) return out;
  const hasW = h.includes('w');
  const hasE = h.includes('e');
  const hasN = h.includes('n');
  const hasS = h.includes('s');
  const xEdge = hasW ? start.x : hasE ? start.x + start.w : null;
  const yEdge = hasN ? start.y : hasS ? start.y + start.h : null;
  let useX = xEdge !== null;
  let useY = yEdge !== null;
  if (a && useX && useY) {
    const wr = hasW ? start.w - dx : start.w + dx;
    const hr = hasN ? start.h - dy : start.h + dy;
    if (wr >= hr * a) useY = false;
    else useX = false;
  }
  if (useX) {
    const r = snapAxis(xEdge + dx, frame.Wp / 2, k, !!(state && state.x));
    out.state.x = r.snapped;
    out.dx = r.value - xEdge || 1e-9; // dx === 0 은 resizeRect 가 '한 축만 이동(키보드)'으로 읽으므로 피한다
  }
  if (useY) {
    const r = snapAxis(yEdge + dy, frame.Hp / 2, k, !!(state && state.y));
    out.state.y = r.snapped;
    out.dy = r.value - yEdge || 1e-9;
  }
  // 비율 고정 모서리: resizeRect 가 max(w, h*a) 를 쓰므로, 스냅된 주축 값에 맞춰 다른 축 변위도 같이 고쳐
  // 스냅된(줄어든) 값이 스냅되지 않은 원래 값에 밀리지 않게 한다.
  if (a && xEdge !== null && yEdge !== null) {
    if (useX) {
      const wr = hasW ? start.w - out.dx : start.w + out.dx;
      const hr = wr / a;
      out.dy = (hasN ? start.h - hr : hr - start.h) || 1e-9;
    } else {
      const hr = hasN ? start.h - out.dy : start.h + out.dy;
      const wr = hr * a;
      out.dx = (hasW ? start.w - wr : wr - start.w) || 1e-9;
    }
  }
  return out;
}

// 최종 사각형(clamp 이후) 기준으로 실제 가이드를 보일지 정한다. v: 세로선, h: 가로선.
export function guidesFor(rect, h, frame, state) {
  const out = { v: false, h: false };
  if (!state) return out;
  const near = (p, c) => Math.abs(p - c) <= GUIDE_TOL;
  if (h === 'move') {
    out.v = state.x && near(rect.x + rect.w / 2, frame.Wp / 2);
    out.h = state.y && near(rect.y + rect.h / 2, frame.Hp / 2);
    return out;
  }
  if (state.x) {
    const e = h.includes('w') ? rect.x : h.includes('e') ? rect.x + rect.w : null;
    out.v = e !== null && near(e, frame.Wp / 2);
  }
  if (state.y) {
    const e = h.includes('n') ? rect.y : h.includes('s') ? rect.y + rect.h : null;
    out.h = e !== null && near(e, frame.Hp / 2);
  }
  return out;
}
