#!/bin/sh
# مساعد NFS وهمي للاختبارات: «الخادم» 127.0.0.1 فقط، والمجلد البعيد هو $MARI_NFS_ROOT/remote<folder>،
# و«التركيب» رابط رمزي إلى نقطة التركيب. نفس واجهة deploy/mari-nfs.sh ونفس رسائل mount.nfs.
set -eu
R="$MARI_NFS_ROOT"
t() { case "$1" in main) echo "$R/mari-nfs" ;; test) echo "$R/mari-nfs-test" ;; *) echo "bad target" >&2; exit 2 ;; esac; }
case "${1:-}" in
    mount)
        src="$R/remote$3"; tt="$(t "$4")"
        if [ "$2" != "127.0.0.1" ]; then echo "mount.nfs: access denied by server while mounting $2:$3" >&2; exit 32; fi
        if [ ! -d "$src" ]; then echo "mount.nfs: mounting $2:$3 failed, reason given by server: No such file or directory" >&2; exit 32; fi
        rm -rf "$tt"; ln -s "$src" "$tt" ;;
    umount)
        tt="$(t "$2")"
        if [ -L "$tt" ]; then rm "$tt"; fi
        mkdir -p "$tt" ;;
    status)
        tt="$(t "$2")"
        if [ -L "$tt" ]; then echo mounted; else echo not-mounted; fi ;;
    *) exit 2 ;;
esac
