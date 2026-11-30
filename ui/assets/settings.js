// assets/settings.js — 提示词优化设置页
// 必须 import SDK 并调用 hana.ready()：宿主收到这条 ready 消息才认页面就绪，
// 5 秒内收不到就一律显示「应用加载失败」。
import { hana } from "./sdk.js";
import { apiFetch } from "./app-api.js";
import { initUpdateNotice, openUpdateNotice } from "./update-notice.js";
import { initHostThemeSync } from "./theme-sync.js";
import { loadFixes, loadSuggest, pullConfig, pushConfig, pushSuggest, DEFAULT_FIXES, newFixId } from "./fixes.js";
import { loadStyles, defaultStyles, pullStyles, pushStyles, newStyleId, FALLBACK_ID, STYLE_LABEL_MAX } from "./styles.js";
hana.ready();

// 主题跟随宿主窗口：与其它页面共用同一套，不各自读 iframe URL 里的初值
initHostThemeSync();

const $ = (id) => document.getElementById(id);

/** 版本来自后端；GitHub 链接固定指向用户主页，不指向具体仓库 */
async function load() {
  try {
    const meta = await apiFetch("meta", {}, 8000);
    if (meta?.version) $("aboutVersion").textContent = "v" + meta.version;
  } catch {
    /* 读不到就保持占位，不打断页面 */
  }
}

// ---------------------------------------------------------------- 卡片上的改法
// 卡片和这里读写的是同一份本机配置（assets/fixes.js），改完卡片下次打开就是新的。

let fixes = loadFixes();
let suggestOn = loadSuggest();

const fxStatus = $("fxStatus");

function setFxStatus(text, cls = "") {
  fxStatus.textContent = text;
  fxStatus.className = "st-status" + (cls ? " " + cls : "");
}

/** 勾选上限：卡片那一排摆不下更多了 */
const MAX_ON = 8;

let dirty = false;

function markDirty() {
  dirty = true;
  setFxStatus("有未保存的修改", "warn");
}

function makeInput(value, className, placeholder, title, onCommit) {
  const input = document.createElement("input");
  input.className = className;
  input.type = "text";
  input.value = value;
  input.placeholder = placeholder;
  input.title = title;
  input.spellcheck = false;
  input.addEventListener("change", onCommit(input));
  return input;
}

function renderFx() {
  // 一张清单管全部：前面是提示词，后面是解释补充（可空），右边勾选与删除
  const list = $("fxList");
  list.replaceChildren();

  if (!fixes.length) {
    const empty = document.createElement("p");
    empty.className = "fx-empty";
    empty.textContent = "这里还什么都没有~";
    list.appendChild(empty);
  }

  fixes.forEach((fix, index) => {
    const row = document.createElement("div");
    row.className = "fx-row";

    const labelInput = makeInput(fix.label, "fx-input fx-input-label", "请输入提示词", "显示在按钮上的字", (input) => () => {
      const next = input.value.trim() || fixes[index].label;
      fixes[index] = { ...fixes[index], label: next };
      input.value = next;
      markDirty();
    });

    const promptInput = makeInput(fix.prompt, "fx-input fx-input-desc", "解释补充（可空）", "给模型的解释补充；留空就直接把提示词本身交给模型", (input) => () => {
      fixes[index] = { ...fixes[index], prompt: input.value.trim() };
      markDirty();
    });

    // 开关：开着的才会上卡片
    const sw = document.createElement("label");
    sw.className = "fx-switch";
    sw.title = `上卡片的提示词，最多同时开 ${MAX_ON} 项`;
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = !!fix.on;
    box.addEventListener("change", () => {
      if (box.checked && fixes.filter((f) => f.on).length >= MAX_ON) {
        box.checked = false;
        setFxStatus(`最多同时开 ${MAX_ON} 项`, "err");
        return;
      }
      fixes[index] = { ...fixes[index], on: box.checked };
      markDirty();
    });
    const track = document.createElement("span");
    track.className = "fx-switch-track";
    sw.append(box, track);

    const del = document.createElement("button");
    del.type = "button";
    del.className = "fx-del";
    del.textContent = "×";
    del.title = "从清单里移除";
    del.addEventListener("click", () => {
      fixes = fixes.filter((_, i) => i !== index);
      markDirty();
      renderFx();
    });

    row.append(del, labelInput, promptInput, sw);
    list.appendChild(row);
  });
}

$("fxAdd")?.addEventListener("click", () => {
  const label = $("fxLabel").value.trim();
  const prompt = $("fxPrompt").value.trim();
  if (!label) {
    setFxStatus("「请输入提示词」不能空着", "err");
    $("fxLabel").focus();
    return;
  }
  // 手加的一条插在列表第一条；解释补充留空就直接用提示词本身，不做额外改写
  const on = fixes.filter((f) => f.on).length < MAX_ON;
  fixes = [{ id: newFixId(), label, prompt: prompt || label, on }, ...fixes];
  $("fxLabel").value = "";
  $("fxPrompt").value = "";
  markDirty();
  renderFx();
});

$("fxReset")?.addEventListener("click", () => {
  fixes = DEFAULT_FIXES.map((item) => ({ ...item }));
  markDirty();
  renderFx();
});

// 「根据内容主题推荐」开关：不等「保存修改」，拨一下就落盘（清单不动）。
// 卡片那侧监听了 App 存储变更，改完不用重开卡片就是新的。
const suggestBox = $("fxSuggest");
if (suggestBox) suggestBox.checked = suggestOn;
suggestBox?.addEventListener("change", async () => {
  suggestOn = suggestBox.checked;
  // 清单那份的未保存状态与这个开关无关：先记下来，落盘完再把提示放回去
  const pendingItems = dirty;
  setFxStatus("保存中…");
  const r = await pushSuggest(suggestOn);
  if (!r.ok) {
    setFxStatus(`开关没存到 App 那一侧（HTTP ${r.status || "网络异常"}），已留在本机`, "err");
    return;
  }
  if (pendingItems) setFxStatus("有未保存的修改", "warn");
  else setFxStatus(suggestOn ? "已开启" : "已关闭", "ok");
});

$("fxSave")?.addEventListener("click", async () => {
  setFxStatus("保存中…");
  const r = await pushConfig(fixes, suggestOn);
  dirty = false;
  setFxStatus(
    r.ok ? "已保存" : `没存到 App 那一侧（HTTP ${r.status || "网络异常"}），已留在本机`,
    r.ok ? "ok" : "err",
  );
});

renderFx();
// 「更新」按钮打开检查更新弹窗（窗口自己会查）；进页面也自检一次，有新版才弹。
// 弹窗本体、自检逻辑与卡片页共用 update-notice.js。
$("aboutUpdate")?.addEventListener("click", () => openUpdateNotice());
initUpdateNotice();
load();

// 清单的真身在 App 那一侧，本地那份只是缓存：启动后拉一次对齐
void pullConfig().then((remote) => {
  if (!remote) return;
  if (remote.items) fixes = remote.items;
  suggestOn = remote.suggest;
  if (suggestBox) suggestBox.checked = suggestOn;
  renderFx();
});

// ---------------------------------------------------------------- 优化场景
// 与上面那块同构：一份清单 + 一个添加行 + 开关 + 保存。
// 默认六个内置场景也在清单里，跟候选项一样可以改名、改说明、增删；
// 多一栏「取向说明」是必填的——场景最后要落成系统提示里的一句话，
// 只有名字的场景点下去等于没点。

let styles = loadStyles();
let stylesDirty = false;

const stStatus = $("stStatus");
function setStStatus(text, cls = "") {
  if (!stStatus) return;
  stStatus.textContent = text;
  stStatus.className = "st-status" + (cls ? " " + cls : "");
}

function markStylesDirty() {
  stylesDirty = true;
  setStStatus("有未保存的修改", "warn");
}

function renderStyles() {
  const list = $("stList");
  if (!list) return;
  list.replaceChildren();

  if (!styles.length) {
    const empty = document.createElement("p");
    empty.className = "fx-empty";
    empty.textContent = "还没有自己的场景~";
    list.appendChild(empty);
  }

  styles.forEach((item, index) => {
    const row = document.createElement("div");
    row.className = "fx-row st-row";

    // 「通用」是兜底场景：卡片上总能退回它，所以不给删除入口
    const del = document.createElement("button");
    del.type = "button";
    del.className = "fx-del";
    del.textContent = "×";
    if (item.id === FALLBACK_ID) {
      del.disabled = true;
      del.title = "「通用」是兜底场景，不能删";
    } else {
      del.title = "从清单里移除";
      del.addEventListener("click", () => {
        styles = styles.filter((_, i) => i !== index);
        markStylesDirty();
        renderStyles();
      });
    }

    const nameInput = makeInput(
      item.label,
      "fx-input fx-input-label",
      "场景名",
      "显示在胶囊上的名字",
      (input) => () => {
        const next = input.value.trim().slice(0, STYLE_LABEL_MAX) || item.label;
        styles[index] = { ...styles[index], label: next };
        input.value = next;
        markStylesDirty();
      },
    );

    const hintInput = makeInput(
      item.hint,
      "fx-input fx-input-desc",
      "这个场景往哪边写",
      "给模型看的一句取向说明",
      (input) => () => {
        styles[index] = { ...styles[index], hint: input.value.trim() };
        markStylesDirty();
      },
    );

    // 开关：开着的才上卡片的场景胶囊
    const sw = document.createElement("label");
    sw.className = "fx-switch";
    sw.title = "开着的才会出现在卡片的场景胶囊里";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = item.on !== false;
    box.addEventListener("change", () => {
      styles[index] = { ...styles[index], on: box.checked };
      markStylesDirty();
    });
    const track = document.createElement("span");
    track.className = "fx-switch-track";
    sw.append(box, track);

    row.append(del, nameInput, hintInput, sw);
    list.appendChild(row);
  });
}

$("stAdd")?.addEventListener("click", () => {
  const label = $("stName").value.trim().slice(0, STYLE_LABEL_MAX);
  const hint = $("stHint").value.trim();
  if (!label) {
    setStStatus("场景名不能空着", "err");
    $("stName").focus();
    return;
  }
  if (!hint) {
    setStStatus("取向说明不能空着，不然模型不知道该往哪边写", "err");
    $("stHint").focus();
    return;
  }
  // 新加的一条插在最前（与提示词清单一致），默认开着
  styles = [{ id: newStyleId(), label, hint, on: true }, ...styles];
  $("stName").value = "";
  $("stHint").value = "";
  markStylesDirty();
  renderStyles();
});

$("stReset")?.addEventListener("click", () => {
  styles = defaultStyles();
  markStylesDirty();
  renderStyles();
});

$("stSave")?.addEventListener("click", async () => {
  setStStatus("保存中…");
  const r = await pushStyles(styles);
  stylesDirty = false;
  setStStatus(
    r.ok ? "已保存" : `没存到 App 那一侧（HTTP ${r.status || "网络异常"}），已留在本机`,
    r.ok ? "ok" : "err",
  );
});

renderStyles();

// 场景清单的真身也在 App 那一侧：启动后拉一次对齐（本地有未保存改动时不覆盖）
void pullStyles().then((list) => {
  if (!list || stylesDirty) return;
  styles = list;
  renderStyles();
});

// ---------------------------------------------------------------- 调用模型
// 主模型 + 备选模型：主模型调用失败时自动切到备选。
// 备选可以是「自动（宿主配置）」：主模型挂了退回宿主默认；「不使用」则直接报错。
// 与场景清单同一条规矩：改了先标脏，按「保存」才落盘。

const mdPrimary = $("mdPrimary");
const mdFallback = $("mdFallback");
const mdStatus = $("mdStatus");
const mdSave = $("mdSave");
const mdReset = $("mdReset");

/** 下拉里每个选项对应清单里的一项，value 用下标：provider/id 里带什么字符都不怕 */
let modelItems = [];
let mdDirty = false;

function setMdStatus(text, cls = "") {
  if (!mdStatus) return;
  mdStatus.textContent = text;
  mdStatus.className = "st-status" + (cls ? " " + cls : "");
}

function markMdDirty() {
  mdDirty = true;
  setMdStatus("有未保存的修改", "warn");
}

/** 一个下拉里放整份目录：entries 是排在前面的特殊项（自动 / 不使用），其余按供应商分组 */
function fillSelect(select, items, entries) {
  select.replaceChildren();

  for (const entry of entries) {
    const option = document.createElement("option");
    option.value = entry.value;
    option.textContent = entry.label;
    select.appendChild(option);
  }

  const groups = new Map();
  items.forEach((item, index) => {
    const groupKey = item.providerName || item.provider;
    let group = groups.get(groupKey);
    if (!group) {
      group = document.createElement("optgroup");
      group.label = groupKey;
      groups.set(groupKey, group);
      select.appendChild(group);
    }
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = item.name + (item.current ? "（当前）" : "");
    group.appendChild(option);
  });
}

function indexOfChoice(items, choice) {
  if (choice === "auto") return "auto";
  if (!choice) return "";
  const index = items.findIndex((m) => m.provider === choice.provider && m.id === choice.model);
  return index >= 0 ? String(index) : "";
}

function choiceOf(select) {
  const raw = select?.value ?? "";
  if (!raw) return null;
  if (raw === "auto") return "auto";
  const item = modelItems[Number(raw)];
  return item ? { provider: item.provider, model: item.id } : null;
}

function renderModels(items, choice) {
  modelItems = items;
  if (mdPrimary) {
    fillSelect(mdPrimary, items, [{ value: "", label: "自动（宿主配置）" }]);
    mdPrimary.value = indexOfChoice(items, choice?.primary);
  }
  if (mdFallback) {
    fillSelect(mdFallback, items, [
      { value: "", label: "不使用" },
      { value: "auto", label: "自动（宿主配置）" },
    ]);
    mdFallback.value = indexOfChoice(items, choice?.fallback);
  }
  mdDirty = false;
}

async function loadModels() {
  if (!mdPrimary && !mdFallback) return;
  setMdStatus("读取中…");
  try {
    const res = await apiFetch("models", {}, 15000);
    renderModels(Array.isArray(res?.items) ? res.items : [], res?.choice ?? null);
    setMdStatus(res?.error ? `读不到模型目录：${res.error}` : "", res?.error ? "err" : "");
  } catch (err) {
    // 目录读不到不阻止页面上其余部分：保留上次的选择由后端兜底
    setMdStatus(`读不到模型目录（${err?.status ? "HTTP " + err.status : "网络异常"}）`, "err");
  }
}

async function saveChoice() {
  setMdStatus("保存中…");
  try {
    const res = await apiFetch(
      "model-choice",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ primary: choiceOf(mdPrimary), fallback: choiceOf(mdFallback) }),
      },
      10000,
    );
    if (!res?.ok) throw Object.assign(new Error(res?.message || "保存失败"), { status: res?.status || 200 });
    mdDirty = false;
    setMdStatus("已保存", "ok");
  } catch (err) {
    // 没存上保留用户的选择：可以接着改再按一次保存，别把输入冲掉
    setMdStatus(`没存到 App 那一侧（${err?.message || "网络异常"}）`, "err");
  }
}

mdPrimary?.addEventListener("change", markMdDirty);
mdFallback?.addEventListener("change", markMdDirty);
mdSave?.addEventListener("click", () => void saveChoice());
mdReset?.addEventListener("click", () => {
  // 默认 = 主选自动、备选不使用（最初那套行为）
  if (mdPrimary) mdPrimary.value = "";
  if (mdFallback) mdFallback.value = "";
  markMdDirty();
});

void loadModels();
