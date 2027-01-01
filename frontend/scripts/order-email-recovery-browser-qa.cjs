// From backend in a clean isolated copy: node -r ts-node/register/transpile-only --test ../frontend/scripts/order-email-recovery-browser-qa.cjs
// Use a fresh socket-only PostgreSQL cluster as for test_mz202_raw_account_pg.cjs.
const { chromium } = require("playwright"), { spawn } = require("child_process"), net = require("net"), fs = require("fs"), assert = require("assert/strict");
async function port() {
  let s = net.createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  let p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
const { test } = require("node:test");
const path = require("node:path");
const web = path.resolve(__dirname, "..");
const backend = path.resolve(web, "../backend");
const fromBackend = require("node:module").createRequire(path.join(backend, "package.json"));
test("MZ-202: recover orders by mailbox and UID from the actual orders page", async () => {
  assert.equal(process.cwd(), backend);
  assert.ok(!process.env.DATABASE_URL && !process.env.PGSERVICE);
  for (const folder of [web, backend]) assert.ok(!fs.readdirSync(folder).some((name) => /^\.env(?:\.(?:local|development|test|production))*$/.test(name)));
  const dir = process.env.MZ202_PG_ROOT || "";
  assert.match(dir, /^\/(?:private\/)?tmp\/mz202-pg-[a-zA-Z0-9]+$/);
  assert.equal(fs.realpathSync(dir), dir);
  assert.equal(fs.statSync(dir).uid, process.getuid());
  assert.equal(fs.statSync(dir).mode & 0o077, 0);
  assert.ok(process.env.MZ202_RUN_ID);
  assert.equal(fs.readFileSync(dir + "/owner", "utf8").trim(), process.env.MZ202_RUN_ID);
  let p = await port(), base = "http://127.0.0.1:" + p, api = "http://127.0.0.1:" + await port(), browser;
  let db;
  let next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-H", "127.0.0.1", "-p", String(p)], { env: { PATH: "/usr/bin:/bin", HOME: process.env.HOME, WATCHPACK_POLLING: "2000", NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "development", NEXT_PUBLIC_API_BASE_URL: api, NEXT_PUBLIC_API_BASE_DEV: api }, cwd: web, detached: true, stdio: ["ignore", 2, 2] });
  console.log("port", p);
  try {
    for (let i = 0; i < 60; i++) {
      try {
        if ((await fetch(base + "/orders")).ok) break;
      } catch {
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    browser = await chromium.launch({ headless: true });
    let c = await browser.newContext({ viewport: { width: 1650, height: 980 } }), errors = [], sent = [], external = 0;
    let rows = ["TEST-A", "TEST-B", null].map((account, i) => ({ source: "imap", account, uid: i === 2 ? "9" : "7", message_id: i === 2 ? "TEST-mid" : null, subject: "TEST-row" + i }));
    let props = rows.map((_, i) => ({ id: "TEST-P" + i, code: "TEST-P" + i, archived: false }));
    db = new (fromBackend("pg")).Pool({ host: dir, port: 49202, connectionTimeoutMillis: 4e3, user: "mz202_test", database: "mz202_ephemeral", ssl: false, statement_timeout: 8e3 });
    assert.equal((await db.query("select 1 where current_database()='mz202_ephemeral' and current_user='mz202_test' and not exists (select from pg_class where relnamespace='public'::regnamespace) and current_setting('data_directory')=$1 and current_setting('listen_addresses')='' and inet_server_addr() is null", [dir + "/data"])).rowCount, 1);
    // Real routes and SQL, without downstream scheduling.
    const ad = fromBackend("./src/dbAdapter");
    ad.pgPool = db;
    ad.hasPg = true;
    ad.pgRunInTransaction = async () => {
    };
    const router = fromBackend("./src/modules/jobs").router;
    await db.query(`create table schema_migrations(version text primary key);
create table email_orders_raw(source text,uid bigint,account text,message_id text unique,subject text,header_date timestamptz,email_header_at timestamptz,sender text,guest_name text,listing_name text,checkin date,checkout date,price numeric,cleaning_fee numeric,status text,confirmation_code text,created_at timestamptz,extra jsonb,unique(source,uid));
create table properties(id text,type text);
create table orders(id text,source text,external_id text,property_id text,guest_name text, checkin date,checkout date,price numeric,cleaning_fee numeric,net_income numeric,avg_nightly_price numeric,nights int,currency text,status text,confirmation_code text unique,idempotency_key text,payment_currency text,payment_received boolean,email_header_at timestamptz,year_inferred boolean,raw_checkin_text text,raw_checkout_text text)`);
    for (let i = 0; i < 2; i++) await db.query(fs.readFileSync("scripts/migrations/20270101_mz202_raw_account_uid.sql", "utf8"));
    for (let i = 0; i < 3; i++) {
      await db.query("insert into properties values($1,'1B1B')", [props[i].id]);
      await db.query("insert into email_orders_raw values('imap',$1,$2,$3,$4,now(),now(),'TEST','TEST','TEST','2027-01-04','2027-01-07',900,90,'failed',$5,now()-$6*interval '1 minute','{}')", [rows[i].uid, rows[i].account, rows[i].message_id, rows[i].subject, "TEST20200" + i, i]);
    }
    async function handler(path2, body) {
      let status = 200;
      const h = router.stack.find((l) => l.route?.path === "/email-orders-raw/" + path2).route.stack.at(-1).handle;
      let json = await h({ body, query: {} }, { status(n) {
        status = n;
        return this;
      }, json: (j) => j });
      console.log(path2, status, json?.message || json?.length || json?.inserted, json?.detail || "", json?.results?.map((r) => [r.account, r.ok, r.error]));
      return { status, json };
    }
    // Synthetic admin session. Only raw-mail requests reach local handlers.
    await c.addCookies([{ name: "auth", value: "TEST-202", url: base }]);
    await c.route("**/*", async (r) => {
      let q = r.request(), u = new URL(q.url()), a = u.pathname.replace(/^\/api/, "");
      if (![base, api].includes(u.origin)) {
        external++;
        return r.abort();
      }
      if (u.origin === base && !u.pathname.startsWith("/api/") && q.method() === "GET") return r.continue();
      let json = [], status = 200;
      if (a === "/properties") json = props;
      else if (a === "/auth/me") json = { id: "TEST-user", role: "admin", name: "TEST-admin" };
      else if (/^\/jobs\/email-orders-raw\/(failures|resolve|resolve-bulk)$/.test(a)) {
        let body = q.method() === "POST" ? q.postDataJSON() : void 0;
        if (body) sent.push(body.items || body);
        ({ json, status } = await handler(a.split("/").pop(), body));
      } else if (q.method() !== "GET") errors.push(a);
      return r.fulfill({ status, json });
    });
    let page = await c.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem("token", "TEST-202");
      localStorage.setItem("role", "admin");
    });
    page.setDefaultTimeout(8e3);
    await page.goto(base + "/orders", { waitUntil: "domcontentloaded" });
    await page.getByText("失败订单邮件手动入库", { exact: true }).click();
    let tr = page.locator(".ant-modal tr.ant-table-row");
    await tr.nth(2).waitFor();
    let keys = await tr.evaluateAll((rs) => rs.map((r) => r.dataset.rowKey));
    async function chooseProperty(row, code) {
      await row.locator(".ant-select-selector").click();
      await row.locator("input").fill(code);
      await page.keyboard.press("Enter");
      await row.locator(".ant-select-selection-item").filter({ hasText: code }).waitFor();
      await page.locator(".ant-select-dropdown:visible").first().waitFor({ state: "hidden" });
    }
    for (const [i, property] of props.entries()) await chooseProperty(tr.nth(i), property.code);
    const expected = rows.map(({ subject, ...r }, i) => ({ ...r, property_id: props[i].id }));
    const reply = page.waitForResponse((r) => r.url().endsWith("/resolve"));
    await tr.first().getByText("手动插入").click();
    console.log("single", sent, keys);
    assert.equal((await reply).status(), 201);
    assert.deepEqual(keys, rows.map(r => JSON.stringify([r.source, r.account, r.uid, r.message_id])));
    await tr.nth(2).waitFor({ state: "detached" });
    assert.equal(await tr.locator(".ant-select-selection-item").count(), 0);
    for (const [i, property] of props.slice(1).entries()) await chooseProperty(tr.nth(i), property.code);
    const bulk = page.waitForResponse((r) => r.url().endsWith("/resolve-bulk"));
    await page.getByText("全部插入", { exact: true }).click();
    assert.equal((await bulk).status(), 200);
    await page.getByText("已插入 2，重复 0，失败 0").waitFor();
    let feedback = await page.locator(".ant-message").allTextContents();
    console.log(JSON.stringify({ keys, sent, errors, external, feedback }));
    assert.deepEqual(sent, [expected[0], expected.slice(1)]);
    assert.equal(external, 0);
    assert.deepEqual(errors, []);
    let proof = (await db.query("select account,property_id from email_orders_raw join orders on orders.id=email_orders_raw.extra->>'resolved_order_id' and orders.confirmation_code=email_orders_raw.confirmation_code where email_orders_raw.status='resolved' order by property_id")).rows;
    console.log(proof);
    assert.deepEqual(proof, rows.map((x, i) => ({ account: x.account, property_id: props[i].id })));
    let dup = await handler("resolve", expected[0]);
    assert.equal(dup.status, 409);
    assert.equal(dup.json.message, "duplicate");
    assert.equal((await db.query("select * from orders")).rowCount, 3);
  } finally {
    try {
      await browser?.close();
    } finally {
      try {
        if (next.pid && next.exitCode === null && next.signalCode === null) {
          const closed = new Promise((r) => next.once("close", r));
          process.kill(-next.pid, "SIGTERM");
          await closed;
        }
      } finally {
        await db?.end();
      }
    }
  }
});
