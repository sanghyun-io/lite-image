// 행 [⋯] 메뉴: 문서에 하나만 두고 연 버튼 아래에 위치시킨다. SPEC 16.4.1.
// 키보드: ↑/↓/Home/End 이동, Enter/Space 실행, Esc 닫고 버튼으로 포커스 복귀, Tab 은 닫는다.
const menu = () => document.getElementById('row-menu');
let opener = null;
let onPick = null;

function items() {
  return [...menu().querySelectorAll('[role=menuitem]')];
}

export function isMenuOpen() {
  return !menu().hidden;
}

export function closeMenu(restoreFocus = false) {
  const m = menu();
  if (m.hidden) return;
  m.hidden = true;
  if (opener) opener.setAttribute('aria-expanded', 'false');
  const back = opener;
  opener = null;
  onPick = null;
  if (restoreFocus && back && back.isConnected) back.focus();
}

// entries: [{ action, label, disabled?, title? }]
export function openMenu(button, entries, pick) {
  if (opener === button && !menu().hidden) {
    closeMenu(true); // 같은 버튼을 다시 누르면 닫는다
    return;
  }
  closeMenu();
  const m = menu();
  m.replaceChildren();
  for (const en of entries) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'menu-item';
    b.setAttribute('role', 'menuitem');
    b.dataset.action = en.action;
    b.textContent = en.label;
    if (en.title) b.title = en.title;
    if (en.disabled) b.setAttribute('aria-disabled', 'true');
    b.tabIndex = -1;
    m.append(b);
  }
  opener = button;
  onPick = pick;
  button.setAttribute('aria-expanded', 'true');
  m.hidden = false;
  const r = button.getBoundingClientRect();
  const mw = m.offsetWidth;
  const mh = m.offsetHeight;
  let left = Math.min(Math.max(8, r.right - mw), window.innerWidth - mw - 8);
  let top = r.bottom + 4;
  if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 4);
  m.style.left = `${left}px`;
  m.style.top = `${top}px`;
  const first = items().find((b) => b.getAttribute('aria-disabled') !== 'true') || items()[0];
  first?.focus();
}

function run(btn) {
  if (!btn || btn.getAttribute('aria-disabled') === 'true') return;
  const fn = onPick;
  const action = btn.dataset.action;
  const back = opener;
  closeMenu(false);
  fn?.(action, back);
}

export function initMenu() {
  const m = menu();
  m.addEventListener('click', (e) => run(e.target.closest('[role=menuitem]')));
  m.addEventListener('keydown', (e) => {
    const list = items();
    const i = list.indexOf(document.activeElement);
    const enabled = list.filter((b) => b.getAttribute('aria-disabled') !== 'true');
    const move = (dir) => {
      if (!enabled.length) return;
      const cur = enabled.indexOf(document.activeElement);
      enabled[(cur + dir + enabled.length) % enabled.length].focus();
    };
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        move(1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        move(-1);
        break;
      case 'Home':
        e.preventDefault();
        enabled[0]?.focus();
        break;
      case 'End':
        e.preventDefault();
        enabled[enabled.length - 1]?.focus();
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (i >= 0) run(list[i]);
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
        break;
      case 'Tab':
        closeMenu(true);
        break;
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (m.hidden) return;
    if (m.contains(e.target) || (opener && opener.contains(e.target))) return;
    closeMenu(false);
  });
  window.addEventListener('resize', () => closeMenu(false));
  window.addEventListener('blur', () => closeMenu(false));
}
