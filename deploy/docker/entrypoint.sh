#!/bin/sh
set -eu

# 兼容 bind mount / named volume：首次启动把卷权限收敛给 dcd（UID 10001），
# 再用 setpriv 以非 root 身份执行网关进程。已以非 root 启动时保持调用者身份。
if [ "$(id -u)" = "0" ]; then
  mkdir -p /data /cache
  chown -R dcd:dcd /data /cache
  if [ -d /opt/dcd-cache ] && [ -z "$(ls -A /cache 2>/dev/null || true)" ]; then
    cp -a /opt/dcd-cache/. /cache/
    chown -R dcd:dcd /cache
  fi
  exec setpriv --reuid=10001 --regid=10001 --init-groups "$@"
fi

mkdir -p /data /cache 2>/dev/null || true
if [ -d /opt/dcd-cache ] && [ -z "$(ls -A /cache 2>/dev/null || true)" ]; then
  cp -a /opt/dcd-cache/. /cache/ 2>/dev/null || true
fi
exec "$@"
