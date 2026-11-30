# Windows version of restore-db.sh (Assessment 14).
#   .\scripts\restore-db.ps1 -File .\backups\clientsphere-XXXX.dump            (verify only — safe)
#   .\scripts\restore-db.ps1 -File .\backups\clientsphere-XXXX.dump -ReplaceLive (disaster recovery)
param([Parameter(Mandatory = $true)][string]$File, [switch]$ReplaceLive)
$ErrorActionPreference = "Stop"
if (-not (Test-Path $File)) { throw "No such file: $File" }
if (Test-Path "$File.sha256") {
  $expected = (Get-Content "$File.sha256").Split(" ")[0]
  $actual = (Get-FileHash $File -Algorithm SHA256).Hash.ToLower()
  if ($expected -ne $actual) { throw "Checksum mismatch - backup is corrupted" }
  Write-Host "Checksum OK"
}
$cid = (docker compose ps -q postgres).Trim()
docker cp $File "${cid}:/tmp/cs_restore.dump"
$tables = "organizations","users","leads","contacts","companies","opportunities","activities","tasks","audit_logs"
function Count-Rows($db) {
  foreach ($t in $tables) { "$t=" + (docker compose exec -T postgres sh -c "psql -U `"`$POSTGRES_USER`" -d $db -tAc 'SELECT count(*) FROM $t'").Trim() }
}
$live = (docker compose exec -T postgres sh -c 'echo $POSTGRES_DB').Trim()
if (-not $ReplaceLive) {
  $scratch = "clientsphere_restore_check"
  docker compose exec -T postgres sh -c "psql -U `"`$POSTGRES_USER`" -d postgres -qc 'DROP DATABASE IF EXISTS $scratch' -c 'CREATE DATABASE $scratch'"
  docker compose exec -T postgres sh -c "pg_restore -U `"`$POSTGRES_USER`" -d $scratch --no-owner --exit-on-error /tmp/cs_restore.dump"
  if ($LASTEXITCODE -ne 0) { throw "Restore failed" }
  $restored = Count-Rows $scratch; $current = Count-Rows $live
  docker compose exec -T postgres sh -c "psql -U `"`$POSTGRES_USER`" -d postgres -qc 'DROP DATABASE $scratch'"
  for ($i = 0; $i -lt $tables.Count; $i++) { Write-Host ("{0,-28} live: {1}" -f $restored[$i], $current[$i]) }
  if (($restored -join ",") -eq ($current -join ",")) { Write-Host "RESTORE VERIFIED: backup restores cleanly and matches live row counts." -ForegroundColor Green }
  else { Write-Host "Restore works; counts differ from live (normal if data changed after the backup)." -ForegroundColor Yellow }
} else {
  $answer = Read-Host "This REPLACES database '$live'. Type its name to continue"
  if ($answer -ne $live) { Write-Host "Cancelled."; exit 1 }
  docker compose stop api worker
  docker compose exec -T postgres sh -c "pg_restore -U `"`$POSTGRES_USER`" -d `"`$POSTGRES_DB`" --clean --if-exists --no-owner --exit-on-error /tmp/cs_restore.dump"
  docker compose start api worker
  Write-Host "Live database restored. Now check http://localhost:3100"
}
docker compose exec -T postgres rm -f /tmp/cs_restore.dump
