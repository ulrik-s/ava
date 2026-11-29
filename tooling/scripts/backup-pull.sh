#!/usr/bin/env bash
#
# Hämtar AVA:s krypterade backuper till byråns egen dator (pull).
#
# Motsvarigheten till backup-export.sh på servern. Körs av launchd/cron på en
# dator på kontoret (eller en NAS): hämtar nya exporter över read-only SFTP,
# verifierar checksumman, provdekrypterar, och gallrar gamla.
#
#   AVA_BACKUP_HOST=avabackup@ava-crm.io \
#   AVA_BACKUP_KEY=~/.config/ava-backup/age.key \
#     bash tooling/scripts/backup-pull.sh ~/AVA-backup
#
# Kräver: ssh/sftp, age, shasum eller sha256sum. Inget på servern ändras —
# kontot där är read-only och chrootat.
#
# Larmar (exit 1 + macOS-notis) om den senaste fulla exporten är äldre än
# AVA_BACKUP_MAX_AGE_H timmar (48): en backup som tyst slutat komma är den
# farliga. Timexporterna (`ava-<stämpel>-hourly.tar.age`, ADR 0039) har ett eget
# larm, AVA_BACKUP_MAX_AGE_HOURLY_H (3); `none` väljer bort det uttryckligen.
#
# Gallring per sort: fulla exporter efter AVA_BACKUP_KEEP_DAYS dagar (90),
# timexporter efter AVA_BACKUP_KEEP_HOURLY_H timmar (72). Hämtarens tid ska vara
# längre än serverns (AVA_EXPORT_KEEP_HOURLY_H, 48): då finns en timexport som
# gallrats här inte längre på servern, och hämtas inte igen.
#
# AVA_BACKUP_MIRROR=<katalog>: kopiera också de verifierade exporterna dit —
# den andra backupplatsen (#1254). Se "Backup utanför servern" i
# docs/deploy-server-first.md. Den KRÄVS (#1360): utan den larmar körningen
# (efter att hämtningen gjorts), eftersom en enda dator är en enda plats.
# AVA_BACKUP_MIRROR=none väljer bort den uttryckligen — bara när en andra
# hämtare på en annan plats redan finns.
set -euo pipefail

DEST="${1:-}"
HOST="${AVA_BACKUP_HOST:?AVA_BACKUP_HOST krävs (t.ex. avabackup@ava-crm.io)}"
KEY="${AVA_BACKUP_KEY:?AVA_BACKUP_KEY krävs (age-identitetsfilen)}"
KEEP_DAYS="${AVA_BACKUP_KEEP_DAYS:-90}"
MAX_AGE_H="${AVA_BACKUP_MAX_AGE_H:-48}"
KEEP_HOURLY_H="${AVA_BACKUP_KEEP_HOURLY_H:-72}"
MAX_AGE_HOURLY_H="${AVA_BACKUP_MAX_AGE_HOURLY_H:-3}"
[ -n "$DEST" ] || { echo "Användning: $0 <lokal-katalog>" >&2; exit 2; }

fail() {
  echo "✗ $*" >&2
  command -v osascript >/dev/null && osascript -e "display notification \"$*\" with title \"AVA-backup misslyckades\"" || true
  exit 1
}

sha256() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }

# Gallring per sort i katalogen $1 (ADR 0039): den ena tar aldrig den andra
# sortens filer — samma regel som backup-export.sh på servern.
prune() {
  find "$1" -maxdepth 1 -name 'ava-*.tar.age*' ! -name 'ava-*-hourly.tar.age*' -mtime +"$KEEP_DAYS" -delete
  find "$1" -maxdepth 1 -name 'ava-*-hourly.tar.age*' -mmin +"$((KEEP_HOURLY_H * 60))" -delete
}

mkdir -p "$DEST"
cd "$DEST"

# Lista på servern, hämta det som saknas lokalt (filerna är oföränderliga).
remote=$(echo "ls -1" | sftp -q -b - "$HOST" | grep -E '^ava-.*\.tar\.age$' || true)
[ -n "$remote" ] || fail "inga exporter på $HOST"

batch=""
for f in $remote; do
  # -p: behåll serverns mtime → gallring och ålderslarm räknar från när
  # backupen TOGS, inte när den hämtades.
  [ -f "$f" ] || batch+="get -p $f.sha256"$'\n'"get -p $f"$'\n'
done
if [ -n "$batch" ]; then
  printf '%s' "$batch" | sftp -q -b - "$HOST" >/dev/null || fail "sftp-hämtning misslyckades"
fi

# Verifiera varje ny fil: transport (checksumma) + att den går att dekryptera
# och packa upp med NYCKELN VI HAR. Annars upptäcks en fel nyckel först vid
# återställningen.
for f in $remote; do
  [ -f "$f.verified" ] && continue
  sha256 -c "$f.sha256" >/dev/null 2>&1 || { rm -f "$f" "$f.sha256"; fail "$f: checksumman stämmer inte"; }
  # Hela listan läses in FÖRST (#1360): `| grep -q` slutar läsa vid första
  # träffen, tar får SIGPIPE och `pipefail` gav ett falskt larm om arkivet.
  listing=$(age -d -i "$KEY" "$f" | tar -tf -) || fail "$f: går inte att dekryptera/packa upp"
  grep -q 'SHA256SUMS' <<<"$listing" || fail "$f: går inte att dekryptera/packa upp (SHA256SUMS saknas)"
  touch "$f.verified"
  echo "✓ $f"
done

prune .

# Andra backupplatsen (#1254): kopiera de verifierade exporterna dit — en annan
# disk, en NAS eller en molnsynkad mapp, helst på en annan plats. Katalogen
# måste FINNAS: en omonterad volym får inte tyst bli en lokal katalog.
if [ -n "${AVA_BACKUP_MIRROR:-}" ] && [ "$AVA_BACKUP_MIRROR" != "none" ]; then
  MIRROR="$AVA_BACKUP_MIRROR"
  [ -d "$MIRROR" ] || fail "andra backupplatsen $MIRROR finns inte (omonterad?)"
  for f in ava-*.tar.age; do
    [ -f "$f.verified" ] || continue
    [ -f "$MIRROR/$f" ] && continue
    cp -p "$f.sha256" "$MIRROR/" && cp -p "$f" "$MIRROR/" || fail "kunde inte kopiera $f till $MIRROR"
    echo "✓ spegel: $f → $MIRROR"
  done
  # Kopiorna kontrolleras, inte bara skrivs: en sönderskriven spegel upptäcks här.
  for f in "$MIRROR"/ava-*.tar.age; do
    [ -f "$f" ] || continue
    (cd "$MIRROR" && sha256 -c "$(basename "$f").sha256" >/dev/null 2>&1) || fail "spegelkopian $(basename "$f") stämmer inte"
  done
  prune "$MIRROR"
fi

# GNU stat först: på Linux betyder `stat -f` "filsystem" och LYCKAS med annan
# utdata, så BSD-varianten (macOS) får vara reserven.
mtime() { stat -c %Y "$1" 2>/dev/null || stat -f %m "$1"; }
age_hours() { echo $(( ( $(date +%s) - $(mtime "$1") ) / 3600 )); }

# Larmen per sort (ADR 0039): den nyaste av ALLA filer är oftast en timexport,
# så en nattexport som slutat komma syntes inte.
newest_full=$(ls -1t ava-*.tar.age 2>/dev/null | grep -v -- '-hourly\.tar\.age$' | head -1 || true)
[ -n "$newest_full" ] || fail "inga fulla backuper lokalt"
age_h=$(age_hours "$newest_full")
[ "$age_h" -le "$MAX_AGE_H" ] || fail "senaste fulla backupen ($newest_full) är ${age_h} h gammal"
echo "✓ senaste: $newest_full (${age_h} h)"

# Utan andra plats larmar körningen (#1360) — sist, så att hämtningen,
# verifieringen och ålderskontrollen ändå är gjorda.
[ -n "${AVA_BACKUP_MIRROR:-}" ] || fail "ingen andra backupplats: sätt AVA_BACKUP_MIRROR (annan disk/NAS/molnmapp), eller AVA_BACKUP_MIRROR=none om en andra hämtare finns på en annan plats"

# Timlarmet (ADR 0039) — sist, som spegellarmet, så att hämtningen,
# verifieringen och övriga kontroller ändå är gjorda. `none` väljer bort det.
[ "$MAX_AGE_HOURLY_H" != "none" ] || exit 0
newest_hourly=$(ls -1t ava-*-hourly.tar.age 2>/dev/null | head -1 || true)
[ -n "$newest_hourly" ] || fail "inga timexporter lokalt: kör timjobbet på servern, eller AVA_BACKUP_MAX_AGE_HOURLY_H=none"
hourly_h=$(age_hours "$newest_hourly")
[ "$hourly_h" -le "$MAX_AGE_HOURLY_H" ] || fail "senaste timexporten ($newest_hourly) är ${hourly_h} h gammal"
echo "✓ senaste timexport: $newest_hourly (${hourly_h} h)"
