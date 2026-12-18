<# : ---------------- CMD part (PowerShell sees this as a comment) ----------------
@echo off
title Smart Hotspot Pro - Laptop Fix
net session >nul 2>&1
if errorlevel 1 if not defined HOTSPOT_NONINTERACTIVE (
    echo Asking for Administrator permission...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([ScriptBlock]::Create((Get-Content -LiteralPath '%~f0' -Raw -Encoding UTF8)))"
set RC=%errorlevel%
if not defined HOTSPOT_NONINTERACTIVE pause
exit /b %RC%
#>
# ======================= PowerShell part =======================
# Smart Hotspot Pro - Windows side fixer.
# Diagnoses the Wi-Fi card, cleans the saved profile, resets what is safe to reset,
# then tries several security profiles (WPA2-AES, WPA3/WPA2 transition) until one connects.
# Log: Desktop\Hotspot-Fix-Log.txt

$ErrorActionPreference = 'Continue'
$NonInteractive = [bool]$env:HOTSPOT_NONINTERACTIVE
$Desktop = [Environment]::GetFolderPath('Desktop')
if (-not $Desktop -or -not (Test-Path $Desktop)) { $Desktop = $env:TEMP }
$Log = Join-Path $Desktop 'Hotspot-Fix-Log.txt'
try { Start-Transcript -Path $Log -Force | Out-Null } catch {}

function Say($msg, $color = 'Gray') { Write-Host $msg -ForegroundColor $color }
function Step($n, $msg) { Write-Host ''; Write-Host "[$n] $msg" -ForegroundColor Cyan }
function Ok($msg)   { Say "    OK   $msg" 'Green' }
function Warn($msg) { Say "    WARN $msg" 'Yellow' }
function Bad($msg)  { Say "    FAIL $msg" 'Red' }

function Get-Field($lines, $key) {
    foreach ($l in $lines) {
        if ($l -match ('^\s*' + [regex]::Escape($key) + '\s*:\s*(.*)$')) { return $Matches[1].Trim() }
    }
    return $null
}

function Get-WifiState($iface) {
    $o = @(netsh wlan show interfaces 2>$null)
    # keep only the block of our interface
    $block = @(); $in = $false
    foreach ($l in $o) {
        if ($l -match '^\s*Name\s*:\s*(.*)$') { $in = ($Matches[1].Trim() -eq $iface) }
        if ($in) { $block += $l }
    }
    if ($block.Count -eq 0) { $block = $o }
    [pscustomobject]@{
        State   = Get-Field $block 'State'
        SSID    = Get-Field $block 'SSID'
        Radio   = Get-Field $block 'Radio type'
        Auth    = Get-Field $block 'Authentication'
        Channel = Get-Field $block 'Channel'
        Band    = Get-Field $block 'Band'
        Signal  = Get-Field $block 'Signal'
    }
}

function New-ProfileXml($ssid, $pass, $auth, $transition) {
    $e = [Security.SecurityElement]
    $hex = -join ([Text.Encoding]::UTF8.GetBytes($ssid) | ForEach-Object { $_.ToString('X2') })
    $trans = ''
    if ($transition) { $trans = '<transitionMode xmlns="http://www.microsoft.com/networking/WLAN/profile/v4">true</transitionMode>' }
    return @"
<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">
  <name>$($e::Escape($ssid))</name>
  <SSIDConfig>
    <SSID><hex>$hex</hex><name>$($e::Escape($ssid))</name></SSID>
    <nonBroadcast>true</nonBroadcast>
  </SSIDConfig>
  <connectionType>ESS</connectionType>
  <connectionMode>auto</connectionMode>
  <MSM>
    <security>
      <authEncryption>
        <authentication>$auth</authentication>
        <encryption>AES</encryption>
        <useOneX>false</useOneX>
        $trans
      </authEncryption>
      <sharedKey>
        <keyType>passPhrase</keyType>
        <protected>false</protected>
        <keyMaterial>$($e::Escape($pass))</keyMaterial>
      </sharedKey>
    </security>
  </MSM>
  <MacRandomization xmlns="http://www.microsoft.com/networking/WLAN/profile/v3">
    <enableRandomization>false</enableRandomization>
  </MacRandomization>
</WLANProfile>
"@
}

Say '=================================================' 'Cyan'
Say '  Smart Hotspot Pro  -  Laptop Wi-Fi Fix' 'Cyan'
Say '=================================================' 'Cyan'
Say "Log file: $Log"

# ---------------------------------------------------------------- 1. adapter
Step 1 'Checking the Wi-Fi adapter'
$svc = Get-Service -Name WlanSvc -ErrorAction SilentlyContinue
if (-not $svc) {
    Bad 'WLAN AutoConfig service not found. This PC has no Wi-Fi support installed.'
    try { Stop-Transcript | Out-Null } catch {}
    exit 2
}
if ($svc.Status -ne 'Running') {
    Warn 'WLAN AutoConfig service is stopped - starting it'
    try { Set-Service WlanSvc -StartupType Automatic; Start-Service WlanSvc; Ok 'Service started' } catch { Bad "Could not start it: $($_.Exception.Message)" }
}
$ifLines = @(netsh wlan show interfaces 2>$null)
$Iface = Get-Field $ifLines 'Name'
if (-not $Iface) {
    Bad 'No Wi-Fi interface found. Turn Wi-Fi ON (or Airplane mode OFF) and run again.'
    try { Stop-Transcript | Out-Null } catch {}
    exit 3
}
Ok "Interface: $Iface"

$drv = @(netsh wlan show drivers 2>$null)
$drvName = Get-Field $drv 'Driver'
$drvDate = Get-Field $drv 'Date'
$radios  = Get-Field $drv 'Radio types supported'
$hasWpa3 = [bool]($drv | Select-String -SimpleMatch 'WPA3')
$has5    = $radios -match '802\.11(a|ac|ax|be)\b'
Say "    Card   : $drvName"
Say "    Driver : $drvDate"
Say "    Radios : $radios"
if ($has5) { Ok 'Card supports 5 GHz' } else { Warn 'Card is 2.4 GHz only -> phone hotspot MUST be on 2.4 GHz' }
if ($hasWpa3) { Ok 'Card supports WPA3' } else { Warn 'Card has no WPA3 -> phone hotspot MUST be WPA2-Personal' }
if ($drvDate -match '(19|20)\d{2}') {
    $yr = [int]$Matches[0]
    if ((Get-Date).Year - $yr -ge 4) { Warn "Driver is from $yr - old drivers often fail with new phones. Update it (Windows Update > Optional updates > Driver updates)." }
}

# ---------------------------------------------------------------- 2. inputs
Step 2 'Hotspot details'
if ($NonInteractive) {
    $Ssid = $env:HOTSPOT_SSID; $Pass = $env:HOTSPOT_PASS
} else {
    $nets = @(netsh wlan show networks 2>$null | Select-String '^\s*SSID \d+\s*:\s*(.+)$' | ForEach-Object { $_.Matches[0].Groups[1].Value.Trim() } | Where-Object { $_ })
    if ($nets.Count) { Say ('    Networks visible now: ' + ($nets -join ' | ')) }
    $Ssid = Read-Host '    Type the hotspot name EXACTLY (capital/small letters matter)'
    $sec  = Read-Host '    Type the hotspot password' -AsSecureString
    $Pass = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}
if (-not $Ssid) { Bad 'No hotspot name given.'; try { Stop-Transcript | Out-Null } catch {}; exit 4 }
if (-not $Pass -or $Pass.Length -lt 8) { Warn 'Password is shorter than 8 characters - Wi-Fi passwords must be 8+ characters.' }
$visible = [bool](netsh wlan show networks 2>$null | Select-String -SimpleMatch $Ssid)
if ($visible) { Ok "'$Ssid' is visible to the laptop" } else { Warn "'$Ssid' is NOT visible right now (we will still try - it may be hidden or on 5/6 GHz)" }

# ---------------------------------------------------------------- 3. cleanup
Step 3 'Cleaning old settings'
netsh wlan delete profile name="$Ssid" interface="$Iface" 2>$null | Out-Null
Ok 'Old saved profile removed (if it existed)'
ipconfig /flushdns | Out-Null; Ok 'DNS cache flushed'
netsh interface ip set address name="$Iface" source=dhcp 2>$null | Out-Null
netsh interface ip set dns name="$Iface" source=dhcp 2>$null | Out-Null
Ok 'IPv4 + DNS set to automatic (DHCP)'
try {
    Disable-NetAdapterPowerManagement -Name $Iface -NoRestart -ErrorAction Stop | Out-Null
    Ok 'Adapter power saving disabled'
} catch { Warn 'Could not change adapter power saving (driver does not allow it)' }
try {
    Restart-NetAdapter -Name $Iface -Confirm:$false -ErrorAction Stop
    Ok 'Wi-Fi adapter restarted'
    Start-Sleep -Seconds 8
} catch { Warn "Could not restart adapter: $($_.Exception.Message)" }

# ---------------------------------------------------------------- 4. connect attempts
Step 4 'Trying to connect'
$variants = @(
    @{ Name = 'WPA2-Personal (AES)';        Auth = 'WPA2PSK'; Trans = $false },
    @{ Name = 'WPA3 / WPA2 transition';      Auth = 'WPA3SAE'; Trans = $true  },
    @{ Name = 'WPA3-Personal only';          Auth = 'WPA3SAE'; Trans = $false }
)
if (-not $hasWpa3) { $variants = @($variants[0]) }
$Tmp = Join-Path $env:TEMP 'hotspot-fix-profile.xml'
$connected = $false; $used = $null

foreach ($v in $variants) {
    Say "    -> $($v.Name)"
    New-ProfileXml $Ssid $Pass $v.Auth $v.Trans | Set-Content -LiteralPath $Tmp -Encoding UTF8
    $add = netsh wlan add profile filename="$Tmp" interface="$Iface" user=all 2>&1
    if ($LASTEXITCODE -ne 0) { Warn "profile rejected: $($add -join ' ')"; continue }
    netsh wlan connect name="$Ssid" ssid="$Ssid" interface="$Iface" 2>&1 | Out-Null
    for ($i = 0; $i -lt 15; $i++) {
        Start-Sleep -Seconds 2
        $st = Get-WifiState $Iface
        if ($st.State -match '^connected' -and $st.SSID -eq $Ssid) { $connected = $true; break }
    }
    if ($connected) { $used = $v.Name; break }
    Bad 'did not connect'
    netsh wlan delete profile name="$Ssid" interface="$Iface" 2>$null | Out-Null
}
Remove-Item -LiteralPath $Tmp -Force -ErrorAction SilentlyContinue
$Pass = $null

# ---------------------------------------------------------------- 5. result
Step 5 'Result'
if ($connected) {
    $st = Get-WifiState $Iface
    Ok "CONNECTED to '$Ssid' using $used"
    Say "    Radio $($st.Radio) | Band $($st.Band) | Channel $($st.Channel) | Signal $($st.Signal)"
    ipconfig /renew "$Iface" 2>$null | Out-Null
    Start-Sleep -Seconds 3
    $ip = (Get-NetIPAddress -InterfaceAlias $Iface -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -First 1).IPAddress
    if ($ip -like '169.254.*' -or -not $ip) {
        Bad "Connected but got no IP ($ip). Turn the hotspot OFF and ON, then run this file again."
    } else {
        Ok "IP address: $ip"
        $dns = $false; try { Resolve-DnsName google.com -ErrorAction Stop | Out-Null; $dns = $true } catch {}
        $net = Test-Connection 8.8.8.8 -Count 2 -Quiet -ErrorAction SilentlyContinue
        if ($net -and $dns) { Ok 'Internet works' }
        elseif ($net) { Warn 'Internet works but DNS fails -> setting DNS 8.8.8.8'; netsh interface ip set dns name="$Iface" static 8.8.8.8 | Out-Null }
        else { Warn 'No internet through the phone: check mobile data / VPN on the phone, or your plan may block hotspot.' }
    }
    Say ''
    Say "Tip: keep the phone hotspot on the same settings. The working profile was saved as '$Ssid'." 'Green'
} else {
    Bad "Could not connect to '$Ssid' with any security type."
    Say ''
    Say '    Windows says the reason was:' 'Yellow'
    try {
        Get-WinEvent -LogName 'Microsoft-Windows-WLAN-AutoConfig/Operational' -MaxEvents 60 -ErrorAction Stop |
            Where-Object { $_.Id -in 8002, 11006, 12013, 11010, 8003 } | Select-Object -First 3 |
            ForEach-Object {
                $m = ($_.Message -split "`r?`n" | Where-Object { $_ -match 'Reason|Failure|Network SSID|Auth' }) -join ' | '
                Say "    $($_.TimeCreated.ToString('HH:mm:ss'))  [$($_.Id)]  $m"
            }
    } catch { Say '    (event log not available)' }
    netsh wlan show wlanreport 2>$null | Out-Null
    Say ''
    Say '    What to do next:' 'Yellow'
    Say '     1) On the phone: Hotspot > Security = WPA2-Personal, AP band = 2.4 GHz, then turn it OFF and ON.'
    Say '     2) Update the Wi-Fi driver (Windows Update > Advanced > Optional updates > Driver updates).'
    Say '     3) Device Manager > Network adapters > your Wi-Fi > Advanced > Country Region (2.4GHz) = #5 (1-14).'
    Say '     4) Full network reset (needs restart):  netsh winsock reset  then  netsh int ip reset'
    Say '     Detailed report: C:\ProgramData\Microsoft\Windows\WlanReport\wlan-report-latest.html'
    if (-not $NonInteractive) {
        $ans = Read-Host '    Do the full network reset now? (y/n)'
        if ($ans -match '^[yY]') { netsh winsock reset; netsh int ip reset; Say '    Done. RESTART the laptop, then run this file again.' 'Green' }
    }
}
Say ''
Say "Log saved to: $Log"
try { Stop-Transcript | Out-Null } catch {}
if ($connected) { exit 0 } else { exit 1 }
