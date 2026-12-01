<#
.SYNOPSIS
  Creates the Hyper-V virtual machine that hosts Mar'i on Windows Server.

.DESCRIPTION
  Mar'i runs as Linux containers. On Windows Server the supported, production
  path is an Ubuntu Server 24.04 VM on Hyper-V; the offline bundle is then
  installed inside the VM. This script creates the VM with a separate data
  disk for media (object storage), database and search index.

  Run in an elevated PowerShell on the Windows Server host:
    .\New-MariVm.ps1 -IsoPath D:\iso\ubuntu-24.04-live-server-amd64.iso `
                     -SwitchName "LAN" -DataDiskGB 4000

.NOTES
  GPU (optional): NVENC inside the VM needs Discrete Device Assignment (DDA)
  of a data-centre NVIDIA GPU. See README-windows.md, section "GPU".
#>
[CmdletBinding()]
param(
    [string] $VmName = 'mari',
    [Parameter(Mandatory)] [string] $IsoPath,
    [Parameter(Mandatory)] [string] $SwitchName,
    [string] $VmRoot = 'D:\Hyper-V\mari',
    [int] $CpuCount = 8,
    [int64] $MemoryGB = 32,
    [int64] $OsDiskGB = 120,
    [int64] $DataDiskGB = 2000
)

$ErrorActionPreference = 'Stop'

if (-not (Get-Module -ListAvailable -Name Hyper-V)) {
    throw 'The Hyper-V role/module is not installed. Install-WindowsFeature -Name Hyper-V -IncludeManagementTools -Restart'
}
if (-not (Test-Path $IsoPath)) { throw "ISO not found: $IsoPath" }
if (-not (Get-VMSwitch -Name $SwitchName -ErrorAction SilentlyContinue)) { throw "Virtual switch not found: $SwitchName" }
if (Get-VM -Name $VmName -ErrorAction SilentlyContinue) { throw "A VM named '$VmName' already exists." }

New-Item -ItemType Directory -Force -Path $VmRoot | Out-Null
$osDisk = Join-Path $VmRoot "$VmName-os.vhdx"
$dataDisk = Join-Path $VmRoot "$VmName-data.vhdx"

Write-Host "Creating disks..."
New-VHD -Path $osDisk -SizeBytes ($OsDiskGB * 1GB) -Dynamic | Out-Null
New-VHD -Path $dataDisk -SizeBytes ($DataDiskGB * 1GB) -Dynamic | Out-Null

Write-Host "Creating VM $VmName (Gen 2)..."
New-VM -Name $VmName -Generation 2 -MemoryStartupBytes ($MemoryGB * 1GB) -VHDPath $osDisk -SwitchName $SwitchName -Path $VmRoot | Out-Null
Set-VM -Name $VmName -ProcessorCount $CpuCount -StaticMemory -AutomaticStartAction Start -AutomaticStopAction ShutDown -CheckpointType Production
Add-VMHardDiskDrive -VMName $VmName -Path $dataDisk
Add-VMDvdDrive -VMName $VmName -Path $IsoPath
# Ubuntu boots with Secure Boot using the Microsoft UEFI CA template.
Set-VMFirmware -VMName $VmName -EnableSecureBoot On -SecureBootTemplate 'MicrosoftUEFICertificateAuthority' `
    -FirstBootDevice (Get-VMDvdDrive -VMName $VmName)
Enable-VMIntegrationService -VMName $VmName -Name 'Guest Service Interface'

Write-Host ""
Write-Host "VM created. Next:"
Write-Host "  1. Start-VM $VmName ; vmconnect localhost $VmName  — install Ubuntu Server 24.04 (OpenSSH on)."
Write-Host "  2. Inside the VM, mount the data disk at /var/lib/docker (see README-windows.md)."
Write-Host "  3. Copy the offline bundle into the VM and run: sudo ./install.sh"
