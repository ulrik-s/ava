/**
 * `backup-pull.sh` (#1079, #1254) — hämtaren på byråns egen dator.
 *
 * Kör det riktiga skriptet med fejkade `sftp` (en lokal katalog är "servern")
 * och `age` (arkiven i testet är okrypterade tar-filer) på PATH, så att
 * logiken testas utan nät och nycklar:
 *   - nya exporter hämtas, verifieras och markeras,
 *   - en trasig checksumma larmar och den trasiga filen tas bort,
 *   - SIGPIPE (#1360): ett arkiv vars innehållslista är längre än en pipe-buffert
 *     ger inget falskt larm under `pipefail`,
 *   - ANDRA BACKUPMÅLET (#1254): verifierade exporter kopieras till
 *     `AVA_BACKUP_MIRROR` (annan disk/NAS/molnmapp), en gång, och kopian
 *     kontrolleras. En omonterad spegel larmar i stället för att tyst bli en
 *     lokal katalog. Utan andra plats larmar körningen (#1360), om den inte
 *     uttryckligen valts bort med `AVA_BACKUP_MIRROR=none`.
 *   - TIMEXPORTERNA (#1899, ADR 0039): hämtas och verifieras som fulla exporter,
 *     gallras per sort (72 h mot 90 dagar) lokalt och i spegeln, och har ett
 *     eget ålderslarm som väljs bort med `AVA_BACKUP_MAX_AGE_HOURLY_H=none`.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest-compat";

const SCRIPT = join(process.cwd(), "tooling/scripts/backup-pull.sh");

let root = "";
let remote = "";
let dest = "";
let bin = "";

/** En "export": en tar med SHA256SUMS i (som backup-export.sh gör), plus sin checksumma. */
function makeExport(name: string, dir: string = remote): void {
  const stage = join(root, `stage-${name}-${String(readdirSync(root).length)}`);
  mkdirSync(stage);
  writeFileSync(join(stage, "SHA256SUMS"), "x  ./ava.sql.gz\n");
  spawnSync("bash", ["-c", `tar -C "${stage}" -cf "${join(dir, name)}" . && cd "${dir}" && sha256sum "${name}" > "${name}.sha256"`]);
}

const HOUR_MS = 3_600_000;

/** Sätter mtime `hours` timmar bakåt på exporten och alla dess följefiler i `dir`. */
function ageExport(dir: string, name: string, hours: number): void {
  const t = new Date(Date.now() - hours * HOUR_MS);
  for (const f of readdirSync(dir).filter((x) => x.startsWith(name))) utimesSync(join(dir, f), t, t);
}

/** En export i `dir` som redan är hämtad och verifierad, `hours` timmar gammal. */
function makeLocalExport(dir: string, name: string, hours: number): void {
  makeExport(name, dir);
  writeFileSync(join(dir, `${name}.verified`), "");
  ageExport(dir, name, hours);
}

/**
 * En export vars innehållslista är längre än en pipe-buffert (64 KiB), med
 * SHA256SUMS FÖRST: `grep -q` hittar den och avslutar medan `tar` ännu skriver
 * — tar får SIGPIPE, och under `pipefail` såg det ut som ett trasigt arkiv.
 */
function makeLargeExport(name: string): void {
  const stage = join(root, `stage-${name}`);
  mkdirSync(join(stage, "content"), { recursive: true });
  writeFileSync(join(stage, "SHA256SUMS"), "x  ./ava.sql.gz\n");
  for (let i = 0; i < 2500; i++) writeFileSync(join(stage, "content", `dokument-${String(i).padStart(5, "0")}-med-ett-langt-filnamn.pdf`), "");
  spawnSync("bash", ["-c", `tar -C "${stage}" -cf "${join(remote, name)}" SHA256SUMS content && cd "${remote}" && sha256sum "${name}" > "${name}.sha256"`]);
}

function shim(name: string, body: string): void {
  const p = join(bin, name);
  writeFileSync(p, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(p, 0o755);
}

function run(env: Record<string, string> = {}): { status: number; out: string } {
  const r = spawnSync("bash", [SCRIPT, dest], {
    encoding: "utf8",
    env: {
      ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}`,
      AVA_BACKUP_HOST: "avabackup@test", AVA_BACKUP_KEY: join(root, "key"), FAKE_REMOTE: remote,
      AVA_BACKUP_MIRROR: "none", AVA_BACKUP_MAX_AGE_HOURLY_H: "none", ...env,
    },
  });
  return { status: r.status ?? -1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ava-pull-"));
  remote = join(root, "remote");
  dest = join(root, "dest");
  bin = join(root, "bin");
  for (const d of [remote, bin]) mkdirSync(d);
  writeFileSync(join(root, "key"), "AGE-SECRET-KEY-TEST");
  // sftp -b -: läs kommandona från stdin; "ls -1" listar, "get -p X" kopierar hit.
  shim("sftp", `while read -r cmd a b; do
  case "$cmd" in
    ls) ls -1 "$FAKE_REMOTE" ;;
    get) cp -p "$FAKE_REMOTE/$b" . ;;
  esac
done`);
  // age -d -i KEY FILE → arkiven är redan okrypterade.
  shim("age", `cat "\${@: -1}"`);
  shim("osascript", "true");
  makeExport("ava-2026-09-28-0300.tar.age");
});

afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe("backup-pull.sh — hämtning", () => {
  it("hämtar, verifierar och markerar nya exporter", () => {
    const { status, out } = run();
    expect(status, out).toBe(0);
    expect(out).toContain("✓ ava-2026-09-28-0300.tar.age");
    expect(existsSync(join(dest, "ava-2026-09-28-0300.tar.age.verified"))).toBe(true);
  });

  it("ett arkiv med lång innehållslista ger inget falskt larm (SIGPIPE under pipefail, #1360)", () => {
    makeLargeExport("ava-2026-09-29-0300.tar.age");
    // GNU tar (Linux) avslutas av SIGPIPE när läsaren slutat läsa; bsdtar
    // (macOS) sväljer det. Härma GNU-beteendet så testet gäller på båda.
    shim("tar", `/usr/bin/tar "$@" | cat`);
    const { status, out } = run();
    expect(status, out).toBe(0);
    expect(out).toContain("✓ ava-2026-09-29-0300.tar.age");
  });

  it("ett arkiv utan SHA256SUMS larmar fortfarande", () => {
    const stage = join(root, "stage-tom");
    mkdirSync(stage);
    writeFileSync(join(stage, "annat.txt"), "x");
    spawnSync("bash", ["-c", `tar -C "${stage}" -cf "${join(remote, "ava-2026-09-30-0300.tar.age")}" . && cd "${remote}" && sha256sum ava-2026-09-30-0300.tar.age > ava-2026-09-30-0300.tar.age.sha256`]);
    const { status, out } = run();
    expect(status).toBe(1);
    expect(out).toMatch(/ava-2026-09-30-0300\.tar\.age: går inte att dekryptera/);
  });

  it("trasig checksumma → larm, och den trasiga filen tas bort", () => {
    writeFileSync(join(remote, "ava-2026-09-28-0300.tar.age.sha256"), `${"0".repeat(64)}  ava-2026-09-28-0300.tar.age\n`);
    const { status, out } = run();
    expect(status).toBe(1);
    expect(out).toMatch(/checksumman stämmer inte/);
    expect(existsSync(join(dest, "ava-2026-09-28-0300.tar.age"))).toBe(false);
  });
});

describe("backup-pull.sh — andra backupmålet (AVA_BACKUP_MIRROR, #1254)", () => {
  it("verifierade exporter kopieras till spegeln, med checksumma", () => {
    const mirror = join(root, "nas");
    mkdirSync(mirror);
    const { status, out } = run({ AVA_BACKUP_MIRROR: mirror });
    expect(status, out).toBe(0);
    expect(readdirSync(mirror).sort()).toEqual(["ava-2026-09-28-0300.tar.age", "ava-2026-09-28-0300.tar.age.sha256"]);
    expect(out).toMatch(/spegel.*ava-2026-09-28-0300\.tar\.age/i);
  });

  it("en andra körning kopierar inget igen — bara nya exporter", () => {
    const mirror = join(root, "nas");
    mkdirSync(mirror);
    run({ AVA_BACKUP_MIRROR: mirror });
    makeExport("ava-2026-09-29-0300.tar.age");
    const { status } = run({ AVA_BACKUP_MIRROR: mirror });
    expect(status).toBe(0);
    expect(readdirSync(mirror).filter((f) => f.endsWith(".tar.age")).sort())
      .toEqual(["ava-2026-09-28-0300.tar.age", "ava-2026-09-29-0300.tar.age"]);
  });

  it("spegeln saknas (t.ex. omonterad NAS) → larm, och ingen lokal katalog skapas i dess ställe", () => {
    const mirror = join(root, "Volumes", "NAS");
    const { status, out } = run({ AVA_BACKUP_MIRROR: mirror });
    expect(status).toBe(1);
    expect(out).toMatch(/andra backupplatsen/i);
    expect(existsSync(mirror)).toBe(false);
  });

  it("en skadad kopia i spegeln upptäcks → larm", () => {
    const mirror = join(root, "nas");
    mkdirSync(mirror);
    run({ AVA_BACKUP_MIRROR: mirror });
    writeFileSync(join(mirror, "ava-2026-09-28-0300.tar.age"), "förstörd");
    const { status, out } = run({ AVA_BACKUP_MIRROR: mirror });
    expect(status).toBe(1);
    expect(out).toMatch(/spegel.*stämmer inte/i);
  });

  it("AVA_BACKUP_MIRROR=none → uttryckligen bortvald: ingen spegling, inget larm", () => {
    const { status, out } = run({ AVA_BACKUP_MIRROR: "none" });
    expect(status).toBe(0);
    expect(out).not.toMatch(/spegel/i);
  });

  it("utan AVA_BACKUP_MIRROR → larm om att bara en plats finns, men hämtningen är gjord (#1360)", () => {
    const { status, out } = run({ AVA_BACKUP_MIRROR: "" });
    expect(status).toBe(1);
    expect(out).toMatch(/ingen andra backupplats/i);
    expect(out).toContain("✓ ava-2026-09-28-0300.tar.age");
    expect(existsSync(join(dest, "ava-2026-09-28-0300.tar.age.verified"))).toBe(true);
  });
});

const FULL = "ava-2026-09-28-0300.tar.age";
const HOURLY = "ava-2026-09-28-1015-hourly.tar.age";

describe("backup-pull.sh — timexporter (ADR 0039, #1899)", () => {
  it("en timexport hämtas, checksumman kontrolleras och den provdekrypteras", () => {
    makeExport(HOURLY);
    const { status, out } = run({ AVA_BACKUP_MAX_AGE_HOURLY_H: "3" });
    expect(status, out).toBe(0);
    expect(out).toContain(`✓ ${HOURLY}`);
    expect(out).toContain(`✓ senaste timexport: ${HOURLY}`);
    expect(existsSync(join(dest, `${HOURLY}.verified`))).toBe(true);
  });

  it("en trasig timexport larmar som en full export", () => {
    makeExport(HOURLY);
    writeFileSync(join(remote, `${HOURLY}.sha256`), `${"0".repeat(64)}  ${HOURLY}\n`);
    const { status, out } = run({ AVA_BACKUP_MAX_AGE_HOURLY_H: "3" });
    expect(status).toBe(1);
    expect(out).toMatch(/hourly\.tar\.age: checksumman stämmer inte/);
  });
});

describe("backup-pull.sh — gallring per sort (ADR 0039, #1899)", () => {
  const old = (dir: string): void => {
    makeLocalExport(dir, "ava-2026-06-01-0300.tar.age", 24 * 91); // full, äldre än 90 dagar
    makeLocalExport(dir, "ava-2026-08-01-0300.tar.age", 24 * 10); // full, 10 dagar: kvar
    makeLocalExport(dir, "ava-2026-09-25-0915-hourly.tar.age", 73); // timexport, äldre än 72 h
    makeLocalExport(dir, "ava-2026-09-25-1415-hourly.tar.age", 71); // timexport, yngre: kvar
  };
  const kept = (dir: string): string[] => readdirSync(dir).filter((f) => f.endsWith(".tar.age")).sort();

  it("lokalt: timexporter efter 72 h, fulla efter 90 dagar — den ena sorten tar inte den andra", () => {
    mkdirSync(dest);
    old(dest);
    const { status, out } = run();
    expect(status, out).toBe(0);
    expect(kept(dest)).toEqual(["ava-2026-08-01-0300.tar.age", "ava-2026-09-25-1415-hourly.tar.age", FULL]);
    expect(readdirSync(dest).some((f) => f.startsWith("ava-2026-09-25-0915-hourly"))).toBe(false);
  });

  it("i spegeln: samma gallring per sort", () => {
    const mirror = join(root, "nas");
    mkdirSync(mirror);
    old(mirror);
    const { status, out } = run({ AVA_BACKUP_MIRROR: mirror });
    expect(status, out).toBe(0);
    expect(kept(mirror)).toEqual(["ava-2026-08-01-0300.tar.age", "ava-2026-09-25-1415-hourly.tar.age", FULL]);
    expect(readdirSync(mirror).some((f) => f.startsWith("ava-2026-06-01"))).toBe(false);
  });

  it("AVA_BACKUP_KEEP_HOURLY_H styr timexporternas tid", () => {
    mkdirSync(dest);
    makeLocalExport(dest, "ava-2026-09-27-1415-hourly.tar.age", 25);
    const { status, out } = run({ AVA_BACKUP_KEEP_HOURLY_H: "24" });
    expect(status, out).toBe(0);
    expect(kept(dest)).toEqual([FULL]);
  });

  it("en lokal timexport yngre än 72 h hämtas inte igen; en äldre gallras och servern listar den inte längre", () => {
    mkdirSync(dest);
    makeExport(HOURLY);
    makeLocalExport(dest, HOURLY, 2);
    writeFileSync(join(dest, HOURLY), "lokal kopia"); // hämtas den igen skrivs den över
    const gone = "ava-2026-09-25-0915-hourly.tar.age"; // servern har gallrat den efter 48 h
    makeLocalExport(dest, gone, 73);
    const { status, out } = run();
    expect(status, out).toBe(0);
    expect(readFileSync(join(dest, HOURLY), "utf8")).toBe("lokal kopia");
    expect(existsSync(join(dest, gone))).toBe(false);
    expect(existsSync(join(remote, gone))).toBe(false);
  });
});

describe("backup-pull.sh — två ålderslarm (ADR 0039, #1899)", () => {
  it("för gammal full export larmar fast timexporterna är färska", () => {
    ageExport(remote, FULL, 50);
    makeExport(HOURLY);
    const { status, out } = run({ AVA_BACKUP_MAX_AGE_HOURLY_H: "3" });
    expect(status).toBe(1);
    expect(out).toMatch(new RegExp(`senaste fulla backupen \\(${FULL.replaceAll(".", "\\.")}\\) är 50 h gammal`));
  });

  it("för gammal timexport larmar fast den fulla är färsk — efter hämtning och verifiering", () => {
    makeExport(HOURLY);
    ageExport(remote, HOURLY, 4);
    const { status, out } = run({ AVA_BACKUP_MAX_AGE_HOURLY_H: "3" });
    expect(status).toBe(1);
    expect(out).toContain(`✓ senaste: ${FULL}`);
    expect(out).toMatch(/senaste timexporten \(.*hourly\.tar\.age\) är 4 h gammal/);
    expect(existsSync(join(dest, `${HOURLY}.verified`))).toBe(true);
  });

  it("timlarmet är på som standard (3 h): inga timexporter alls larmar", () => {
    const { status, out } = run({ AVA_BACKUP_MAX_AGE_HOURLY_H: "" });
    expect(status).toBe(1);
    expect(out).toMatch(/inga timexporter lokalt/);
  });

  it("standardvärdet 3 h släpper igenom en timexport som är 2 h gammal", () => {
    makeExport(HOURLY);
    ageExport(remote, HOURLY, 2);
    const { status, out } = run({ AVA_BACKUP_MAX_AGE_HOURLY_H: "" });
    expect(status, out).toBe(0);
  });

  it("AVA_BACKUP_MAX_AGE_HOURLY_H=none stänger av timlarmet men inte det fulla", () => {
    makeExport(HOURLY);
    ageExport(remote, HOURLY, 10);
    expect(run({ AVA_BACKUP_MAX_AGE_HOURLY_H: "none" }).status).toBe(0);
    ageExport(remote, FULL, 50);
    rmSync(dest, { recursive: true, force: true });
    const { status, out } = run({ AVA_BACKUP_MAX_AGE_HOURLY_H: "none" });
    expect(status).toBe(1);
    expect(out).toMatch(/senaste fulla backupen/);
  });

  it("bara timexporter lokalt → larm om att fulla saknas", () => {
    rmSync(join(remote, FULL));
    rmSync(join(remote, `${FULL}.sha256`));
    makeExport(HOURLY);
    const { status, out } = run();
    expect(status).toBe(1);
    expect(out).toMatch(/inga fulla backuper lokalt/);
  });
});
