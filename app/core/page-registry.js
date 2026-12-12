// One descriptor per page, keyed by its state.activeView value. The shell dispatches through
// these hooks instead of testing the page ID; hooks other than `render` are optional.
export const appPages = (() => {
  const pages = new Map();
  return {
    register(page) {
      // A second registration would silently replace the first page's hooks.
      if (pages.has(page.id)) throw new Error(`Page "${page.id}" is already registered.`);
      pages.set(page.id, page);
    },
    get(id) {
      return pages.get(id);
    },
    all() {
      return [...pages.values()];
    },
  };
})();
