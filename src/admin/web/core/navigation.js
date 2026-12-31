// 轻量导航钩子：由 app.js 注入真实的路由刷新逻辑，避免页面模块反向依赖入口。
let tabLoader = null;

export function setTabLoader(fn) {
  tabLoader = fn;
}

export function loadTab(tab, force = false) {
  return tabLoader ? tabLoader(tab, force) : Promise.resolve();
}

// 会话失效钩子：api.js 触发 401 时由入口接管登录页切换。
let unauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

export function notifyUnauthorized() {
  if (unauthorizedHandler) unauthorizedHandler();
}
