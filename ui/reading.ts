import { shallowReactive } from "vue";

// Query ownership is checked by the reader. These timers are display-only:
// a slow replacement can keep a previously rendered surface visible, while
// a quick replacement should never flash an indicator.
function surface() {
  const view = shallowReactive({ pending: false, retained: false, showing: false });
  let timer: number | undefined;
  let settled = false;
  function finish() {
    window.clearTimeout(timer);
    timer = undefined;
    view.pending = view.retained = view.showing = false;
  }
  function begin(retain = true) {
    finish();
    view.pending = true;
    view.retained = retain && settled;
    if (view.retained) timer = window.setTimeout(() => {
      timer = undefined;
      view.showing = true;
    }, 200);
  }
  return {
    view, begin, finish,
    get settled() { return settled; },
    set settled(value: boolean) { settled = value; },
    get retained() { return view.retained; },
  };
}

export function createReading() {
  const list = surface(), detail = surface();
  return { list, detail, dispose() { list.finish(); detail.finish(); } };
}
