// Real mouse-and-keyboard test of the desktop Cloud backup sheet (spec: simkosi-ops/build-final-2026-11-27/FINAL-SPEC.md section 3).
// Runs the real sidecar from source against a local fake Supabase (tests/fake-supabase). No Grok/Granite in the path.
// Usage: node tests/backup-ui.mjs [outDir]
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
let chromium;
try { ({ chromium } = await import("playwright")); } catch (e) { ({ chromium } = await import(process.env.PLAYWRIGHT_MODULE || "/workspace/flagship/node_modules/playwright/index.mjs")); }
const HERE = new URL(".", import.meta.url).pathname;
const BACKEND = join(HERE, "..", "backend");
const PY = process.env.SIMKO_PY || "/workspace/simko-si-linux-022/.venv312/bin/python";
const OUT = process.argv[2] || "/workspace/simkosi-ops/build-final-2026-11-27/backup/dev";
const tmp = `/tmp/simko-backup-ui-${process.pid}`;
for (const d of [`${tmp}/xdg`, `${tmp}/xdg-off`, `${tmp}/store`, OUT]) mkdirSync(d, { recursive: true });
const FAKE = 18971, LOG = `${tmp}/fake.log`; writeFileSync(LOG, "");
const PASS = "coral-reef-passphrase-77";
const procs = [];
procs.push(spawn("python3", [join(HERE, "fake-supabase/server.py"), String(FAKE), LOG, `${tmp}/store`], { stdio: "ignore" }));
function sidecar(xdg, extra = {}) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, XDG_DATA_HOME: xdg, PYTHONPATH: join(HERE, "fake-supabase"), SIMKO_FAKE_SUPABASE: `http://127.0.0.1:${FAKE}`,
      // Safety net: any real https call (e.g. to the real Supabase) fails instead of sending mail.
      HTTPS_PROXY: "http://127.0.0.1:9", https_proxy: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost", ...extra };
    for (const k of ["XAI_API_KEY", "SUPABASE_ACCESS_TOKEN", "SUPABASE_REFRESH_TOKEN", "SIMKO_SYNC_LOCAL_USER"]) delete env[k];
    const c = spawn(PY, ["simko_backend.py"], { cwd: BACKEND, env, stdio: ["pipe", "pipe", "pipe"] });
    procs.push(c); let buf = "";
    const t = setTimeout(() => reject(new Error("sidecar not ready: " + buf.slice(-400))), 30000);
    const on = (d) => { buf += d; const m = /SIMKOSI_READY (\{.*\})/.exec(buf); if (m) { clearTimeout(t); const j = JSON.parse(m[1]); resolve(`http://127.0.0.1:${j.port}`); } };
    c.stdout.on("data", on); c.stderr.on("data", on);
  });
}
const results = [], errors = [];
let current = "";
function check(ok, label) { results.push((ok ? "PASS " : "FAIL ") + current + " " + label); if (!ok) throw new Error("FAIL " + current + " " + label); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fakeLog = () => readFileSync(LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
function walk(d) { let out = []; for (const n of readdirSync(d)) { const p = join(d, n); out = statSync(p).isDirectory() ? out.concat(walk(p)) : out.concat([p]); } return out; }
let browser, exitCode = 0;
try {
  { const end = Date.now() + 8000; let up = false; while (Date.now() < end && !up) { try { const r = await fetch(`http://127.0.0.1:${FAKE}/auth/v1/user`); up = r.status === 401; } catch (e) {} if (!up) await sleep(100); } check(up, "fake Supabase is ours and up"); }
  const SITE = await sidecar(`${tmp}/xdg`);
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: "America/New_York" });
  const page = await ctx.newPage(); page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  const L = (sel) => (typeof sel === "string" ? page.locator(sel).first() : sel);
  async function click(sel) { const loc = L(sel); await loc.waitFor({ state: "visible" }); await loc.scrollIntoViewIfNeeded(); const b = await loc.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 3 }); await page.mouse.down(); await page.mouse.up(); }
  async function typeInto(sel, t) { await click(sel); await page.keyboard.press("Control+A"); await page.keyboard.press("Delete"); await page.keyboard.type(t, { delay: 2 }); }
  const visible = (sel) => L(sel).isVisible();
  const text = async (sel) => ((await L(sel).textContent()) || "").trim();
  async function waitFor(fn, label, ms = 15000) { const end = Date.now() + ms; while (Date.now() < end) { try { if (await fn()) return true; } catch (e) {} await sleep(80); } check(false, "timed out: " + label); }
  const focused = () => page.evaluate(() => document.activeElement && document.activeElement.id);
  async function openTools() { if (!(await visible("#drawer"))) { await click("#toolsToggle"); await waitFor(() => visible("#drawer"), "drawer opens"); } }

  current = "B1";
  await page.goto(SITE + "/chat.html", { waitUntil: "domcontentloaded" }); await sleep(800);
  if (await visible("#turtleScreen")) { if (await visible("#turtlePeek")) await click("#turtlePeek"); else await click("#turtleEnter"); await sleep(400); }
  await openTools();
  check(!(await visible("#openBackup")), "Backup button hidden while signed out");
  const cfg = await (await fetch(SITE + "/api/platform/config")).json();
  check(cfg.flags && cfg.flags.cloud_backup === true, "cloud_backup flag on by default");
  current = "B2";
  const email = `bk-${Date.now()}@simkosi.test`;
  await typeInto("#authEmail", email); await typeInto("#authPassword", "reef-turtle-88");
  await click("#signUp");
  await waitFor(async () => (await text("#authWho")) === email, "signed in locally");
  await openTools();
  await waitFor(() => visible("#openBackup"), "Backup button shows when signed in");
  check((await page.getAttribute("#openBackup", "aria-expanded")) === "false", "aria-expanded false");
  await click("#openBackup");
  await waitFor(() => visible("#backup-sheet"), "sheet opens");
  check((await page.getAttribute("#openBackup", "aria-expanded")) === "true", "aria-expanded true");
  await waitFor(async () => /Cloud backup is on/.test(await text("#backupStatus")), "status: on");
  check(/Not signed in to cloud/.test(await text("#backupStatus")), "status: not signed in to cloud");
  check((await page.inputValue("#backupEmail")) === email, "cloud email prefilled with local email");
  check(await visible("#backupSendCode") && !(await visible("#backupCodeRow")) && !(await visible("#backupCloudOut")), "only Email me a code shown");
  await waitFor(async () => /No backups yet/.test(await text("#backupList")), "empty list");
  for (const id of ["#backupSendCode", "#backupNow", "#backupRefresh", "#backupClose", "#backupPass", "#backupEmail"]) { const b = await L(id).boundingBox(); check(b.height >= 43.5, id + " ≥44px tall"); }
  await page.screenshot({ path: `${OUT}/b2-sheet.png` });

  current = "B3";
  await typeInto("#backupPass", "short");
  await click("#backupNow");
  await waitFor(async () => /at least 12 characters/.test(await text("#backupMsg")), "short passphrase refused");
  check((await focused()) === "backupPass", "focus back on passphrase");
  await typeInto("#backupPass", PASS);
  await page.keyboard.press("Enter");
  await waitFor(async () => /Backed up on this computer/.test(await text("#backupMsg")), "offline backup queued: " + (await text("#backupMsg")));
  await waitFor(async () => /1 backup is waiting to upload \(sign in to cloud\)/.test(await text("#backupStatus")), "status shows 1 waiting");
  check(/On this computer, waiting to upload/.test(await text("#backupList")), "list row: waiting");
  check(fakeLog().filter((c) => c.p === "upload").length === 0, "nothing uploaded while signed out");

  current = "B4";
  await typeInto("#backupEmail", "not-an-email");
  await click("#backupSendCode");
  await waitFor(async () => /valid email/.test(await text("#backupMsg")), "bad email refused");
  await typeInto("#backupEmail", email);
  await click("#backupSendCode");
  await waitFor(() => visible("#backupCodeRow"), "code row shows");
  check((await focused()) === "backupCode", "focus on code box");
  check(/^Sent to .*paste it below \(do not open it\)/.test(await text("#backupMsg")), "link-sent message says paste, do not open");
  const otp = fakeLog().filter((c) => c.p === "/auth/v1/otp");
  check(otp.length === 1 && otp[0].email === email && otp[0].apikey.startsWith("sb_publishable_"), "one OTP request with the public key");
  await page.keyboard.type("999999"); await page.keyboard.press("Enter");
  await waitFor(async () => /did not work/.test(await text("#backupMsg")), "wrong code refused");
  check((await page.inputValue("#backupCode")) === "", "code box cleared after a try");
  await typeInto("#backupCode", "https://evil.example.com/auth/v1/verify?token=" + "ab12".repeat(14) + "&type=signup"); await click("#backupVerify");
  await waitFor(async () => /Paste the link from the email/.test(await text("#backupMsg")), "link from another host refused");
  await typeInto("#backupCode", "https://wxvjajecvklfjxppawdx.supabase.co/auth/v1/verify?token=" + "ab12".repeat(14) + "&type=signup&redirect_to=http://localhost:3000"); await click("#backupVerify");
  await waitFor(async () => /Signed in to cloud/.test(await text("#backupMsg")) && (await visible("#backupCloudOut")), "signed in to cloud");
  check(/Signed in to cloud as /.test(await text("#backupCloudWho")), "who line");
  check(!(await visible("#backupCloudIn")), "sign-in row hidden");
  await waitFor(async () => /In the cloud/.test(await text("#backupList")), "queued backup uploaded after sign-in");
  check(!/waiting to upload/.test(await text("#backupStatus")), "queue empty");
  const ups = fakeLog().filter((c) => c.p === "upload");
  check(ups.length >= 2 && ups[ups.length - 1].name.endsWith("/manifest.json"), "chunks then manifest last");
  const files = walk(`${tmp}/store`);
  check(files.every((f) => !readFileSync(f).includes(Buffer.from(PASS))), "passphrase never in the cloud");
  check(files.filter((f) => f.endsWith(".json") === false).every((f) => !readFileSync(f).includes(Buffer.from(email))), "chunks are ciphertext (no email in them)");
  check(walk(`${tmp}/xdg`).every((f) => !readFileSync(f).includes(Buffer.from(PASS))), "passphrase never on disk");

  current = "B5";
  check((await page.inputValue("#backupPass")) === PASS, "passphrase kept while sheet open");
  await click("#backupNow");
  await waitFor(async () => /Backed up and uploaded/.test(await text("#backupMsg")), "online backup uploaded");
  await waitFor(async () => (await page.locator("#backupList .backupRestore").count()) === 2, "two backups listed");
  await click("#backupRefresh");
  await waitFor(async () => /List updated/.test(await text("#backupMsg")), "refresh");
  check((await page.locator("#backupList .backupRestore").count()) === 2, "still two after refresh");

  current = "B6";
  await click(page.locator("#backupList .backupRestore").nth(1));
  await waitFor(() => visible("#backupRestoreBox"), "restore box");
  check((await focused()) === "backupRestoreOk", "focus on the confirm box");
  check(await page.locator("#backupRestoreGo").isDisabled(), "Restore disabled until ticked");
  await page.keyboard.press("Space");
  check(!(await page.locator("#backupRestoreGo").isDisabled()), "Space ticks; Restore enabled");
  await click("#backupRestoreCancel");
  await waitFor(async () => !(await visible("#backupRestoreBox")) && /cancelled/.test(await text("#backupMsg")), "cancel");
  await click(page.locator("#backupList .backupRestore").nth(1));
  await click("#backupRestoreOk");
  await typeInto("#backupPass", "wrong-passphrase-123");
  await click("#backupRestoreGo");
  await waitFor(async () => /Wrong passphrase|Nothing on this computer was touched/.test(await text("#backupMsg")), "wrong passphrase refused: " + (await text("#backupMsg")));
  check(await visible("#backupRestoreBox"), "box stays open after a failed restore");
  await typeInto("#backupPass", PASS);
  await click("#backupRestoreGo");
  await waitFor(async () => /^Restored\./.test(await text("#backupMsg")), "restored: " + (await text("#backupMsg")));
  check(!(await visible("#backupRestoreBox")), "box closes after restore");
  await page.screenshot({ path: `${OUT}/b6-restored.png` });

  current = "B7";
  await click("#backupSignOut");
  await waitFor(async () => /Signed out of cloud/.test(await text("#backupMsg")) && (await visible("#backupCloudIn")), "signed out of cloud");
  check(/Not signed in to cloud/.test(await text("#backupStatus")), "status not signed in");
  await click("#backupSendCode"); await waitFor(() => visible("#backupCodeRow"), "code row again");
  await page.keyboard.type("123456"); await page.keyboard.press("Enter");
  await waitFor(async () => /Signed in to cloud/.test(await text("#backupMsg")), "6-digit code also signs in");
  check(fakeLog().filter((c) => c.p === "/auth/v1/verify" && c.ok && c.type === "email").length === 1, "code path used type=email");
  await click("#backupSignOut");
  await waitFor(async () => /Signed out of cloud/.test(await text("#backupMsg")), "signed out again");
  await click("#backupPass"); await page.keyboard.press("Escape");
  await waitFor(async () => !(await visible("#backup-sheet")), "Escape closes the sheet");
  check((await focused()) === "openBackup", "focus back on Backup button");
  check((await page.getAttribute("#openBackup", "aria-expanded")) === "false", "aria-expanded false after close");
  await click("#openBackup"); await waitFor(() => visible("#backup-sheet"), "reopen");
  check((await page.inputValue("#backupPass")) === "", "passphrase cleared on close");
  await click("#backupClose"); await waitFor(async () => !(await visible("#backup-sheet")), "Close button closes");
  await click("#signOut");
  await waitFor(async () => !(await visible("#openBackup")), "Backup button hidden after local sign-out");

  current = "B8";
  const OFF = await sidecar(`${tmp}/xdg-off`, { SIMKO_CLOUD_BACKUP: "0" });
  const cfgOff = await (await fetch(OFF + "/api/platform/config")).json();
  check(cfgOff.flags.cloud_backup === false, "flag off when SIMKO_CLOUD_BACKUP=0");
  const r = await fetch(OFF + "/api/platform/backup/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  check(r.status === 403, "backup API refused with the flag off (" + r.status + ")");
  current = "errors";
  check(errors.length === 0, "no page errors: " + errors.join(" | "));
} catch (e) { exitCode = 1; results.push("ERROR " + e.message); }
finally { if (browser) await browser.close(); for (const p of procs) { try { p.kill(); } catch (e) {} } }
for (const r of results) console.log(r);
const pass = results.filter((r) => r.startsWith("PASS")).length, fail = results.length - pass;
console.log(`backup-ui: ${pass} passed, ${fail} failed`);
process.exit(exitCode || (fail ? 1 : 0));
