// 실행 취소 스택(편집기 세션 안에서만). 스냅샷은 편집값 전체의 사본이다.
export function createHistory(initial, limit = 50, keyOf = (v) => JSON.stringify(v)) {
  const clone = (v) => JSON.parse(JSON.stringify(v));
  let stack = [clone(initial)];
  let index = 0;
  return {
    get current() {
      return clone(stack[index]);
    },
    get canUndo() {
      return index > 0;
    },
    get canRedo() {
      return index < stack.length - 1;
    },
    // 같은 값이면 쌓지 않는다. 쌓으면 redo 꼬리를 버린다.
    push(next) {
      if (keyOf(next) === keyOf(stack[index])) return false;
      stack = stack.slice(0, index + 1);
      stack.push(clone(next));
      if (stack.length > limit) stack.shift();
      index = stack.length - 1;
      return true;
    },
    undo() {
      if (index > 0) index--;
      return clone(stack[index]);
    },
    redo() {
      if (index < stack.length - 1) index++;
      return clone(stack[index]);
    },
    get size() {
      return stack.length;
    },
  };
}
