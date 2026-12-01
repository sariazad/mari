# تشغيل «مرئي» على Windows Server دون إنترنت
# Running Mar'i on Windows Server, offline

## الخلاصة / Summary

**عربي:** «مرئي» يعمل بحاويات Linux. الطريقة المدعومة للإنتاج على Windows Server هي
آلة افتراضية Ubuntu Server 24.04 على Hyper-V، ويُثبَّت داخلها «الحزمة غير المتصلة»
(offline bundle) التي تحوي كل الصور (images) والإعدادات. لا يحتاج الخادم إلى إنترنت
وقت التثبيت ولا وقت التشغيل.

**English:** Mar'i runs as Linux containers. The supported production path on
Windows Server is an Ubuntu Server 24.04 VM on Hyper-V, with the offline bundle
(all images + configuration) installed inside it. The server needs no internet
access to install or run.

Why not native Windows? Laravel Horizon needs `pcntl` (Linux only), Nginx on
Windows is not production-grade, and Redis/pgvector have no official Windows
builds. Running the same images that are tested is the lower-risk option.

## 1. Build the bundle (machine with internet)

```bash
WITH_DOCKER_DEBS=1 make offline-bundle
# → dist/mari-offline-<version>.tar.gz (+ .sha256)
```

Move the `.tar.gz` to the server (USB/share). Verify the checksum.

## 2. Create the VM (Windows Server, elevated PowerShell)

```powershell
Install-WindowsFeature -Name Hyper-V -IncludeManagementTools -Restart   # once
.\New-MariVm.ps1 -IsoPath D:\iso\ubuntu-24.04-live-server-amd64.iso -SwitchName "LAN" -DataDiskGB 4000
Start-VM mari; vmconnect localhost mari
```

Install Ubuntu Server (minimal, OpenSSH enabled). Then put Docker's data on the
data disk:

```bash
sudo mkfs.ext4 -L mari-data /dev/sdb
echo 'LABEL=mari-data /var/lib/docker ext4 defaults,noatime 0 2' | sudo tee -a /etc/fstab
sudo mkdir -p /var/lib/docker && sudo mount -a
```

## 3. Install

```bash
tar xzf mari-offline-<version>.tar.gz && cd mari-offline-<version>
sudo ./install.sh
```

The installer loads the images, generates `.env` with fresh secrets, starts the
stack with `--pull never --no-build`, migrates, creates the buckets and the
first admin account (printed at the end).

## 4. Updates

Build a new bundle, copy it over, then inside the VM:

```bash
gunzip -c images/mari-images.tar.gz | sudo docker load
sudo docker compose up -d --no-build --pull never
sudo docker compose exec app php artisan migrate --force
```

Keep `.env` — it holds the secrets that sign media URLs and encrypt sessions.

## GPU (optional)

NVENC inside the VM requires **Discrete Device Assignment** of a data-centre
NVIDIA GPU (e.g. A2, L4, T4) — consumer cards are generally not supported for
DDA. Outline (host, VM stopped):

```powershell
$loc = (Get-PnpDevice -FriendlyName "*NVIDIA*" | Get-PnpDeviceProperty DEVPKEY_Device_LocationPaths).Data[0]
Disable-PnpDevice -InstanceId (Get-PnpDevice -FriendlyName "*NVIDIA*").InstanceId -Confirm:$false
Dismount-VMHostAssignableDevice -LocationPath $loc -Force
Set-VM mari -GuestControlledCacheTypes $true -LowMemoryMappedIoSpace 3GB -HighMemoryMappedIoSpace 33280MB -AutomaticStopAction TurnOff
Add-VMAssignableDevice -LocationPath $loc -VMName mari
```

Inside the VM install the NVIDIA driver and NVIDIA Container Toolkit (include
their `.deb` files in the bundle), then start with:

```bash
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d --no-build --pull never
```

With `MARI_ENCODER=auto` the transcoder detects NVENC and falls back to
libx264 automatically.

## Security updates on an air-gapped host

The server never pulls anything by itself. Plan a monthly cycle: rebuild the
bundle on the connected machine (this picks up patched base images), verify,
transfer, `docker load`, `docker compose up -d`. Ubuntu packages can be updated
the same way with an offline apt mirror or `apt-get --download-only` bundles.
