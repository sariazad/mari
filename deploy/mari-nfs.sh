#!/bin/sh
# مرئي — مساعد تركيب NFS (يعمل بصلاحية root عبر sudo، ولا يقبل إلا أوامر ومسارات محددة).
#   mari-nfs mount <server> </folder> <main|test>
#   mari-nfs umount <main|test>
#   mari-nfs status <main|test>
# نقاط التركيب ثابتة: /mnt/mari-nfs (التخزين الفعلي) و /mnt/mari-nfs-test (للاختبار والمزامنة).
set -eu
PATH=/usr/sbin:/usr/bin:/sbin:/bin

target() {
    case "${1:-}" in
        main) echo /mnt/mari-nfs ;;
        test) echo /mnt/mari-nfs-test ;;
        *) echo "bad target" >&2; exit 2 ;;
    esac
}

case "${1:-}" in
    mount)
        [ $# -eq 4 ] || { echo "usage: mount <server> <folder> <main|test>" >&2; exit 2; }
        server="$2"; folder="$3"; t="$(target "$4")"
        printf '%s' "$server" | grep -Eq '^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$' || { echo "bad server" >&2; exit 2; }
        printf '%s' "$folder" | grep -Eq '^/[A-Za-z0-9._/-]{0,250}$' || { echo "bad folder" >&2; exit 2; }
        case "$folder" in *..*) echo "bad folder" >&2; exit 2 ;; esac
        mkdir -p "$t"
        if mountpoint -q "$t"; then umount -l "$t" || true; fi
        # soft + مهلات: انقطاع الخادم يعيد خطأ بدل تجميد العملية. nolock لـ NFSv3 دون rpc.statd (يُتجاهل في v4).
        timeout 30 mount -t nfs -o rw,soft,timeo=150,retrans=3,nolock,noatime "$server:$folder" "$t"
        ;;
    umount)
        [ $# -eq 2 ] || exit 2
        t="$(target "$2")"
        if mountpoint -q "$t"; then umount -l "$t"; fi
        ;;
    status)
        [ $# -eq 2 ] || exit 2
        t="$(target "$2")"
        if mountpoint -q "$t"; then echo mounted; else echo not-mounted; fi
        ;;
    *)
        echo "usage: mari-nfs mount|umount|status ..." >&2; exit 2 ;;
esac
