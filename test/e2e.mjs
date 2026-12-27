/**
 * End-to-end Playwright browser tests for dsh-plugin-busy-workspace.
 *
 * Mounts the real `lib/client.js` bundle inside a Chromium page via a faithful
 * `window.__ModuleLoader__` + `MutationObserver` + `localStorage` + `fetch`
 * mock Host, then drives full real-DOM state transitions, overflows, folder
 * collapses, page reloads, nested workspaces, settings toggles, and themes.
 *
 * Run with `node test/e2e.mjs`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");
const clientCode = readFileSync(join(repo, "lib", "client.js"), "utf8");

const PW_CANDIDATES = [
  process.env.PLAYWRIGHT_MODULE,
  "playwright",
  "playwright-core",
].filter(Boolean);

let chromium = null;
const tried = [];
for (const candidate of PW_CANDIDATES) {
  try {
    ({ chromium } = await import(candidate));
    break;
  } catch (error) {
    tried.push(`${candidate}: ${error.message.split("\n")[0]}`);
  }
}
if (chromium === null) {
  throw new Error(`Playwright not found:\n  ${tried.join("\n  ")}`);
}

const LAUNCH_CANDIDATES = [];
if (process.env.CHROME_PATH) LAUNCH_CANDIDATES.push({ headless: true, executablePath: process.env.CHROME_PATH });
LAUNCH_CANDIDATES.push({ headless: true });
LAUNCH_CANDIDATES.push({ headless: true, channel: "chrome" });

let currentSettings = {
  pinBusyWorkspaces: true,
  highlightRunningSessions: true,
  highlightBusyWorkspaceHeaders: true,
  notifyOnCompletion: true,
  intensity: 0.6,
  unreadHoldMinutes: 480,
  seenHoldMinutes: 15,
  staleRunMinutes: 360,
};

let pageFixtureHtml = "";

const SHELL_CSS = `
:root {
  --dsw-static-deepseek-450: #5686fe;
  --dsw-alias-state-warn-primary: #e08a1e;
  --dsw-alias-state-success-primary: #12b76a;
  --dsw-alias-state-error-primary: #d93f3f;
  --dsw-alias-label-primary: #1c1f23;
  --dsw-alias-label-tertiary: #8b9099;
  --dsw-alias-interactive-bg-hover: rgba(28,31,35,.06);
  --ds-ease-in-out: cubic-bezier(.4,0,.2,1);
}
* { box-sizing: border-box; }
body { margin: 0; font: 14px/1.5 system-ui, sans-serif; background: #fff; color: var(--dsw-alias-label-primary); }
.rail { width: 300px; padding: 10px 8px; }
._root_wrap { position: relative; display: block; }
.hIlkoa_projectRow, .hIlkoa_sessionRow {
  display: flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px; border-radius: 8px;
}
.hIlkoa_projectText { flex: 1; min-width: 0; display: flex; }
.hIlkoa_title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hIlkoa_time { flex: none; font-size: 11px; color: var(--dsw-alias-label-tertiary); }
.hIlkoa_slot { width: 16px; height: 20px; display: inline-flex; align-items: center; justify-content: center; flex: none; }
.hIlkoa_visuallyHidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
`;

const server = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname === "/busy-workspace/api/settings") {
    const body = JSON.stringify({ ok: true, settings: currentSettings });
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(body);
    return;
  }
  if (url.pathname === "/client.js") {
    res.writeHead(200, { "content-type": "application/javascript; charset=utf-8" });
    res.end(clientCode);
    return;
  }
  if (url.pathname === "/") {
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${SHELL_CSS}</style></head>
<body>
<div class="rail"><div class="_9lTDKa_list">${pageFixtureHtml}</div></div>
<script>
window.__effects = [];
window.__ModuleLoader__ = {
  load(mod) {
    const exports = mod.factory(() => ({}));
    const ctx = {
      logger: { info() {}, warn() {} },
      effect(factory) {
        const dispose = factory();
        window.__effects.push(dispose);
        return dispose;
      },
    };
    exports.apply(ctx);
  },
};
</script>
<script src="/client.js"></script>
</body></html>`;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
    return;
  }
  res.writeHead(404);
  res.end("Not found");
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

let browser = null;
const launchErrors = [];
for (const options of LAUNCH_CANDIDATES) {
  try {
    browser = await chromium.launch(options);
    break;
  } catch (error) {
    launchErrors.push(error.message.split("\n")[0]);
  }
}
if (browser === null) {
  server.close();
  throw new Error(`Browser launch failed:\n  ${launchErrors.join("\n  ")}`);
}

function rowHtml({ id, title, dot = "idle", time = "5分钟", selected = false, sub = "" }) {
  return `<span class="_root_wrap">
    <div class="hIlkoa_sessionRow${selected ? " hIlkoa_selected" : ""}" data-row-key="session:${id}" role="treeitem" aria-selected="${selected ? "true" : "false"}">
      <span class="hIlkoa_slot">
        ${dot ? `<span data-state="${dot}" aria-hidden="true" class="hIlkoa_dot"></span>` : ""}
        ${sub ? `<span class="hIlkoa_visuallyHidden">${sub}</span>` : ""}
      </span>
      <span class="hIlkoa_title">${title}</span>
      <span class="hIlkoa_time">${time}</span>
    </div>
  </span>`;
}

function groupHtml({ id, name, expanded = true, rows = [], overflow = 0, children = "" }) {
  return `<div class="_9lTDKa_groupSection">
    <span class="_root_wrap">
      <div class="hIlkoa_projectRow" data-row-key="workspace:${id}" role="treeitem" aria-expanded="${expanded ? "true" : "false"}">
        <span class="hIlkoa_slot hIlkoa_folder">F</span>
        <span class="hIlkoa_projectText"><span class="hIlkoa_title">${name}</span></span>
      </div>
    </span>
    ${children ? `<div role="group">${children}</div>` : ""}
    ${rows.map(rowHtml).join("")}
    ${overflow > 0 ? `<button type="button" class="hIlkoa_sessionOverflow" data-row-key="overflow:${id}" aria-expanded="false">展开其余 ${overflow} 个会话</button>` : ""}
  </div>`;
}

async function waitRaf(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
}

let passed = 0;
let failed = 0;

async function e2eCheck(name, fn) {
  const page = await browser.newPage({ viewport: { width: 420, height: 800 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await fn(page);
    assert.equal(errors.length, 0, `unexpected pageerrors: ${errors.join(" | ")}`);
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL ${name}`);
    console.log(`       ${error.stack || error.message}`);
  } finally {
    await page.close();
  }
}

console.log("client E2E (Playwright real DOM + CSS + MutationObserver + localStorage):");

await e2eCheck("1. urgency promotion order, pending word updates, subagents, interrupted, and physical rect.top", async (page) => {
  currentSettings = {
    pinBusyWorkspaces: true,
    highlightRunningSessions: true,
    highlightBusyWorkspaceHeaders: true,
    notifyOnCompletion: true,
    intensity: 0.6,
    unreadHoldMinutes: 480,
    seenHoldMinutes: 15,
    staleRunMinutes: 360,
  };
  pageFixtureHtml = [
    groupHtml({
      id: "ws-idle",
      name: "空闲工作区",
      rows: [
        { id: "r-int", title: "超时中断", dot: "ongoing", time: "2天" },
        { id: "r-idle", title: "普通空闲", dot: "idle", time: "3小时" },
      ],
    }),
    groupHtml({
      id: "ws-seen",
      name: "已查看工作区",
      rows: [{ id: "r-seen-init", title: "刚刚完成", dot: "done", time: "刚刚", selected: true }],
    }),
    groupHtml({
      id: "ws-unread",
      name: "未读完成工作区",
      rows: [{ id: "r-unread", title: "后台完成", dot: "done", time: "10分钟" }],
    }),
    groupHtml({
      id: "ws-run",
      name: "运行中工作区",
      rows: [{ id: "r-run", title: "正在跑任务", dot: "ongoing", time: "2分钟", sub: "3 个子智能体运行中" }],
    }),
    groupHtml({
      id: "ws-pend",
      name: "待处理工作区",
      rows: [{ id: "r-pend", title: "等你审批", dot: "warning", time: "待审批" }],
    }),
  ].join("");

  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitRaf(page);

  // Convert r-seen-init from unread -> idle (selected) to enter `seen`
  await page.evaluate(() => {
    const r = document.querySelector('[data-row-key="session:r-seen-init"]');
    r.querySelector('[data-state]').setAttribute("data-state", "idle");
  });
  await waitRaf(page);

  // Verify characterData mutation updates pending label from 待审批 to 待回答
  await page.evaluate(() => {
    const r = document.querySelector('[data-row-key="session:r-pend"]');
    r.querySelector(".hIlkoa_time").firstChild.data = "待回答";
  });
  await waitRaf(page);

  const report = await page.evaluate(() => {
    const groups = [...document.querySelectorAll('[class*="_groupSection"]')].map((g) => ({
      key: g.querySelector('[data-row-key^="workspace:"]').getAttribute("data-row-key"),
      rank: g.getAttribute("data-busy-rank"),
      state: g.querySelector('[data-row-key^="workspace:"]').getAttribute("data-busy-state"),
      label: g.querySelector('[data-row-key^="workspace:"]').getAttribute("data-busy-label"),
      top: g.getBoundingClientRect().top,
    }));
    groups.sort((a, b) => a.top - b.top);
    const rInt = document.querySelector('[data-row-key="session:r-int"]');
    const rRun = document.querySelector('[data-row-key="session:r-run"]');
    const rSeen = document.querySelector('[data-row-key="session:r-seen-init"]');
    return {
      visualOrder: groups.map((g) => ({ key: g.key, rank: g.rank, state: g.state, label: g.label })),
      intMark: rInt.getAttribute("data-busy-session"),
      runSub: rRun.getAttribute("data-busy-subagents"),
      runBarAnim: getComputedStyle(rRun, "::before").animationName,
      seenSurface: getComputedStyle(rSeen).backgroundColor,
      runSurface: getComputedStyle(rRun).backgroundColor,
    };
  });

  assert.deepEqual(
    report.visualOrder.map((g) => g.key),
    ["workspace:ws-pend", "workspace:ws-run", "workspace:ws-unread", "workspace:ws-seen", "workspace:ws-idle"],
  );
  assert.equal(report.visualOrder[0].label, "待回答");
  assert.equal(report.intMark, "interrupted");
  assert.equal(report.runSub, "3 子智能体");
  assert.equal(report.runBarAnim, "bw-breathe");
  assert.notEqual(report.seenSurface, report.runSurface, "selected hue must differ from running hue");
});

await e2eCheck("2. completion settle pulse: running->done & selected running->idle trigger, running->pending/interrupted do NOT", async (page) => {
  pageFixtureHtml = groupHtml({
    id: "ws-comp",
    name: "完成验证",
    rows: [
      { id: "bg-done", title: "后台完成", dot: "ongoing", time: "1分钟" },
      { id: "sel-idle", title: "选中直接完成", dot: "ongoing", time: "1分钟", selected: true },
      { id: "to-pend", title: "转待审批", dot: "ongoing", time: "1分钟" },
      { id: "to-int", title: "转超时中断", dot: "ongoing", time: "1分钟" },
    ],
  });

  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitRaf(page);

  await page.evaluate(() => {
    const set = (id, dot, time) => {
      const r = document.querySelector(`[data-row-key="session:${id}"]`);
      r.querySelector("[data-state]").setAttribute("data-state", dot);
      if (time !== undefined) r.querySelector(".hIlkoa_time").textContent = time;
    };
    set("bg-done", "done", "刚刚");
    set("sel-idle", "idle", "刚刚");
    set("to-pend", "warning", "待审批");
    set("to-int", "ongoing", "8小时");
  });
  await waitRaf(page);

  const res = await page.evaluate(() => {
    const get = (id) => {
      const r = document.querySelector(`[data-row-key="session:${id}"]`);
      return {
        mark: r.getAttribute("data-busy-session"),
        settled: r.getAttribute("data-busy-settled"),
      };
    };
    const ws = document.querySelector('[data-row-key="workspace:ws-comp"]').closest('[class*="_groupSection"]');
    return {
      bgDone: get("bg-done"),
      selIdle: get("sel-idle"),
      toPend: get("to-pend"),
      toInt: get("to-int"),
      wsRank: ws.getAttribute("data-busy-rank"),
    };
  });

  assert.equal(res.bgDone.mark, "unread");
  assert.equal(res.bgDone.settled, "true");
  assert.equal(res.selIdle.mark, "seen");
  assert.equal(res.selIdle.settled, "true");
  assert.equal(res.toPend.mark, "pending");
  assert.equal(res.toPend.settled, null, "running -> pending must NOT flash green");
  assert.equal(res.toInt.mark, "interrupted");
  assert.equal(res.toInt.settled, null, "running -> interrupted must NOT flash green");
  assert.equal(res.wsRank, "4");
});

await e2eCheck("DSH 0.4 failure dots stay red, skip the success flash and expire", async (page) => {
  pageFixtureHtml = groupHtml({ id: "errors", name: "Jobs", rows: [
    { id: "ok", title: "Done", dot: "done", time: "1m" },
    { id: "job", title: "Try again", dot: "ongoing", time: "今", sub: "Running" },
    { id: "foreign", title: "Extra badge", dot: "error", time: "1m" },
  ] });
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  const job = page.locator('[data-row-key="session:job"]');
  await job.locator('[data-state]').evaluate(el => el.dataset.state = 'error');
  await waitRaf(page);
  assert.equal(await job.getAttribute('data-busy-session'), 'failed');
  assert.equal(await job.getAttribute('data-busy-settled'), null);
  assert.equal(await page.locator('[data-row-key="workspace:errors"]').getAttribute('data-busy-state'), 'failed');
  assert.equal(await page.locator('[data-row-key="session:foreign"]').getAttribute('data-busy-session'), null);
  await job.locator('.hIlkoa_time').evaluate(el => el.textContent = '12時間');
  await waitRaf(page);
  assert.equal(await job.getAttribute('data-busy-session'), null);
  assert.equal(await page.locator('[data-row-key="workspace:errors"]').getAttribute('data-busy-state'), 'unread');
});

await e2eCheck("3. overflow workspace (isHeld=true): visible completion/run end NEVER gets stuck in groupMemory", async (page) => {
  pageFixtureHtml = groupHtml({
    id: "ws-held",
    name: "溢出大项目",
    overflow: 6,
    rows: [
      { id: "h-run", title: "唯一运行中", dot: "ongoing", time: "2分钟" },
      { id: "h-done", title: "已完成未读", dot: "done", time: "5分钟" },
      { id: "h-i1", title: "空闲1", dot: "idle", time: "1天" },
      { id: "h-i2", title: "空闲2", dot: "idle", time: "2天" },
      { id: "h-i3", title: "空闲3", dot: "idle", time: "3天" },
    ],
  });

  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitRaf(page);

  // Step A: running row finishes and expires (>8h) while visible in DOM with overflow button still present
  await page.evaluate(() => {
    const rRun = document.querySelector('[data-row-key="session:h-run"]');
    rRun.querySelector("[data-state]").setAttribute("data-state", "idle");
    const rDone = document.querySelector('[data-row-key="session:h-done"]');
    rDone.querySelector(".hIlkoa_time").textContent = "10小时"; // > 8h unreadHoldMinutes
  });
  await waitRaf(page);

  // h-run just transitioned running -> seen (unselected), wait or test with seenHoldMinutes=0 via reload?
  // Let's also verify directly: when h-run goes running -> interrupted (>staleRunMinutes), and h-done -> 10小时:
  await page.evaluate(() => {
    const rRun = document.querySelector('[data-row-key="session:h-run"]');
    rRun.querySelector("[data-state]").setAttribute("data-state", "ongoing");
    rRun.querySelector(".hIlkoa_time").textContent = "10小时"; // interrupted!
  });
  await waitRaf(page);

  const afterVisibleExpire = await page.evaluate(() => {
    const header = document.querySelector('[data-row-key="workspace:ws-held"]');
    const group = header.closest('[class*="_groupSection"]');
    return {
      busy: group.getAttribute("data-busy-workspace"),
      rank: group.getAttribute("data-busy-rank"),
      headerAttr: header.getAttribute("data-busy-header"),
      state: header.getAttribute("data-busy-state"),
      held: header.getAttribute("data-busy-held"),
    };
  });

  assert.equal(afterVisibleExpire.held, "true");
  assert.equal(afterVisibleExpire.busy, "false", "visible expired/interrupted rows must not stay stuck via groupMemory");
  assert.equal(afterVisibleExpire.rank, "0");
  assert.equal(afterVisibleExpire.headerAttr, "false");
  assert.equal(afterVisibleExpire.state, "none");

  // Step B: Contrast with genuinely hidden completion behind overflow
  await page.evaluate(() => {
    const rDone = document.querySelector('[data-row-key="session:h-done"]');
    rDone.querySelector(".hIlkoa_time").textContent = "刚刚";
  });
  await waitRaf(page);

  // Now official list hides h-done behind overflow (unmounts h-done, keeps overflow button)
  await page.evaluate(() => {
    const rDone = document.querySelector('[data-row-key="session:h-done"]');
    rDone.parentElement.remove();
  });
  await waitRaf(page);

  const hiddenUnread = await page.evaluate(() => {
    const header = document.querySelector('[data-row-key="workspace:ws-held"]');
    return {
      headerAttr: header.getAttribute("data-busy-header"),
      state: header.getAttribute("data-busy-state"),
      label: header.getAttribute("data-busy-label"),
      rank: header.closest('[class*="_groupSection"]').getAttribute("data-busy-rank"),
    };
  });
  assert.equal(hiddenUnread.headerAttr, "true");
  assert.equal(hiddenUnread.state, "unread");
  assert.equal(hiddenUnread.label, "已完成");
  assert.equal(hiddenUnread.rank, "2");
});

await e2eCheck("4. collapsed folder: no zombie resurrection after idle; active folder survives page.reload()", async (page) => {
  // Part A: Previously active, then idle while expanded, THEN folded -> must NOT resurrect!
  pageFixtureHtml = groupHtml({
    id: "ws-zombie",
    name: "无僵尸工作区",
    expanded: true,
    rows: [{ id: "z-1", title: "曾运行", dot: "ongoing", time: "1分钟" }],
  });

  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitRaf(page);

  // Goes interrupted -> idle while expanded (not held)
  await page.evaluate(() => {
    const r = document.querySelector('[data-row-key="session:z-1"]');
    r.querySelector("[data-state]").setAttribute("data-state", "ongoing");
    r.querySelector(".hIlkoa_time").textContent = "2天";
  });
  await waitRaf(page);

  // Now user folds the folder
  await page.evaluate(() => {
    const g = document.querySelector('[data-row-key="workspace:ws-zombie"]').closest('[class*="_groupSection"]');
    for (const s of [...g.querySelectorAll('[class*="_sessionRow"]')]) s.parentElement.remove();
    g.querySelector('[data-row-key="workspace:ws-zombie"]').setAttribute("aria-expanded", "false");
  });
  await waitRaf(page);

  const zombieState = await page.evaluate(() => {
    const h = document.querySelector('[data-row-key="workspace:ws-zombie"]');
    return { header: h.getAttribute("data-busy-header"), state: h.getAttribute("data-busy-state") };
  });
  assert.equal(zombieState.header, "false", "idle folder folded later must NOT resurrect old running state");
  assert.equal(zombieState.state, "none");

  // Part B: Active unread folder folded -> persists across page.reload()
  pageFixtureHtml = groupHtml({
    id: "ws-reload",
    name: "折叠持久化工作区",
    expanded: true,
    rows: [{ id: "rl-1", title: "未读完成", dot: "done", time: "5分钟" }],
  });
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitRaf(page);

  await page.evaluate(() => {
    const g = document.querySelector('[data-row-key="workspace:ws-reload"]').closest('[class*="_groupSection"]');
    for (const s of [...g.querySelectorAll('[class*="_sessionRow"]')]) s.parentElement.remove();
    g.querySelector('[data-row-key="workspace:ws-reload"]').setAttribute("aria-expanded", "false");
  });
  await waitRaf(page);

  // Simulate reload where folder comes back folded from host state (rows unmounted)
  pageFixtureHtml = groupHtml({
    id: "ws-reload",
    name: "折叠持久化工作区",
    expanded: false,
    rows: [],
  });
  await page.reload({ waitUntil: "networkidle" });
  await waitRaf(page);

  const reloaded = await page.evaluate(() => {
    const h = document.querySelector('[data-row-key="workspace:ws-reload"]');
    return {
      header: h.getAttribute("data-busy-header"),
      state: h.getAttribute("data-busy-state"),
      label: h.getAttribute("data-busy-label"),
      rank: h.closest('[class*="_groupSection"]').getAttribute("data-busy-rank"),
    };
  });
  assert.equal(reloaded.header, "true");
  assert.equal(reloaded.state, "unread");
  assert.equal(reloaded.label, "已完成");
  assert.equal(reloaded.rank, "2");
});

await e2eCheck("5. nested sub-workspace bubbles up to parent workspace", async (page) => {
  const child = groupHtml({
    id: "ws-child",
    name: "子工作区",
    rows: [{ id: "c-run", title: "子运行", dot: "ongoing", time: "1分钟" }],
  });
  pageFixtureHtml = [
    groupHtml({ id: "ws-other", name: "其它空闲", rows: [{ id: "o-1", title: "闲", dot: "idle", time: "1天" }] }),
    groupHtml({ id: "ws-parent", name: "父工作区", children: child, rows: [] }),
  ].join("");

  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitRaf(page);

  const nested = await page.evaluate(() => {
    const parentHeader = document.querySelector('[data-row-key="workspace:ws-parent"]');
    const parentGroup = parentHeader.closest('[class*="_groupSection"]');
    const otherGroup = document.querySelector('[data-row-key="workspace:ws-other"]').closest('[class*="_groupSection"]');
    return {
      parentState: parentHeader.getAttribute("data-busy-state"),
      parentRank: parentGroup.getAttribute("data-busy-rank"),
      parentTop: parentGroup.getBoundingClientRect().top,
      otherTop: otherGroup.getBoundingClientRect().top,
    };
  });
  assert.equal(nested.parentState, "running");
  assert.equal(nested.parentRank, "3");
  assert.ok(nested.parentTop < nested.otherTop, "parent workspace with active child must sort above idle");
});

await e2eCheck("6. settings toggles (highlightBusyWorkspaceHeaders, pinBusyWorkspaces, highlightRunningSessions, intensity) & clean dispose", async (page) => {
  currentSettings = {
    pinBusyWorkspaces: false,
    highlightRunningSessions: false,
    highlightBusyWorkspaceHeaders: false,
    notifyOnCompletion: false,
    intensity: 0.9,
    unreadHoldMinutes: 480,
    seenHoldMinutes: 15,
    staleRunMinutes: 360,
  };
  pageFixtureHtml = groupHtml({
    id: "ws-set",
    name: "设置测试",
    rows: [{ id: "s-run", title: "运行中", dot: "ongoing", time: "1分钟", sub: "2 个子智能体运行中" }],
  });

  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitRaf(page);

  const offState = await page.evaluate(() => {
    const header = document.querySelector('[data-row-key="workspace:ws-set"]');
    const group = header.closest('[class*="_groupSection"]');
    const row = document.querySelector('[data-row-key="session:s-run"]');
    return {
      intensityAttr: document.documentElement.getAttribute("data-busy-intensity"),
      intensityVar: document.documentElement.style.getPropertyValue("--bw-intensity"),
      rank: group.getAttribute("data-busy-rank"),
      headerAttr: header.getAttribute("data-busy-header"),
      rowMark: row.getAttribute("data-busy-session"),
      rowSub: row.getAttribute("data-busy-subagents"),
      headerBg: getComputedStyle(header).backgroundColor,
    };
  });
  assert.equal(offState.intensityAttr, "0.9");
  assert.equal(offState.intensityVar, "0.9");
  assert.equal(offState.rank, "0");
  assert.equal(offState.headerAttr, "false");
  assert.equal(offState.rowMark, null);
  assert.equal(offState.rowSub, null);
  assert.equal(offState.headerBg, "rgba(0, 0, 0, 0)");

  // Turn header highlight on while pin stays false, then dispose cleanly
  currentSettings.highlightBusyWorkspaceHeaders = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await waitRaf(page);
  await page.waitForTimeout(50);
  await waitRaf(page);

  const headerOnly = await page.evaluate(() => {
    const header = document.querySelector('[data-row-key="workspace:ws-set"]');
    return {
      headerAttr: header.getAttribute("data-busy-header"),
      headerBg: getComputedStyle(header).backgroundColor,
    };
  });
  assert.equal(headerOnly.headerAttr, "true");
  assert.notEqual(headerOnly.headerBg, "rgba(0, 0, 0, 0)");

  // Dispose plugin and confirm zero leftover DOM artifacts
  await page.evaluate(() => {
    for (const d of window.__effects) d();
  });
  const afterDispose = await page.evaluate(() => ({
    styleTag: document.getElementById("dsh-plugin-busy-workspace/css"),
    intensityAttr: document.documentElement.getAttribute("data-busy-intensity"),
    intensityVar: document.documentElement.style.getPropertyValue("--bw-intensity"),
    anyBusyAttr: document.querySelector("[data-busy-workspace], [data-busy-header], [data-busy-list], [data-busy-session]"),
  }));
  assert.equal(afterDispose.styleTag, null);
  assert.equal(afterDispose.intensityAttr, null);
  assert.equal(afterDispose.intensityVar, "");
  assert.equal(afterDispose.anyBusyAttr, null);
});

await browser.close();
server.close();

console.log("");
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;
