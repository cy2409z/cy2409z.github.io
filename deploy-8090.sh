#!/usr/bin/env bash
# Run in your terminal with: sudo bash /home/cy2409/workspace/homepage/GlassHome/deploy-8090.sh
# Only deploys runtime assets. Does not modify nginx configuration or restart containers.
set -Eeuo pipefail
umask 077
BASE=/opt/1panel/apps/openresty/openresty
TARGET="$BASE/root/homepage"
CONFIG="$BASE/conf/http.d/homepage-8090.conf"
SOURCE=/home/cy2409/workspace/homepage/GlassHome
BACKUP=''
STAGE=''
SWITCHED=0
COMMITTED=0

fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || fail '请用 sudo bash 执行此脚本，不要把密码发到聊天中。'
for cmd in docker python3 curl cp stat sha256sum flock; do command -v "$cmd" >/dev/null || fail "缺少命令 $cmd"; done
# Prevent two deployments from swapping the same directory concurrently.
exec 9>/run/lock/glasshome-8090.lock
flock -n 9 || fail '另一个 GlassHome 部署正在进行。'
[[ $(realpath "$BASE") == "$BASE" ]] || fail 'OpenResty 路径包含符号链接，停止。'
[[ -d "$TARGET" && ! -L "$TARGET" && -f "$CONFIG" && ! -L "$CONFIG" ]] || fail '站点或配置路径异常。'
[[ $(realpath "$TARGET") == /opt/1panel/apps/openresty/openresty/root/homepage ]] || fail '站点路径不符。'
[[ $(stat -c %d "$TARGET") == $(stat -c %d "$BASE") ]] || fail '站点与备份目录不在同一文件系统。'

# Find the running container by exact bind mount, not an assumed container name.
CONTAINER=$(python3 - "$BASE" <<'PY'
import json, subprocess, sys
base=sys.argv[1]
ids=subprocess.check_output(['docker','ps','-q'],text=True).split()
if not ids: raise SystemExit('没有运行中的 Docker 容器。')
items=json.loads(subprocess.check_output(['docker','inspect',*ids],text=True))
matches=[]
for c in items:
    mounts={m['Destination']:m for m in c.get('Mounts',[])}
    root=mounts.get('/usr/share/nginx/html',{})
    conf=mounts.get('/usr/local/openresty/nginx/conf/http.d',{})
    if root.get('Source')==base+'/root' and conf.get('Source')==base+'/conf/http.d' and root.get('Type')=='bind':
        if c['HostConfig']['NetworkMode']!='host': raise SystemExit('容器不是已确认的 host 网络模式。')
        matches.append(c['Id'])
if len(matches)!=1: raise SystemExit(f'匹配的 OpenResty 容器数量异常：{len(matches)}')
print(matches[0])
PY
)
[[ -n "$CONTAINER" ]] || fail '未确认容器。'
printf '已确认容器：%s\n' "$CONTAINER"
# Confirm the expected site directives before any deployment changes.
python3 - "$CONFIG" <<'PY'
import re,sys
s='\n'.join(line.split('#',1)[0] for line in open(sys.argv[1]))
for pattern in [r'listen\s+8090\s*;', r'listen\s+\[::\]:8090\s*;',r'root\s+/usr/share/nginx/html/homepage\s*;',r'index\s+index\.html\s*;']:
    if not re.search(pattern,s): raise SystemExit('8090 配置与预期不符，未部署。')
PY
docker exec "$CONTAINER" openresty -t

BACKUP="$BASE/glasshome-backups/$(date +%Y%m%d-%H%M%S)-$$"
[[ ! -e "$BACKUP" ]] || fail '备份目标已存在。'
mkdir -p "$BACKUP"
chmod 700 "$BASE/glasshome-backups" "$BACKUP"
cp -a "$CONFIG" "$BACKUP/homepage-8090.conf"
cp -a "$BASE/conf/nginx.conf" "$BACKUP/nginx.conf"
cp -a "$BASE/docker-compose.yml" "$BACKUP/docker-compose.yml"
docker inspect "$CONTAINER" > "$BACKUP/container-inspect.json"
docker exec "$CONTAINER" openresty -T > "$BACKUP/nginx-config-test.txt" 2>&1
python3 - "$BACKUP/nginx-config-test.txt" <<'PY'
from pathlib import Path
import sys
text=Path(sys.argv[1]).read_text()
expected='# configuration file /usr/local/openresty/nginx/conf/http.d/homepage-8090.conf:'
if expected not in text: raise SystemExit('OpenResty 未加载预期的 homepage-8090.conf，未部署。')
PY
curl --noproxy '*' --fail --silent --show-error --max-time 10 -D "$BACKUP/before-headers.txt" http://127.0.0.1:8090/ -o "$BACKUP/before-index.html"
CONFIG_HASH=$(sha256sum "$CONFIG")
STAGE=$(mktemp -d "$BASE/.glasshome-stage-XXXXXXXX")

# Stage exactly the five runtime files, with normal web-readable permissions.
python3 - "$SOURCE" "$STAGE" "$BACKUP" <<'PY'
from pathlib import Path
import hashlib,json,shutil,sys
src,stage,backup=map(Path,sys.argv[1:])
files=['index.html','styles.css','app.js','assets/avatar.jpg','assets/background.jpg']
manifest={}
for name in files:
    source=src/name
    if not source.is_file() or source.is_symlink(): raise SystemExit(f'资源缺失或为链接：{source}')
    dest=stage/name
    dest.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(source,dest)
    dest.chmod(0o644)
    manifest[name]=hashlib.sha256(dest.read_bytes()).hexdigest()
for directory in [stage,stage/'assets']: directory.chmod(0o755)
(backup/'manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
PY

# Retain the entire previous directory, including ownership and modes, outside webroot.
# The two renames can cause a very brief 404 window; no service restart is needed.
rollback_on_error() {
  status=$?
  trap - EXIT INT TERM
  if [[ $COMMITTED == 0 && -d "$BACKUP/site" ]]; then
    printf '\n部署未完成，恢复旧主页……\n' >&2
    if [[ -e "$TARGET" ]]; then
      [[ $(realpath "$TARGET") == "$BASE/root/homepage" && ! -L "$TARGET" && ! -e "$BACKUP/failed-site" ]] || exit 2
      mv -- "$TARGET" "$BACKUP/failed-site"
    fi
    [[ ! -e "$TARGET" && $(realpath -m "$BACKUP/site") == "$BACKUP/site" ]] || exit 2
    mv -- "$BACKUP/site" "$TARGET"
    printf '旧主页已恢复。失败记录保留于 %s\n' "$BACKUP" >&2
  fi
  exit "$status"
}
trap rollback_on_error EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# Recheck every resolved move target immediately before swapping.
[[ $(realpath "$TARGET") == "$BASE/root/homepage" && ! -L "$TARGET" ]] || fail '站点路径发生变化。'
[[ $(realpath "$STAGE") == "$STAGE" && "$STAGE" == "$BASE"/.glasshome-stage-* && ! -L "$STAGE" ]] || fail '暂存路径异常。'
[[ $(realpath -m "$BACKUP/site") == "$BACKUP/site" && ! -e "$BACKUP/site" ]] || fail '备份站点路径异常。'
mv -- "$TARGET" "$BACKUP/site"
mv -- "$STAGE" "$TARGET"
SWITCHED=1

# Confirm bind mount visibility and that the original configuration is untouched.
docker exec "$CONTAINER" test -r /usr/share/nginx/html/homepage/assets/background.jpg
docker exec "$CONTAINER" openresty -t
[[ $(sha256sum "$CONFIG") == "$CONFIG_HASH" ]] || fail '部署期间配置被其他进程修改。'
# Check actual HTTP bytes, headers and MIME types, not just file existence.
python3 - "$BACKUP" <<'PY'
from pathlib import Path
import hashlib,json,subprocess,sys
backup=Path(sys.argv[1]); manifest=json.loads((backup/'manifest.json').read_text())
for host in ['127.0.0.1','192.168.4.52']:
    for name,expected in manifest.items():
        url=f'http://{host}:8090/'+('' if name=='index.html' else name)
        result=subprocess.run(['curl','--noproxy','*','--fail','--silent','--show-error','--max-time','15',url],capture_output=True,check=True)
        if hashlib.sha256(result.stdout).hexdigest()!=expected: raise SystemExit(f'HTTP 内容不匹配：{url}')
        headers=subprocess.check_output(['curl','--noproxy','*','--fail','--silent','--show-error','--head','--max-time','15',url],text=True)
        parsed=dict(line.split(':',1) for line in headers.lower().splitlines() if ':' in line)
        mime=parsed.get('content-type','').strip()
        valid=(name.endswith('.html') and mime.startswith('text/html') or
               name.endswith('.css') and mime.startswith('text/css') or
               name.endswith('.js') and ('javascript' in mime) or
               name.endswith('.jpg') and mime=='image/jpeg')
        if not valid: raise SystemExit(f'MIME 类型不符：{url} {mime}')
        if parsed.get('x-content-type-options','').strip()!='nosniff': raise SystemExit('nosniff 安全头不符。')
        if parsed.get('cache-control','').strip()!='no-cache': raise SystemExit('no-cache 设置不符。')
        with (backup/'verification.txt').open('a') as log: log.write(f'PASS {url} SHA256={expected} MIME={mime}\n')
        print(f'PASS {url}')
PY
COMMITTED=1
trap - EXIT INT TERM
printf '\n部署成功。备份：%s\n' "$BACKUP"
printf '访问：http://192.168.4.52:8090/\n'
printf '未改配置、端口、Docker Compose 或其他站点。静态文件立即生效，无需 reload。\n'
printf '请把这个备份路径和 PASS 输出发回聊天，以继续浏览器验收。\n'
