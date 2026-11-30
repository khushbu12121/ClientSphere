# Windows version of backup-db.sh (Assessment 14).   .\scripts\backup-db.ps1 [-Dir .\backups]
param([string]$Dir = ".\backups")
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$file = Join-Path $Dir "clientsphere-$stamp.dump"
Write-Host "Backing up to $file ..."
# Write the dump inside the container, then copy it out (PowerShell pipes would corrupt binary data).
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-privileges -f /tmp/cs_backup.dump'
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }
$cid = (docker compose ps -q postgres).Trim()
docker cp "${cid}:/tmp/cs_backup.dump" $file
docker compose exec -T postgres rm -f /tmp/cs_backup.dump
if ((Get-Item $file).Length -eq 0) { Remove-Item $file; throw "Backup is empty" }
$hash = (Get-FileHash $file -Algorithm SHA256).Hash.ToLower()
"$hash  $(Split-Path $file -Leaf)" | Set-Content "$file.sha256" -Encoding ascii
Write-Host ("OK: {0:N0} KB  checksum: $file.sha256" -f ((Get-Item $file).Length / 1KB))
Get-ChildItem $Dir -Filter "clientsphere-*.dump" | Sort-Object LastWriteTime -Descending | Select-Object -Skip 14 |
  ForEach-Object { Remove-Item $_.FullName, "$($_.FullName).sha256" -ErrorAction SilentlyContinue }
