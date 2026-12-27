# M0 Runbook · Lecture Atlas Prometheus

[Brief ฉบับที่ 3](planning-brief_3_2.md) · [สัญญา L0–L5](03-vnext-nasa-architecture.md) · [Resolver](04-config-cascade-spec.md) · [Fixtures, telemetry และ gates](05-benchmark-assets-and-migration-roadmap.md)

**ขอบเขต** เตรียมขั้นตอนและ dry run สำหรับ v0.4.49 แยกจากการเริ่ม M0 จริง เริ่มจาก PowerShell 7.4 ขึ้นไปในราก repo ใช้ Git ที่รองรับ `worktree add --orphan` และ Python 3 ถ้าทำเฉพาะ preflight ให้รันส่วน A, C, D และ F ตามลำดับ ส่วน B ปิดไว้โดย default ส่วน E เป็นการตรวจเครื่องแยก ห้ามใช้ข้อมูลหรือ profile ที่ใช้งานประจำ ไม่มีขั้นตอน push, reset, clean, force, uninstall หรือแก้ workflow ในคู่มือนี้

## A · ตรวจ source ก่อนแยกสาย

คำสั่งตรวจ HEAD เข้มงวดสำหรับ checkout ต้นทางของการเตรียม M0 เก็บชื่อ branch, สถานะเอกสารที่ยังไม่ commit และ worktree เดิมไว้ดู ห้าม stash หรือย้ายงานของผู้ใช้ หาก HEAD ไม่ตรง ให้หยุดและใช้ checkout ต้นทางที่ถูกต้อง

```powershell
# A-pin
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$repo = (git rev-parse --show-toplevel).Trim()
$pin = '6f286dd2cfd67fe4aa838b50b6b74f9e56e70d95'
$tag = 'v0.4.49'
$ghRepo = 'kittawat-thongpud/Lecture-Atlas'
$peeled = (git -C $repo rev-parse --verify "refs/tags/$tag^{commit}").Trim()
$head = (git -C $repo rev-parse --verify 'HEAD^{commit}').Trim()
if ($peeled -cne $pin -or $head -cne $pin) { throw 'M0 source mismatch' }
git -C $repo show -s --format='%H %T %cI' $pin
git -C $repo status --short --branch --untracked-files=all
git -C $repo worktree list --porcelain
git -C $repo diff --exit-code $pin -- web app desktop shared
git --version
$PSVersionTable.PSVersion.ToString()
$parent = Split-Path -Parent $repo
$legacy = Join-Path $parent 'atlas-legacy'
$next = Join-Path $parent 'atlas-prometheus'
$evidence = Join-Path ([IO.Path]::GetTempPath()) ('atlas-m0-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $evidence | Out-Null
$evidence
```

เก็บหลักฐานถาวรในพื้นที่ควบคุมสิทธิ์ของโครงการก่อนจบงาน โฟลเดอร์ชั่วคราวข้างต้นใช้แยกรอบทดลองเท่านั้น จัดเก็บ snapshot ของ docs พร้อม digest แยกจาก release commit เพราะไฟล์ untracked ไม่ติดไปกับ worktree ใหม่ ขั้นตอนนี้เขียนเฉพาะพื้นที่หลักฐาน

```powershell
# A-docs
$docs = Join-Path $repo 'docs/vnext-architecture'
$design = Join-Path $evidence 'design'
New-Item -ItemType Directory -Path $design | Out-Null
$names = @('planning-brief_3_2.md','planning-brief_3.md','planning-brief.md','01-current-architecture-audit.md',
  '02-competitor-teardown-and-feature-matrix.md','03-vnext-nasa-architecture.md',
  '04-config-cascade-spec.md','config-schema.example.json',
  '05-benchmark-assets-and-migration-roadmap.md','M0-runbook.md')
$designHashes = foreach ($name in $names) {
  $from = Join-Path $docs $name
  $to = Join-Path $design $name
  Copy-Item -LiteralPath $from -Destination $to
  $sha = (Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash
  if ((Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash -ne $sha) { throw $name }
  [ordered]@{ name=$name; sha256=$sha.ToLowerInvariant() }
}
$designHashes | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'design.json') -Encoding utf8NoBOM
```

## B · สร้าง worktree ในพื้นที่ที่เลือกเท่านั้น

**Dry run** สร้าง local clone ในโฟลเดอร์ชั่วคราวที่ว่าง ตั้ง working directory เป็น clone แล้วรัน A ใหม่ก่อน B ถ้า clone ยังไม่มี docs ให้คัดลอกชุด design ที่ตรวจแล้วเข้า `docs/vnext-architecture/` ของ clone ก่อน A-docs ไม่มีขั้นตอนนี้ใน repo ต้นทาง

```powershell
# B-sandbox
$lab = Join-Path $evidence 'sandbox'
New-Item -ItemType Directory -Path $lab | Out-Null
$scratch = Join-Path $lab 'seed'
git clone --local --no-hardlinks --no-checkout -- $repo $scratch
git -C $scratch switch --detach $pin
$dest = Join-Path $scratch 'docs/vnext-architecture'
if (Test-Path -LiteralPath $dest) { throw 'Design destination occupied' }
New-Item -ItemType Directory -Path $dest | Out-Null
foreach ($name in $names) { Copy-Item -LiteralPath (Join-Path $design $name) -Destination $dest }
Set-Location -LiteralPath $scratch
```

หลังรัน A ซ้ำใน sandbox ให้ตั้ง `$createLocalRefs = $true` ในบล็อก B-local เมื่อต้องการทดสอบเท่านั้น สำหรับการแยกจริงในอนาคตให้เริ่มจาก A ใน repo ต้นทาง ตรวจปลายทางและเปลี่ยน flag เมื่อเริ่ม milestone จริง คำสั่งจะหยุดถ้าชน branch หรือ path เดิม ไม่แก้ทับกรณีทำค้างไว้ ตรวจสถานะที่เหลือก่อนทำต่อ ใช้ orphan เพื่อไม่ให้ index หรือ build graph เริ่มด้วย runtime รุ่นเก่า ชื่อ branch Prometheus จะแสดงใน symbolic HEAD ก่อนมี commit แรก อย่าตรวจด้วย rev-parse HEAD ใน worktree ที่ยังว่าง

```powershell
# B-local
$createLocalRefs = $false
if ($createLocalRefs) {
  if ((git rev-parse --show-toplevel).Trim() -ne $repo) { throw 'Re-run A in selected repository' }
  if ((git -C $repo rev-parse --verify 'refs/tags/v0.4.49^{commit}').Trim() -cne $pin) { throw 'Tag drift' }
  foreach ($path in @($legacy,$next)) {
    if (Test-Path -LiteralPath $path) { throw "Destination occupied: $path" }
  }
  $branches = @(git -C $repo for-each-ref --format='%(refname)' refs/heads)
  $registrations = @(git -C $repo worktree list --porcelain)
  foreach ($b in @('legacy/v0.4','reforge/v1-prometheus')) {
    if ("refs/heads/$b" -in $branches -or "branch refs/heads/$b" -in $registrations) { throw "Branch in use: $b" }
  }
  if (-not (git -C $repo tag --list 'v0.4.49-legacy')) {
    git -C $repo tag v0.4.49-legacy $pin
  }
  if ((git -C $repo rev-parse --verify 'refs/tags/v0.4.49-legacy^{commit}').Trim() -cne $pin) { throw 'Legacy tag drift' }
  git -C $repo worktree add -b legacy/v0.4 $legacy $pin
  git -C $repo worktree add --orphan -b reforge/v1-prometheus $next
  if ((git -C $legacy rev-parse HEAD).Trim() -cne $pin) { throw 'Legacy drift' }
  if ((git -C $next symbolic-ref --short HEAD).Trim() -ne 'reforge/v1-prometheus') { throw 'Wrong branch' }
  if (@(git -C $next ls-files).Count -ne 0) { throw 'Unexpected v1 source' }
  git -C $repo worktree list --porcelain
  $bundle = Join-Path $evidence 'atlas-legacy.bundle'
  if (Test-Path -LiteralPath $bundle) { throw 'Evidence exists' }
  git -C $repo bundle create $bundle refs/tags/v0.4.49 refs/tags/v0.4.49-legacy refs/heads/legacy/v0.4
  git -C $repo bundle verify $bundle
  Get-FileHash -LiteralPath $bundle -Algorithm SHA256
}
```

ไม่ส่ง tag เพิ่มไป remote เงื่อนไข `.github/workflows/ci.yml:3–7,28–36,294–297` รับ v* แต่ตรวจชื่อ stable ตรงกับเวอร์ชันจริง และ workflow ที่แก้บน branch อื่นไม่เปลี่ยน commit เก่า เก็บ bundle และเอกสารแยก ตรวจการเปิดจาก bundle แบบ offline ก่อนใช้เป็น baseline ถาวร ห้ามนำ `:shared` หรือโค้ดเปิดคลัง SQLite เดิมเข้ารุ่นใหม่

## C · ตรวจ artifact ที่เผยแพร่

ใช้ [release v0.4.49](https://github.com/kittawat-thongpud/Lecture-Atlas/releases/tag/v0.4.49) คำสั่ง download เป็น read-only ต่อ GitHub ใช้ GitHub CLI ที่อ่าน public release ได้ ตรวจชื่อจริงตาม `.github/workflows/ci.yml:318–336,356–376` กรณี offline ให้ตั้ง `$artifacts` ไปยังโฟลเดอร์สำเนาที่เก็บจาก C-download และข้ามเฉพาะบล็อก download อย่าใช้ APK unsigned หรือ ZIP ที่ build ใหม่แทน

```powershell
# C-download
$artifacts = Join-Path $evidence 'published'
New-Item -ItemType Directory -Path $artifacts | Out-Null
gh release view $tag --repo $ghRepo --json tagName,url,publishedAt,isDraft,isPrerelease,assets |
  Set-Content -LiteralPath (Join-Path $artifacts 'release.json') -Encoding utf8NoBOM
gh release download $tag --repo $ghRepo --dir $artifacts --pattern 'LectureAtlas-0.4.49-android.apk' --pattern 'LectureAtlas-0.4.49-windows-x64.zip' --pattern 'SHA256SUMS'
```

```powershell
# C-provenance
$expected = [ordered]@{
  'LectureAtlas-0.4.49-android.apk' = '835ce808b502c5c85cbc940faa30ed5ba267c81c3c006b6e7a4db4ea64ace91e'
  'LectureAtlas-0.4.49-windows-x64.zip' = '58d904a57b18e649b4f4d47b95ac3041a41aaf186fb6bae9616c73c0e696c955'
  'SHA256SUMS' = '9dd541ba6d52473266b065af922f152034d915a596116eefefc44908fbe7662a'
}
$release = Get-Content -LiteralPath (Join-Path $artifacts 'release.json') -Raw | ConvertFrom-Json
if ($release.tagName -cne $tag -or $release.isDraft -or $release.isPrerelease -or
    $release.url -cne "https://github.com/$ghRepo/releases/tag/$tag") { throw 'Release identity' }
$listed = @(Get-Content -LiteralPath (Join-Path $artifacts 'SHA256SUMS'))
if ($listed.Count -ne 2) { throw 'Unexpected checksum count' }
$records = foreach ($name in $expected.Keys) {
  $file = Get-Item -LiteralPath (Join-Path $artifacts $name)
  $digest = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  $remote = @($release.assets | Where-Object { $_.name -ceq $name })
  if ($remote.Count -ne 1 -or $digest -cne $expected[$name] -or
      $remote[0].digest -cne "sha256:$digest" -or $remote[0].size -ne $file.Length) { throw "Asset mismatch: $name" }
  if ($name -ne 'SHA256SUMS' -and "$digest  $name" -cnotin $listed) { throw "Unlisted: $name" }
  [ordered]@{ name=$name; bytes=$file.Length; sha256=$digest; url=$remote[0].url }
}
$provenance = [ordered]@{
  tag=$tag; commit=$peeled; release=$release.url; publishedUtc=$release.publishedAt
  verifiedUtc=[datetime]::UtcNow.ToString('o'); instrumentation='stock'
  git=(git --version); powershell=$PSVersionTable.PSVersion.ToString(); files=$records
}
$proof = Join-Path $evidence 'provenance.json'
if (Test-Path -LiteralPath $proof) { throw 'Evidence exists' }
$provenance | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $proof -Encoding utf8NoBOM
$apk = Join-Path $artifacts 'LectureAtlas-0.4.49-android.apk'
$zip = Join-Path $artifacts 'LectureAtlas-0.4.49-windows-x64.zip'
```

เก็บ release.json, SHA256SUMS, APK, ZIP และ provenance.json ไว้ด้วยกัน ใช้ digest ของไฟล์ที่ทดสอบลงใน telemetry ทุกครั้ง ตรวจ digest ซ้ำก่อนใช้ สำเนาที่เพิ่ม probe ต้องมี hash และ instrumentation ID แยก เอกสารนี้ยืนยัน tag, checksum และ certificate ที่สังเกตได้ ไม่ได้พิสูจน์ reproducible build ให้แนบ run ID, toolchain และ attestation ของ job ต้นทางถ้ามี ระบุ unknown หากหาไม่ได้

## D · ตรวจ identity แบบ offline โดยไม่เปิดโปรแกรม

### Android

ใช้ Build Tools 35.0.0 และ JDK 17 จาก SDK ของเครื่อง ตั้ง `ANDROID_HOME` และ `JAVA_HOME` ให้ตรงกับ toolchain ก่อนทำงาน หรือใช้ตำแหน่งสำรองข้างล่าง ตรวจทุก provider จาก merged manifest ของ APK รวมถึง startup ไม่ใช้ namespace Kotlin เป็นหลักฐาน ตรึง certificate ของ APK ที่ดาวน์โหลดรอบนี้ไว้เทียบสำเนา

```powershell
# D-android
$tools = Join-Path $env:LOCALAPPDATA 'LectureBoard/android-toolchain'
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $tools 'sdk' }
$jdk = if ($env:JAVA_HOME) { $env:JAVA_HOME } else { Join-Path $tools 'jdk-17.0.17+10' }
$bt = Join-Path $sdk 'build-tools/35.0.0'
$aapt = Join-Path $bt 'aapt.exe'
$oldJava = $env:JAVA_HOME
try {
  $env:JAVA_HOME = $jdk
  $signer = & (Join-Path $bt 'apksigner.bat') verify --print-certs $apk
  if ($LASTEXITCODE -ne 0) { throw 'Invalid APK signature' }
} finally { $env:JAVA_HOME = $oldJava }
$cert = 'd6f3a8646f6cb3ca4c485e08eb5bda8b28c52b92408f804d6a92a8c601623b8a'
if ("Signer #1 certificate SHA-256 digest: $cert" -notin $signer) { throw 'Signer drift' }
function Read-AtlasIdentity([string]$File) {
  $pkg = & $aapt dump badging $File
  $xml = & $aapt dump xmltree $File AndroidManifest.xml
  if ($pkg[0] -notmatch "^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'") { throw 'No package ID' }
  $id,$code,$version = $Matches[1],$Matches[2],$Matches[3]
  $providers = foreach ($line in $xml) {
    if ($line -match 'android:authorities') {
      if ($line -notmatch '="([^"]+)"') { throw 'Unresolved provider authority' }
      $Matches[1] -split ';'
    }
  }
  [ordered]@{id=$id; code=$code; version=$version; authorities=@($providers);
             archive=[bool]($xml -match 'ArchiveActivity') }
}
$old = Read-AtlasIdentity $apk
if ($old.id -cne 'com.lectureboard.workspace' -or $old.code -ne '55' -or
    $old.version -ne '0.4.49' -or "$($old.id).clipboard" -cnotin $old.authorities) { throw 'Legacy ID drift' }
$old | ConvertTo-Json | Set-Content (Join-Path $evidence 'android.json') -Encoding utf8NoBOM
$signer | Set-Content (Join-Path $evidence 'signer.txt') -Encoding utf8NoBOM
```

v1 เสนอจอง `com.lectureatlas.prometheus` และ `${applicationId}.clipboard` ใน manifest ของสายใหม่ ตรวจซ้ำกับ manifest กลางที่ M1 เมื่อมี APK จริง ใช้ certificate ที่อนุมัติของสาย v1 และไม่อาศัย Legacy key เพื่อแยกข้อมูล ใช้ตัวตรวจนี้กับ APK v1 ที่ตรวจ signature แล้วเท่านั้น

```powershell
# D-future-android · define only until a signed v1 artifact exists
function Test-AtlasCandidate([string]$File) {
  $v1 = Read-AtlasIdentity $File
  if ($v1.id -cne 'com.lectureatlas.prometheus' -or $v1.id -eq $old.id -or $v1.archive -or
      "$($v1.id).clipboard" -cnotin $v1.authorities) { throw 'Prometheus identity' }
  foreach ($a in $v1.authorities) {
    if ($a -in $old.authorities -or !$a.StartsWith($v1.id + '.')) { throw "Provider collision: $a" }
  }
  $v1
}
```

### Windows WebView2

ตรวจ `desktop/src/main/kotlin/com/lectureboard/workspace/DesktopMain.kt:26–35,80–92` และ `desktop/src/windows/WorkspaceWindow.cs:42–45,116–125` ตัว launcher อ่าน `LECTURE_BOARD_DATA_DIR` แล้วเติม `WebView` ให้ args[1] ของ host คีย์ของ named AutoReset `EventWaitHandle` ใช้พาธ profile เต็มที่แปลงเป็นตัวใหญ่ก่อน SHA-256 จึงต้องแยกทั้ง data root และ profile แม้ติดตั้งคนละโฟลเดอร์ ห้ามใช้ค่าเริ่มต้นของผู้ใช้ `%LOCALAPPDATA%\LectureBoard\Workspace`

```powershell
# D-windows
function Get-AtlasLegacyKey([string]$Profile) {
  $normalized = [IO.Path]::GetFullPath($Profile).ToUpperInvariant()
  $bytes = [Text.Encoding]::UTF8.GetBytes($normalized)
  'LectureBoard-' + [BitConverter]::ToString([Security.Cryptography.SHA256]::HashData($bytes))
}
$archive = [IO.Compression.ZipFile]::OpenRead($zip)
try {
  if (!$archive.GetEntry('LectureAtlas/LectureAtlas.exe')) { throw 'Launcher missing' }
} finally { $archive.Dispose() }
$winRoot = Join-Path $evidence 'windows'
$oldRoot = Join-Path $winRoot 'legacy/data'
$newRoot = Join-Path $winRoot 'prometheus/data'
$oldProfile = Join-Path $oldRoot 'WebView'
$newProfile = Join-Path $newRoot 'WebView'
foreach ($p in @($oldProfile,$newProfile)) {
  New-Item -ItemType Directory -Path $p | Out-Null
  for ($dir=Get-Item -LiteralPath $p; $null -ne $dir; $dir=$dir.Parent) {
    if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Profile alias: $dir" }
  }
}
$k0 = Get-AtlasLegacyKey $oldProfile
$k1 = Get-AtlasLegacyKey $newProfile
if ($k0 -eq $k1 -or $k0 -ne (Get-AtlasLegacyKey $oldProfile.ToLowerInvariant())) { throw 'Key isolation' }
[ordered]@{legacyData=$oldRoot; legacyProfile=$oldProfile; legacyEvent=$k0;
  reservedData=$newRoot; reservedProfile=$newProfile; sameAlgorithmProbe=$k1} |
  ConvertTo-Json | Set-Content (Join-Path $evidence 'windows.json') -Encoding utf8NoBOM
```

`sameAlgorithmProbe` ใช้จำลองการชนตามสูตร Legacy เท่านั้น ข้อเสนอ v1 ใช้ `LECTURE_ATLAS_PROMETHEUS_DATA_DIR`, prefix `LectureAtlas-Prometheus-` และ virtual host `prometheus.lecture.local` แยกจาก `lecture.local` ห้ามรับค่า override รุ่นเก่า ตรวจ final path และ volume/file identity ก่อนเปิดฐานหรือสร้าง WebView2 ปฏิเสธพาธเดียวกัน พาธซ้อน alias, junction และ symlink ที่ชี้ข้ามสาย แม้ชื่อ event ต่างกัน ห้ามให้ installer ใช้ install root หรือ uninstall target ร่วมกัน

## E · Checklist บนเครื่องทดสอบภายหลัง

ไม่รันใน dry run เครื่องทดสอบต้องใช้ profile สังเคราะห์ใหม่ต่อ cold run ตรวจว่าไม่มีตัวแปร WebView2 หรือ policy ของเครื่องบังคับ user data folder อื่น เปิดเฉพาะ Legacy ที่ตรวจ hash แล้วใน session โต้ตอบสำหรับผู้ทดสอบ

```powershell
# E-interactive · Windows M0 only
$install = Join-Path $winRoot 'legacy/install'
if (Test-Path -LiteralPath $install) { throw 'Install exists' }
if ((Get-FileHash -LiteralPath $zip).Hash -ne $expected[[IO.Path]::GetFileName($zip)]) { throw 'ZIP changed' }
Expand-Archive -LiteralPath $zip -DestinationPath $install
$exe = Join-Path $install 'LectureAtlas/LectureAtlas.exe'
$launch = [Diagnostics.ProcessStartInfo]::new($exe)
$launch.UseShellExecute = $false
$launch.WorkingDirectory = Split-Path -Parent $exe
$launch.Environment['LECTURE_BOARD_DATA_DIR'] = $oldRoot
$launch.Environment.Remove('WEBVIEW2_USER_DATA_FOLDER') | Out-Null
$launch.Environment.Remove('LECTURE_ATLAS_PROMETHEUS_DATA_DIR') | Out-Null
$child = [Diagnostics.Process]::Start($launch)
Get-CimInstance Win32_Process -Filter "Name='WorkspaceWindow.exe' OR Name='msedgewebview2.exe'" |
  Where-Object { $_.CommandLine -and $_.CommandLine.Contains($oldProfile) } |
  Select-Object ProcessId,ParentProcessId,Name
```

- [ ] หลัง host พร้อมตรวจ process arguments, โฟลเดอร์ที่เขียนจริง และ event ด้วย `[Threading.EventWaitHandle]::OpenExisting($k0).Dispose()` ใน session เดียวกัน การเปิด Legacy ซ้ำด้วย profile เดิมต้อง focus หน้าต่างเดิม ห้ามส่ง focus ข้ามรุ่น ต้องไม่พบการเขียนใน profile นอก sandbox
- [ ] Android ใช้เครื่องทดสอบว่าง เลือก serial ด้วย `adb devices -l` แล้วกำหนด `$serial = Read-Host 'Test device serial'` ตรวจ `adb -s $serial shell pm list packages com.lectureboard.workspace` ต้องว่าง ตรวจ hash ก่อนติดตั้งด้วย `adb -s $serial install $apk` โดยไม่ใช้ -r ยืนยัน `adb -s $serial shell dumpsys package com.lectureboard.workspace` ตรง D ตรวจ profile, backup/restore และ clipboard URI grants แยกตามสาย
- [ ] เมื่อมี v1 ตรวจทั้งสองฝั่งพร้อมกัน เปิดคนละ marker ทดสอบ override ชนต้องหยุดก่อนเปิดไฟล์ ตรวจ provider ของแต่ละ APK บนเครื่องเดียวกัน ทดสอบวงจร upgrade และถอน v1 ใน lab แยกที่มี snapshot สำรองพร้อมคืน ตรวจว่า Legacy ยังอ่าน marker เดิมได้ เก็บหลักฐานนี้ที่ milestone มี binary v1 จริง
- [ ] เก็บ baseline จาก stock binary + external driver ก่อน ใช้ probe แยกรอบเพื่อวัด overhead และเก็บ artifact/probe hashes ใหม่ หากไม่มี optical, hardware หรือ trace ที่ gate ต้องใช้ ให้ลง `incomplete` ห้ามใช้ synthetic แทน

## F · สัญญาการสร้าง fixtures และการเทียบผล

ใช้ [05 §1–4](05-benchmark-assets-and-migration-roadmap.md) เป็นนิยาม geometry, palette, camera, การจับเวลาและเกณฑ์เต็ม สร้าง manifest เดียวต่อ variant ก่อนเรียก adapter สองรุ่น กำหนด `fixtureVersion=1` และ `protocolVersion=1` หาก payload หรือวิธีวัดเปลี่ยนต้อง bump version ที่เกี่ยวข้องแล้วเก็บฐานใหม่

|ข้อมูลที่ต้องมี|กฎตรึงค่า|
|---|---|
|Identity|`id` T0–T6, `variant`, `variantIndex`, `fixtureVersion`, `protocolVersion`, `generatorCommit`, toolchain และ schema hash ตรึงตาราง variant ก่อนทำ A/B|
|RNG|`algorithm=xorshift32` สถานะ uint32 ห้าม seed ศูนย์ `seed=44901+เลข T+100×variantIndex` และ `eventSeed=seed+10000` ใช้ดัชนี 0–99 เท่านั้น แยกไฟล์กับลำดับสุ่ม ไม่แบ่งกับ UI ห้ามอ่านเวลาปัจจุบัน|
|รูปแบบ|`logicalSize=[1920,1080]`, `sampleHz`, `activeUs`, จำนวน page/stroke/point/media/reference ที่คาด, tool order, variant placement, entry hashes ของ font/image/PDF, generator/encoder versions, fault schedule, camera และลำดับเหตุการณ์|
|Manifest การส่งมอบ|`assetSha256` ของ canonical content และรายการทรัพยากร, `eventsSha256` ของ event stream, `semanticSha256` หลังผ่าน adapter, `equivalenceMapSha256` และ SHA-256 ของ manifest แยกไฟล์ ไม่มี self-hash ตรวจทั้งต้นทางและปลายทาง|
|Serialization|UTF-8 ไม่มี BOM, object keys เรียงตาม Unicode code point, ไม่มี whitespace ส่วนเกินหรือ newline สุดท้าย, strings NFC, arrays คงลำดับเดิม, ตัวเลข fixed-point เป็น integer ก่อน encode พิกัด ×1024, pressure ×65535, tilt ×1000 ปัดใกล้สุด ครึ่งปัดออกจากศูนย์ เก็บ bytes เดียวกันข้ามเครื่อง|
|นาฬิกา|`scheduledUs=round(i×1000000/sampleHz)` จากดัชนีในช่วงบวกเวลาเริ่มช่วง เก็บ arrival แยก ไม่บวก dt ที่ปัดแล้วซ้ำ เรียงเหตุการณ์เวลาเดียวกันด้วย ordinal ในไฟล์ จุดเดี่ยวใช้ s=0 และ up ที่ตำแหน่งเดิมโดยไม่เพิ่ม sample ซ้ำ|

|id และ seed ของ variant 0|metadata และ oracle ขั้นต่ำ|
|---|---|
|T0 · 44901|กระดาษว่าง 60 s duty 0.8/0.2 s สองอัตรา 120/240 samples/s แยกด้วย sampleHz, 60 เส้น 5,760/11,520 จุด index 1 = `ink-gate` 60 s ที่ 240 samples/s, 300 เส้น × 48 จุด = 14,400 จุดต่อเนื่อง, 120 Hz จริง, balanced performance + ink-first + incremental-journal + completed-only, warm 5 รอบ index 2 = dot, 3 = long stroke 30 s|
|T1 · 44902|ต้นทาง 10,000 เส้น × 50 จุด ตรวจ hash ก่อน/หลัง undo ครบสิบครั้ง อัตราเขียนมาตรฐาน 240 samples/s|
|T2 · 44903|T1 + 4 ภาพ 4096×3072 + 6 GIF 320×240 × 60 เฟรม delay 40 ms + 32 equations + 48 text ล็อก index 0/1/2/3 ให้ GIF แรกอยู่หลัง 0/31/32/5000 เส้นตามลำดับ เก็บ allocation ledger และ lease trace|
|T3 · 44904|PDF 320 หน้า 612×792 pt ภาพหน้าเลขคู่ 160 รูป annotation 64×50 จุดต่อหน้า รวม 1,024,000 จุด ตรวจ page identity และช่วง jump|
|T4 · 44905|Board 16×10 มี 160 บัตร 320 directed links ในกริด แยก nested routes สองชั้นและ back link ตรวจ GIF ตรงกับ poster ใน ref และ active editor|
|T5 · 44906|T1 + 240 samples/s × 60 s เส้นละ 48 จุด 300 commits ในชุดปกติ peer 150 ms ส่งซ้ำทุกสิบ op, 50 thumbnails ต่อ 5 s index 1 = hidden ที่ 30 s เก็บ ACK, dirty age, recovery และ fault schedule|
|T6 · 44907|60 รอบ T0–T5 วนสิบครั้ง ระบุ hash ย่อยต่อรอบ index 0 = fault มี offline/quota/kill ตาม 05, 1 = continuous 3,600 s ไม่ restart แยก recovery time จาก active time|

สร้างซ้ำสองครั้งใน process ใหม่ เทียบ hash ทั้งคู่และจำนวน item จริง ใช้ PRNG แบบ unsigned ตามตัวอย่างด้านล่าง เก็บ trig/encoder ที่สร้างเสร็จเป็นไฟล์กลางก่อนนำไป replay ผล synthetic กับ hardware ต้องแยกกัน

### Unit tests สำหรับ comparator

คัดลอกบล็อก Python ต่อไปนี้เป็น `$evidence/oracle.py` หรือใช้คำสั่งหลังบล็อก ตัวอย่างใช้ Python 3 standard library ตรวจสัญญาของส่วนคำนวณแบบย่อ ไม่ใช่ CLI ที่รับผลจริงทั้ง directory ตัวตรวจจริงต้องผ่าน schema, manifest, evidence, segment, sample counts และ join ทุกมิติใน 05 ก่อนคำนวณ threshold เลข 2 มีลำดับก่อน 1 เสมอเมื่อมีข้อมูลบังคับที่เทียบไม่ได้

```python
# F-oracle
from itertools import accumulate
from math import ceil, isfinite
import sys

def stream(x):
    assert 0 < x <= 0xffffffff
    for _ in range(5):
        x ^= (x << 13) & 0xffffffff
        x ^= x >> 17
        x ^= (x << 5) & 0xffffffff
        yield x

def rank(values, p):
    return sorted(values)[ceil(len(values) * p / 100) - 1]

def finite(x):
    return type(x) in (int, float) and isfinite(x)

def metrics(t):
    if not isinstance(t, list) or len(t) < 3 or not all(map(finite, t)):
        raise ValueError("timestamps")
    dt = [b-a for a, b in zip(t, t[1:])]
    if min(dt) <= 0:
        raise ValueError("clock")
    jitter = [abs(b-a) for a, b in zip(dt, dt[1:])]
    return rank(dt, 95)-rank(dt, 50), jitter

def compare(a, b):
    # Reduced fixture after envelope validation. Here only p95/p99 deltas are gated.
    keys = ("modeHz", "frameSource", "protocol", "asset", "events", "instrumentation")
    try:
        for r in (a, b):
            if any(r[k] in ("", None) for k in keys):
                return 2
            if r["protocol"] != 1 or r["frameSource"] != "present":
                return 2
            if r["modeHz"] not in (60, 120, 144, 165, 240) or not finite(r["observedHz"]):
                return 2
            if abs(r["observedHz"] - r["modeHz"]) > 1:
                return 2
            if not finite(r["pauseMs"]) or r["pauseMs"] < 0:
                return 2
        if any(a[k] != b[k] for k in keys):
            return 2
        x, y = [metrics(r["timestamps"])[1] for r in (a, b)]
    except (KeyError, ValueError, TypeError, OverflowError):
        return 2
    for p in (95, 99):
        base = rank(x, p)
        if rank(y, p) - base > max(0.25, base * 0.05):
            return 1
    return 0

def times(dt):
    return [0, *accumulate(dt)]

assert list(stream(44901)) == [2825697267,3972784122,1907251296,4007830289,3936031857]
assert list(stream(54901)) == [1124145490,1699103143,53220574,3074757797,2951116781]
assert metrics(times([8,16,8,16])) == (8, [8,8,8])
assert metrics(times([8,8,16,16])) == (8, [0,8,0])
blocked = times([8]*20 + [16]*20)
alternating = times([8,16]*20)
assert metrics(blocked)[0] == metrics(alternating)[0] == 8
assert [rank(metrics(t)[1], 95) for t in (blocked, alternating)] == [0,8]
assert max(metrics(times([8]*100 + [100,8]))[1]) == 92
r = dict(modeHz=120, observedHz=119.9, protocol=1, frameSource="present",
         asset="a"*64, events="e"*64, instrumentation="stock", pauseMs=0,
         timestamps=times([8]*40))
fail = dict(r, timestamps=alternating)
bad = dict(fail, modeHz=60, observedHz=60)
assert compare(r, r) == 0 and compare(r, fail) == 1 and compare(r, bad) == 2
assert compare(r, dict(r, timestamps=times([8,8.25]*20))) == 0
for k in r:
    assert compare(r, {i:v for i,v in r.items() if i != k}) == 2
    assert compare(dict(r, **{k:None}), r) == 2
for patch in (dict(frameSource="callbackProxy"), dict(protocol=2), dict(asset="b"*64),
              dict(events="b"*64), dict(instrumentation="probe"), dict(observedHz=60),
              dict(pauseMs=float("nan")), dict(timestamps=[0,8,None]),
              dict(timestamps=[0,8]), dict(timestamps=[0,8,8])):
    assert compare(r, dict(fail, **patch)) == 2
if len(sys.argv) > 1:
    sys.exit(compare(r, {"pass":r, "fail":fail, "incomplete":bad}[sys.argv[1]]))
print("RNG and comparator contract passed")
```

```powershell
# F-test
$source = Get-Content -Raw -LiteralPath (Join-Path $design 'M0-runbook.md')
$match = [regex]::Match($source, '(?s)```python\r?\n# F-oracle\r?\n(.*?)\r?\n```')
if (!$match.Success) { throw 'Missing oracle' }
$oracle = Join-Path $evidence 'oracle.py'
$match.Groups[1].Value | Set-Content -LiteralPath $oracle -Encoding utf8NoBOM
python -I $oracle
if ($LASTEXITCODE -ne 0) { throw 'Oracle assertions failed' }
$expectedCodes = @{pass=0; fail=1; incomplete=2}
$nativeBefore = $PSNativeCommandUseErrorActionPreference
try {
  $PSNativeCommandUseErrorActionPreference = $false
  foreach ($case in $expectedCodes.Keys) {
    python -I $oracle $case
    $code = $LASTEXITCODE
    if ($code -ne $expectedCodes[$case]) { throw "Comparator $case returned $code" }
    "$case = $code"
  }
} finally { $PSNativeCommandUseErrorActionPreference = $nativeBefore }
```

### Fixtures เพิ่มเติมที่ต้องลงใน harness ก่อนปิด M0

- [ ] 120 Hz, callback 8.7 ms, main CPU 3 ms, ปากกาลงในงบ, GIF อยู่ใน viewport สี่ lease แบบ adaptive ไม่มี cooldown เดิม ตรวจ present ปกติ 8.333 ms ต้อง normal/none และ pause 0 เทียบกรณีที่ trace ยืนยันข้าม vsync หนึ่งครั้ง present 16.667 ms ต้อง hard/missed-present และพักตาม ink-first ส่วน callbackProxy ล้วนให้ present เป็น null พร้อมเหตุผลและคืน 2 สำหรับ gate ที่ต้องวัด present
- [ ] ตัดคู่คร่อม segment เมื่อ hidden หรือเปลี่ยน Hz ตรวจ `[0,8,16]` กับ `[500,508,516]` ให้ jitter สองค่าคือ 0,0 พร้อม excluded boundary อย่าลบ slow frame ที่อยู่ใน segment เดียวกัน ตรวจ baseline ศูนย์ให้ relativePct เป็น null และใช้ absolute delta
- [ ] ยืนยัน checksum, raw timestamps, n และ summary ทุกชุด สลับ method, source, rates, probe หรือให้หายหนึ่งรอบจากที่กำหนดต้องคืน 2 ทดสอบ metric ที่เป็นศูนย์จริงเทียบกับ null แบบมีเหตุผลเฉพาะ optional ต้องไม่สวม 0 ทดสอบ gate สองเฟรมด้วยค่า 3.999/4.000 กรณีแบ่งช่วง policy ภายในเฟรมเดิมนับหนึ่งครั้ง ใช้ epoch และ frameId แยกกรณีเริ่มนับใหม่ แยก diagnostic M0/CI ออกจาก blocking M2/M3/RC ตาม 05
- [ ] ตรวจ baseline และ candidate ที่ใช้ common map เดียวกันแต่ config schema ต่างกัน, rejected map, unsupported extension, failed integrity, fixture drift และ regression ที่มีหลักฐานไม่ครบ ตรวจทั้ง JSON และ Markdown diff โดย code 0 = ผ่าน, 1 = fail เมื่อเทียบได้, 2 = incomplete/incomparable ห้าม promote ที่ 1 หรือ 2

## สรุป dry run ที่ผู้ดำเนินการต้องลงหลักฐาน

- [ ] A ตรวจ peeled tag และ commit, source tree, inventory และ digest ของเอกสารครบ รวมไฟล์ untracked
- [ ] B ทดลองเฉพาะ clone ที่แยกออกมา ตรวจ branch/tag และ index ว่าง กู้ bundle ใน path ใหม่ด้วย `git clone --branch legacy/v0.4 $bundle (Join-Path $evidence 'restore')` แล้วตรวจ `git -C (Join-Path $evidence 'restore') rev-parse HEAD` ตรง pin ตรวจ repo ต้นทางไม่มี refs และ worktree เพิ่ม
- [ ] C–D เก็บไฟล์จริงพร้อม hash, certificate, package, authorities และ key ของ profile ที่จำลอง เก็บหลักฐานฉบับภายใน แทน path เครื่องด้วย alias ก่อนแบ่งปัน
- [ ] F เก็บ stdout และ exit codes ทดสอบนิยาม jitter แยกจากผล benchmark
- [ ] ระบุงานค้างแยกชัดเจน การสร้าง asset เต็ม T0–T6, harness/CI, การเปิดและวัดจริงใน E และ v1 candidate เป็นงาน milestone ภายหลัง การผ่าน dry run เอกสารไม่ยกสถานะ hardware เป็น Go

