#!/usr/bin/env python3
"""给 tututashu/doubao-auto-checkin 的 checkin.py 打本仓库的活动页参数补丁（幂等）。

用法: python3 patch_checkin.py [path/to/checkin.py]
默认改脚本所在目录的上层或当前目录的 checkin.py（按参数/当前目录找）。

补丁内容:
  - 活动页 chunk 里 aid 由网页线 497858 换成桌面工作线 1044603
  - DEVICE_PLATFORM 由 web 换成 desktop（doubao_device_platform=desktop）
  - 可选从 data/desktop-identity.json 或 DOUBAO_DESKTOP_IDENTITY 补 device_id/iid/os/fp 等
  - ctx.route 只拦 **/desktop_online_web/static/js/6964.*.js
详见 docs/checkin-client-runner.md
"""
import pathlib
import sys

TARGET = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path("checkin.py")
s = TARGET.read_text(encoding="utf-8")

ANCHOR = 'START_URL = "https://www.doubao.com/"                     # 登录用\n'
CONST = '''# 活动页桌面业务线补丁: 网页版活动页 JS 默认按 aid=497858(网页线) 拼请求参数,
# 工作/桌面端签到活动属于工作桌面线 aid=1044603; 不改 aid 时 detail 接口返回
# code=2 campaign not found, 页面显示「该页面暂时不可用」。
# 通过 Playwright route 把活动页 6964 公用 chunk 里的 aid:ed 换成该业务线 aid。
CAMPAIGN_AID = int(os.environ.get("DOUBAO_CAMPAIGN_AID", "1044603"))
# 可选: 桌面身份字段 (device_id/fp/iid/runtime_version/channel/chromium_version/os),
# 放在 data/desktop-identity.json 或 env DOUBAO_DESKTOP_IDENTITY (JSON)。
IDENTITY_FILE = DATA_DIR / "desktop-identity.json"

'''

HELPER_ANCHOR = "def goto_with_retry(page, url: str) -> bool:"
HELPER = '''def _load_desktop_identity() -> dict:
    """读可选桌面身份参数 (device_id/fp/iid/runtime_version/channel/chromium_version/os)。"""
    raw = os.environ.get("DOUBAO_DESKTOP_IDENTITY", "")
    if not raw and IDENTITY_FILE.exists():
        try:
            raw = IDENTITY_FILE.read_text(encoding="utf-8")
        except Exception:
            raw = ""
    if not raw:
        return {}
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _patch_activity_chunk(body: str) -> str:
    """在活动页 chunk 里把网页线 aid 换成桌面活动业务线 aid, 并补桌面身份字段。"""
    b = body
    if "aid:ed," in b:
        b = b.replace("aid:ed,", "aid:function(){return %d}," % CAMPAIGN_AID, 1)
    # 设备平台口径: 网页包默认 DEVICE_PLATFORM="web" -> doubao_device_platform=web 会被判
    # campaign not found, 桌面活动页要 desktop。
    b = b.replace("eu=function(){return ea.DEVICE_PLATFORM}", 'eu=function(){return"desktop"}', 1)
    ident = _load_desktop_identity()
    if ident:
        dev = str(ident.get("deviceId") or ident.get("device_id") or "")
        if dev:
            b = b.replace('ep=function(){return""}', 'ep=function(){return"%s"}' % dev, 1)
        extra = []
        for js_key, keys in (("iid", ("iid",)), ("os", ("os", "osType")),
                             ("runtime_version", ("runtimeVersion", "runtime_version")),
                             ("channel", ("channel",)), ("chromium_version", ("chromiumVersion", "chromium_version")),
                             ("fp", ("fp",))):
            for k in keys:
                v = ident.get(k)
                if v:
                    extra.append('%s:"%s"' % (js_key, str(v).replace('"', '\\\\"')))
                    break
        if extra:
            b = b.replace("region:el,runtime:function(){return ea.RuntimeEnv.web}",
                          ",".join(extra) + ",region:el,runtime:function(){return ea.RuntimeEnv.web}", 1)
    return b


def _install_activity_patch(ctx) -> None:
    """给活动页 chunk 装 route 补丁: 每次响应改 aid(必改) + 可选桌面身份字段。"""
    def _handler(route):
        try:
            resp = route.fetch()
            body = resp.text()
            new = _patch_activity_chunk(body)
            route.fulfill(response=resp, body=new)
        except Exception:
            try:
                route.continue_()
            except Exception:
                pass
    try:
        ctx.route("**/desktop_online_web/static/js/6964.*.js", _handler)
    except Exception as exc:
        log(f"活动页参数补丁安装失败(忽略): {exc}")


'''

CALL_OLD = """        try:
            page = ctx.pages[0] if ctx.pages else ctx.new_page()
            page.set_default_timeout(20000)

            log(f"打开页面: {start_url}")"""
CALL_NEW = """        try:
            _install_activity_patch(ctx)
            page = ctx.pages[0] if ctx.pages else ctx.new_page()
            page.set_default_timeout(20000)

            log(f"打开页面: {start_url}")"""

if "CAMPAIGN_AID" not in s:
    assert ANCHOR in s, "START_URL anchor not found (checkin.py 版本变了?)"
    s = s.replace(ANCHOR, CONST + ANCHOR, 1)
if "_install_activity_patch" not in s:
    assert HELPER_ANCHOR in s, "goto_with_retry anchor not found"
    s = s.replace(HELPER_ANCHOR, HELPER + HELPER_ANCHOR, 1)
if "_install_activity_patch(ctx)" not in s:
    assert CALL_OLD in s, "ctx page anchor not found"
    s = s.replace(CALL_OLD, CALL_NEW, 1)

TARGET.write_text(s, encoding="utf-8")
print("patched", TARGET)