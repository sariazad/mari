#!/bin/sh
# Writes the S3 identity file from environment variables, then starts an
# all-in-one SeaweedFS server (master + volume + filer + S3 gateway).
#
# Identities:
#   mari       — full access (application, tusd)
#   anonymous  — read-only on the renditions bucket. The S3 port is reachable
#                only on the internal Docker network; Nginx is the public gate
#                and checks the signed token before proxying.
set -e

mkdir -p /etc/seaweedfs /data

cat > /etc/seaweedfs/s3.json <<EOF
{
  "identities": [
    {
      "name": "mari",
      "credentials": [
        { "accessKey": "${MARI_S3_KEY}", "secretKey": "${MARI_S3_SECRET}" }
      ],
      "actions": ["Admin", "Read", "List", "Tagging", "Write"]
    },
    {
      "name": "anonymous",
      "actions": ["Read:${MARI_BUCKET_RENDITIONS:-renditions}"]
    }
  ]
}
EOF

exec weed server \
  -dir=/data \
  -ip=seaweedfs \
  -ip.bind=0.0.0.0 \
  -master.volumeSizeLimitMB="${SEAWEED_VOLUME_SIZE_MB:-1024}" \
  -volume.max=0 \
  -filer \
  -s3 \
  -s3.port=8333 \
  -s3.config=/etc/seaweedfs/s3.json
