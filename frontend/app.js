(() => {
  "use strict";

  const FEEDBACK_STORAGE_KEY = "xiuchacha_price_feedback_v2";
  const LEGACY_FEEDBACK_KEY = "mingjiadan_price_feedback_v1";
  const ELDER_MODE_STORAGE_KEY = "xiuchacha_elder_mode_v2";

  const REPAIR_TERMS = {
    加氟: "补充搬运热量的制冷剂。制冷变差有多种原因，先问检漏结果、型号和用量。",
    制冷剂: "输送热量的介质。制冷变差时，先问是否泄漏、需补多少。",
    压缩机: "推动制冷剂循环的核心部件。不开机不一定是它损坏，请看启动和电流检测结果。",
    电容: "帮助电机启动或运转的小零件。启动困难时，可请师傅展示容量检测值。",
    主控板: "控制各部件运行的电路板。程序异常时应先排除供电和接线问题，请核对板号。",
    主板: "控制各部件运行的电路板（又称电脑板）。更换前请确认供电与接线正常，并核对型号。",
    排水泵: "把积水抽走的小泵。不排水也可能是堵塞，请先确认排水管是否畅通。",
    打压检漏: "用压力变化检查管路是否泄漏。请问漏点在哪里、保压多久、补漏是否另算。",
    高空作业费: "室外危险位置作业的附加费用。请核实楼层、实际作业位置和收费标准。",
    高空作业: "室外危险位置作业的附加费用。请核实楼层、实际作业位置和收费标准。",
    传感器: "测量温度或水位的小部件。读数异常时请先检查线束，再核对检测值。",
    蒸发器: "吸收热量的换热部件。制冷弱或结霜时，请确认清洗能否解决。",
    冷凝器: "排出热量的换热部件。散热差时先确认积灰或通风情况，询问更换依据。",
    排水阀: "控制排水通道开关的零件。漏水或排不出水时，请确认有无异物堵塞。",
  };

  const UNIT_OPTIONS = ["次", "米", "件", "台", "个", "套"];

  const state = {
    demoMode: true,
    aiConfigured: false,
    elderMode: false,
    elderShowDetails: false,
    isDemoCase: false,
    activeScenario: "",
    spokenSourceText: "",
    voiceRecognition: null,
    isListening: false,
    categories: ["空调", "洗衣机", "热水器", "冰箱", "油烟机"],
    defaultLifeYears: { 空调: 10, 洗衣机: 10, 热水器: 8, 冰箱: 12, 油烟机: 8 },
    presets: [],
    activePresetId: null,
    currentRecordId: null,
    rawImagePath: "",
    parseWarning: null,
    assessmentWarnings: [],
    declaredTotalAmount: null,
    needsManualEntry: false,
    expandedBasisRows: new Set(),
    lastPosterDataUrl: "",
    item: {
      name: "客厅 1.5 匹变频空调",
      category: "空调",
      purchase_date: "",
      purchase_price: 3500,
      expected_life_years: 10,
      repair_count: 0,
      brand_model: "",
      warranty: "",
    },
    quoteItems: [],
    assessment: null,
    assessSerial: 0,
    recalcTimer: null,
    refFilter: "全部",
    pendingDeleteId: null,
    pendingDeleteTimer: null,
    // V2 modules state
    sim: null,
    simSerial: 0,
    chatTone: "礼貌询问",
    chatHistory: [],
    rent: {
      tenancy: "租住",
      ownership: "不清楚",
      damage: "待检测",
      contract: "不清楚",
      covered: "不清楚",
      notified: "还没有",
      style: "礼貌沟通",
      income: "",
      budget: "",
    },
    rentLastMessage: "",
    bigCardQuestions: [],
    bigCardIndex: 0,
    ttsText: "",
    ttsSlow: false,
  };

  const $ = (id) => document.getElementById(id);

  const moneyFmt = new Intl.NumberFormat("zh-CN", {
    maximumFractionDigits: 2,
  });

  function formatMoney(num, emptyText = "待补齐") {
    if (num === null || num === undefined || num === "" || Number.isNaN(Number(num))) {
      return emptyText;
    }
    const val = Number(num);
    if (val < 0) return `-¥${moneyFmt.format(Math.abs(val))}`;
    return `¥${moneyFmt.format(val)}`;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.add("hidden"), 2500);
  }

  function yearsAgoISO(years) {
    const now = new Date();
    const days = Math.round(years * 365.25);
    const d = new Date(now.getTime() - days * 86400 * 1000);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function syncUrlState(hashOverride = null) {
    const basePath = state.elderMode ? "/senior" : "/";
    const hash = hashOverride !== null ? hashOverride : window.location.hash || "";
    const nextUrl = `${basePath}${hash}`;
    if (`${window.location.pathname}${window.location.hash}` !== nextUrl) {
      history.replaceState(null, "", nextUrl);
    }
  }

  function switchPage(page, hashOverride = null) {
    stopSpeaking();
    stopVoiceRecording();
    if (page === "result") {
      $("upload-page").classList.add("hidden");
      $("result-page").classList.remove("hidden");
      $("mobile-sticky-bar").classList.remove("hidden");
      if (hashOverride) syncUrlState(hashOverride);
      window.scrollTo({ top: 0 });
    } else {
      $("result-page").classList.add("hidden");
      $("mobile-sticky-bar").classList.add("hidden");
      $("upload-page").classList.remove("hidden");
      syncUrlState("#upload");
      loadRecords();
      window.scrollTo({ top: 0 });
    }
  }

  function updateDemoModeUI() {
    $("demo-mode-toggle").checked = state.demoMode;
    $("demo-mode-label").textContent = state.demoMode ? "演示模式" : "AI 识别";
    $("dropzone-hint").textContent = state.demoMode
      ? "支持 JPG / PNG / WebP（最大 10MB）· 离线演示仅匹配内置样图，其他图片将转为手填"
      : state.aiConfigured
      ? "支持 JPG / PNG / WebP · AI 识别已就绪（请先遮挡隐私信息），异常时自动转手填"
      : "支持 JPG / PNG / WebP · 尚未在 .env 配置模型密钥，上传后将自动降级为手填";
    const chatHint = $("chat-mode-hint");
    if (chatHint) {
      const canOnline = !state.demoMode && state.aiConfigured && !state.isDemoCase;
      chatHint.textContent = canOnline
        ? "已启用在线 AI 语气改写（发送报价摘要与对话，禁止编造金额）；异常自动回退离线模板"
        : "离线规则模板 · 结合本单参考区间与风险提示生成，断网可用";
    }
  }

  function updateActivePresetButtons() {
    document.querySelectorAll("[data-quick-preset]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.quickPreset === state.activePresetId);
    });
  }

  function updateRentContextBanner() {
    const banner = $("rent-context-banner");
    const textEl = $("rent-context-text");
    if (!banner || !textEl) return;
    if (state.activeScenario === "rent" && state.assessment) {
      const total = state.assessment.decision.total_quote_amount;
      const income = Number(state.rent.income) || 4000;
      const pctText = total != null && income > 0 ? `，占月收入 ${((total / income) * 100).toFixed(1)}%` : "";
      textEl.textContent = `当前租房场景报价 ${formatMoney(total)}${pctText}（按月收入 ${formatMoney(income)} 测算）。正常使用损耗建议先联系房东确认承担方，再决定是否施工。`;
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
  }

  // ==================== 预设与场景 ====================

  function getStoryCards() {
    const acPreset = state.presets.find((p) => p.preset_id === "ac_replace");
    return [
      {
        id: "ac_replace",
        title: "王阿姨的空调维修单",
        badge: "建议换新",
        badgeTone: "replace",
        thumb: acPreset ? acPreset.sample_image_url : "/samples/sample_ac_replace.png",
        summary: "报价 ¥1,200｜残值 ¥1,400（占比 86%）｜超参考上限 ¥500",
      },
      {
        id: "rent_student",
        title: "租房青年 · 空调维修单",
        badge: "先砍价 · 租房",
        badgeTone: "negotiate",
        thumb: "/samples/student.png",
        summary: "报价 ¥800｜上门+检测重叠｜加氟超上限 ¥250",
      },
      {
        id: "family_fridge",
        title: "相隔千里 · 帮爸妈看冰箱",
        badge: "帮爸妈核查",
        badgeTone: "normal",
        thumb: "/samples/family.png",
        summary: "7 年双门冰箱｜换压缩机+上门 ¥980｜支持生成核价长图",
      },
    ];
  }

  async function loadPresets() {
    try {
      const resp = await fetch("/api/presets");
      const data = await resp.json();
      state.demoMode = Boolean(data.demo_mode_default);
      state.aiConfigured = Boolean(data.ai);
      state.categories = data.categories || state.categories;
      state.defaultLifeYears = data.default_life_years || state.defaultLifeYears;
      state.presets = data.presets || [];
      updateDemoModeUI();
      renderPresetDeck();
    } catch {
      showToast("加载样例失败，请检查本地服务是否已启动");
    }
  }

  function renderPresetDeck() {
    const list = $("preset-list");
    list.innerHTML = "";
    getStoryCards().forEach((card) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "preset-btn";
      const statsHtml = String(card.summary || "")
        .split("｜")
        .map((part) => `<span class="preset-stat">${escapeHtml(part.trim())}</span>`)
        .join("");
      btn.innerHTML = `
        <img class="preset-thumb" src="${escapeHtml(card.thumb)}" alt="${escapeHtml(card.title)}报价单缩略图" width="56" height="70" />
        <span class="preset-body">
          <span class="preset-row-top">
            <span class="preset-name">${escapeHtml(card.title)}</span>
            <span class="tag tag-${escapeHtml(card.badgeTone)}">${escapeHtml(card.badge)}</span>
          </span>
          <span class="preset-figures">${statsHtml}</span>
        </span>
        <span class="preset-arrow" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="9 18 15 12 9 6"/>
          </svg>
        </span>
      `;
      btn.addEventListener("click", () => runScenario(card.id));
      list.appendChild(btn);
    });
  }

  async function runScenario(scenarioId) {
    state.chatHistory = [];
    state.sim = null;
    state.activePresetId = scenarioId;
    state.isDemoCase = true;
    state.currentRecordId = null;
    updateActivePresetButtons();
    updateDemoModeUI();

    if (scenarioId === "rent_student") {
      state.activeScenario = "rent";
      state.rent = {
        ...state.rent,
        tenancy: "租住",
        ownership: "房东",
        damage: "正常使用",
        contract: "未约定",
        income: "4000",
        budget: "300",
      };
      applyParsedQuote(
        {
          raw_image_path: "/samples/student.png",
          total_amount: 800,
          warning: null,
          needs_manual_entry: false,
          items: [
            { name: "加氟", description: "制冷剂补充", quantity: 1, unit: "次", unit_price: 650, amount: 650, confidence: 0.96, confirmed: true },
            { name: "上门费", description: "师傅上门费", quantity: 1, unit: "次", unit_price: 100, amount: 100, confidence: 0.98, confirmed: true },
            { name: "检测费", description: "故障排查费", quantity: 1, unit: "次", unit_price: 50, amount: 50, confidence: 0.95, confirmed: true },
          ],
        },
        {
          name: "小张的出租屋空调",
          category: "空调",
          purchase_date: yearsAgoISO(4),
          purchase_price: 3000,
          expected_life_years: 10,
          repair_count: 0,
          brand_model: "",
          warranty: "",
        },
        { hash: "#preset/rent_student", isDemo: true }
      );
      return;
    }

    if (scenarioId === "family_fridge") {
      state.activeScenario = "family";
      applyParsedQuote(
        {
          raw_image_path: "/samples/family.png",
          total_amount: 980,
          warning: null,
          needs_manual_entry: false,
          items: [
            { name: "换压缩机", description: "更换冰箱压缩机", quantity: 1, unit: "次", unit_price: 880, amount: 880, confidence: 0.96, confirmed: true },
            { name: "上门费", description: "上门检测维修", quantity: 1, unit: "次", unit_price: 100, amount: 100, confidence: 0.98, confirmed: true },
          ],
        },
        {
          name: "爸妈的双门冰箱",
          category: "冰箱",
          purchase_date: yearsAgoISO(7),
          purchase_price: 3600,
          expected_life_years: 12,
          repair_count: 0,
          brand_model: "",
          warranty: "",
        },
        { hash: "#preset/family_fridge", isDemo: true }
      );
      return;
    }

    state.activeScenario = "";
    const preset = state.presets.find((p) => p.preset_id === scenarioId);
    if (!preset) return;

    const formData = new FormData();
    formData.append("demo_mode", "true");
    formData.append("preset_id", scenarioId);

    try {
      const resp = await fetch("/api/quote/parse", { method: "POST", body: formData });
      const parsed = await resp.json();
      applyParsedQuote(parsed, preset.item, {
        hash: `#preset/${scenarioId}`,
        isDemo: true,
      });
    } catch {
      showToast("样例加载失败，请重试");
    }
  }

  async function uploadQuoteFile(file) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      showToast("图片超过 10 MB 上限，请压缩后再上传");
      return;
    }
    const status = $("upload-status");
    status.textContent = state.demoMode
      ? `正在校验并识别「${file.name}」…`
      : `正在通过多模态模型提取「${file.name}」…`;
    status.classList.remove("hidden", "is-error");

    const formData = new FormData();
    formData.append("file", file);
    formData.append("demo_mode", state.demoMode ? "true" : "false");

    try {
      const resp = await fetch("/api/quote/parse", { method: "POST", body: formData });
      const parsed = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const msg = parsed.detail || "图片格式或大小不符合要求，请更换清晰图片或改用手动录入";
        status.textContent = msg;
        status.classList.add("is-error");
        status.classList.remove("hidden");
        showToast(msg);
        return;
      }
      status.classList.add("hidden");
      status.classList.remove("is-error");
      state.chatHistory = [];
      state.sim = null;
      state.activeScenario = "";
      state.isDemoCase = parsed.mode === "demo";
      state.activePresetId = parsed.suggested_preset_id || null;
      updateActivePresetButtons();
      updateDemoModeUI();
      applyParsedQuote(parsed, parsed.suggested_item || null, {
        hash: "#result",
        isDemo: parsed.mode === "demo",
      });
    } catch {
      status.classList.add("hidden");
      status.classList.remove("is-error");
      showToast("识别请求失败，已转为手动录入");
      startManualEntry($("quick-category").value);
    }
  }

  function applyParsedQuote(parsed, suggestedItem, { hash = "#result", isDemo = false } = {}) {
    state.currentRecordId = null;
    state.isDemoCase = Boolean(isDemo);
    state.rawImagePath = parsed.raw_image_path || "";
    state.parseWarning = parsed.warning || null;
    state.assessmentWarnings = [];
    state.declaredTotalAmount =
      parsed.total_amount !== null && parsed.total_amount !== undefined && Number.isFinite(Number(parsed.total_amount))
        ? Number(parsed.total_amount)
        : null;
    state.needsManualEntry = Boolean(parsed.needs_manual_entry);
    state.spokenSourceText = "";
    updateSpokenSourceBanner();

    const sItem = suggestedItem || parsed.suggested_item || null;
    const validCat = sItem && state.categories.includes(sItem.category) ? sItem.category : null;
    if (sItem) {
      const cat = validCat || state.item.category || "空调";
      state.item = {
        name: sItem.name || (validCat ? `家用${validCat}` : state.item.name || "家用电器"),
        category: cat,
        purchase_date: sItem.purchase_date || (isDemo ? yearsAgoISO(4) : state.item.purchase_date || yearsAgoISO(4)),
        purchase_price:
          sItem.purchase_price !== undefined && sItem.purchase_price !== null
            ? Number(sItem.purchase_price)
            : state.item.purchase_price || 3000,
        expected_life_years: Number(sItem.expected_life_years || state.defaultLifeYears[cat] || 10),
        repair_count: Number(sItem.repair_count || 0),
        brand_model: sItem.brand_model || "",
        warranty: sItem.warranty || "",
      };
      if (validCat && !isDemo) {
        showToast(`已自动识别品类：${validCat}`);
      }
    } else if (!state.item.purchase_date) {
      state.item.purchase_date = yearsAgoISO(4);
    }

    const items =
      Array.isArray(parsed.items) && parsed.items.length > 0
        ? parsed.items
        : [{ name: "", description: "", quantity: 1, unit: "次", unit_price: null, amount: null, confidence: 0.5, confirmed: false }];

    state.expandedBasisRows.clear();
    state.quoteItems = items.map((qi) => ({
      name: qi.name ?? "",
      description: qi.description ?? "",
      quantity: Number(qi.quantity || 1),
      unit: qi.unit || "次",
      unit_price: qi.unit_price === null || qi.unit_price === undefined ? "" : Number(qi.unit_price),
      amount: qi.amount === null || qi.amount === undefined ? "" : Number(qi.amount),
      confidence: qi.confidence === undefined ? 1.0 : Number(qi.confidence),
      confirmed: Boolean(qi.confirmed),
      lastEdited: qi.amount !== null && qi.amount !== undefined ? "amount" : "unit_price",
    }));

    syncItemFormFromState();
    updateImagePreviewUI();
    updateWarningBannerUI();
    switchPage("result", hash);
    renderQuoteTable();
    triggerAssessment(false);
  }

  function startManualEntry(category) {
    const defaultLife = state.defaultLifeYears[category] || 10;
    const defaultNames = {
      空调: "客厅变频空调",
      洗衣机: "阳台滚筒洗衣机",
      热水器: "卫生间热水器",
      冰箱: "厨房风冷冰箱",
      油烟机: "厨房抽油烟机",
    };
    const defaultPrices = { 空调: 3500, 洗衣机: 2500, 热水器: 1800, 冰箱: 3200, 油烟机: 2200 };

    state.chatHistory = [];
    state.sim = null;
    state.activePresetId = null;
    state.activeScenario = "";
    state.isDemoCase = false;
    updateActivePresetButtons();
    updateDemoModeUI();
    state.currentRecordId = null;
    state.rawImagePath = "";
    state.parseWarning = null;
    state.assessmentWarnings = [];
    state.declaredTotalAmount = null;
    state.needsManualEntry = false;
    state.spokenSourceText = "";
    updateSpokenSourceBanner();
    state.item = {
      name: defaultNames[category] || "家用电器",
      category,
      purchase_date: yearsAgoISO(4),
      purchase_price: defaultPrices[category] || 2500,
      expected_life_years: defaultLife,
      repair_count: 0,
      brand_model: "",
      warranty: "",
    };
    state.expandedBasisRows.clear();
    state.quoteItems = [
      {
        name: "上门费",
        description: "",
        quantity: 1,
        unit: "次",
        unit_price: 100,
        amount: 100,
        confidence: 1.0,
        confirmed: true,
        lastEdited: "unit_price",
      },
    ];

    syncItemFormFromState();
    updateImagePreviewUI();
    updateWarningBannerUI();
    switchPage("result", "#result");
    renderQuoteTable();
    triggerAssessment(false);
  }

  // ==================== 表单同步与表格渲染 ====================

  function estimateAgeYearsFromDate(isoDate) {
    if (!isoDate) return null;
    const dt = new Date(`${isoDate}T00:00:00`);
    if (Number.isNaN(dt.getTime())) return null;
    const days = Math.max(0, (Date.now() - dt.getTime()) / 86400000);
    return Math.round((days / 365.25) * 10) / 10;
  }

  function syncQuickPickerHighlights(ageYears = null) {
    const price = Number(state.item.purchase_price);
    document.querySelectorAll("[data-set-price]").forEach((btn) => {
      btn.classList.toggle("active", Number.isFinite(price) && price > 0 && Number(btn.dataset.setPrice) === price);
    });

    const resolvedAge =
      ageYears !== null && Number.isFinite(ageYears) ? ageYears : estimateAgeYearsFromDate(state.item.purchase_date);

    const hint = $("age-picked-hint");
    if (resolvedAge !== null && Number.isFinite(resolvedAge)) {
      const rounded = Math.round(resolvedAge);
      if (hint) hint.textContent = `当前按约 ${resolvedAge} 年估算`;
      document.querySelectorAll("[data-set-age]").forEach((btn) => {
        const target = Number(btn.dataset.setAge);
        const match = target === 10 ? rounded >= 10 : Math.abs(resolvedAge - target) <= 0.4;
        btn.classList.toggle("active", match);
      });
    } else {
      if (hint) hint.textContent = "未填写（仅核对单项参考价）";
      document.querySelectorAll("[data-set-age]").forEach((btn) => btn.classList.remove("active"));
    }
  }

  function syncItemFormFromState() {
    $("item-category").value = state.item.category;
    $("item-name").value = state.item.name || "";
    $("item-price").value = state.item.purchase_price ?? "";
    $("item-date").value = state.item.purchase_date || "";
    $("item-life").value = state.item.expected_life_years ?? "";
    $("item-repairs").value = state.item.repair_count ?? 0;
    if ($("item-brand-model")) $("item-brand-model").value = state.item.brand_model || "";
    if ($("item-warranty")) $("item-warranty").value = state.item.warranty || "";
    syncQuickPickerHighlights();
  }

  function updateImagePreviewUI() {
    const toggleBtn = $("btn-toggle-image");
    const panel = $("raw-image-panel");
    const img = $("raw-image-preview");
    if (state.rawImagePath) {
      toggleBtn.classList.remove("hidden");
      img.src = state.rawImagePath;
      panel.classList.toggle("hidden", !state.needsManualEntry);
    } else {
      toggleBtn.classList.add("hidden");
      panel.classList.add("hidden");
      img.src = "";
    }
  }

  function updateWarningBannerUI() {
    const banner = $("parse-warning-banner");
    const msgs = [];
    if (state.parseWarning) msgs.push(state.parseWarning);
    if (state.assessmentWarnings.length) msgs.push(...state.assessmentWarnings);
    const unique = [...new Set(msgs)];
    if (unique.length > 0 || state.needsManualEntry) {
      $("parse-warning-text").textContent =
        unique.join(" ") || "检测到部分项目置信度偏低或金额为空，请核对高亮行并勾选确认。";
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
  }

  function isDiscountName(name) {
    return /优惠|减免|折扣|抵扣|立减|满减/.test(String(name || ""));
  }

  function findMatchedTermKey(name) {
    const n = String(name || "");
    if (!n) return null;
    return Object.keys(REPAIR_TERMS).find((k) => n.includes(k) || k.includes(n)) || null;
  }

  function buildRangeCellHtml(ev, amountVal, idx) {
    if (ev && ev.verdict === "discount") {
      return `<span class="tag tag-discount">整单优惠抵扣</span>`;
    }
    if (!ev || !ev.matched || !ev.ref_range) {
      return `<span class="tag tag-unknown">待核实</span>`;
    }
    const { low, high, matched_alias, basis, updated_at } = ev.ref_range;
    const amt = Number(amountVal || 0);
    const scaleMax = Math.max(high * 1.45, amt * 1.08, 1);
    const leftPct = Math.max(0, Math.min(96, (low / scaleMax) * 100));
    const widthPct = Math.max(8, Math.min(100 - leftPct, ((high - low) / scaleMax) * 100));
    const dotPct = Math.max(2, Math.min(98, (amt / scaleMax) * 100));
    const dotClass = ev.verdict === "suspicious" ? "is-suspicious" : "is-normal";
    const isExpanded = state.expandedBasisRows.has(idx);

    return `
      <div class="range-cell" title="${escapeHtml(basis)}（更新：${escapeHtml(updated_at)}）">
        <div class="range-numbers">
          <span class="range-span num">${formatMoney(low)}–${formatMoney(high)}</span>
          <span class="range-meta-right">
            <span class="range-alias">${escapeHtml(matched_alias)}</span>
            <button type="button" class="basis-toggle-btn" data-toggle-basis="${idx}" aria-expanded="${isExpanded ? "true" : "false"}">依据</button>
          </span>
        </div>
        <div class="range-meter" aria-hidden="true">
          <div class="range-band" style="left: ${leftPct.toFixed(1)}%; width: ${widthPct.toFixed(1)}%;"></div>
          ${amt > 0 ? `<div class="range-dot ${dotClass}" style="left: ${dotPct.toFixed(1)}%;"></div>` : ""}
        </div>
        <div class="range-basis-detail ${isExpanded ? "" : "hidden"}">
          ${escapeHtml(basis)}（更新：${escapeHtml(updated_at)} · 演示参考）
        </div>
      </div>
    `;
  }

  function buildVerdictCellHtml(qi, ev, idx) {
    const isMissing = qi.amount === "" || qi.amount === null || Number.isNaN(Number(qi.amount));
    const lowConf = Number(qi.confidence) < 0.7;
    const unconfirmed = lowConf && !qi.confirmed;
    let html = "";

    if (isMissing) {
      html += `<span class="tag tag-warning">待补录金额</span>`;
    } else if (ev && ev.verdict === "discount") {
      html += `<span class="tag tag-discount">抵扣整单</span>`;
    } else if (ev && ev.amount_mismatch) {
      html += `<span class="tag tag-warning">单价×量不符</span>`;
    } else if (unconfirmed) {
      html += `<span class="tag tag-warning">低置信待确认</span>`;
    } else if (ev) {
      if (ev.verdict === "suspicious") {
        html += `<span class="tag tag-replace num">偏高 +${formatMoney(ev.overpay)}</span>`;
      } else if (ev.verdict === "normal") {
        html += `<span class="tag tag-normal">${Number(qi.amount) === 0 ? "免费待核" : "区间正常"}</span>`;
      } else {
        html += `<span class="tag tag-unknown">待核实</span>`;
      }
    } else {
      html += `<span class="tag tag-neutral">待评估</span>`;
    }

    if (lowConf) {
      html += `
        <label class="confirm-check-inline">
          <input type="checkbox" data-confirm-idx="${idx}" ${qi.confirmed ? "checked" : ""} />
          <span>${qi.confirmed ? "已核对" : `核对(${Math.round(Number(qi.confidence) * 100)}%)`}</span>
        </label>
      `;
    }
    return `<div class="verdict-stack">${html}</div>`;
  }

  function renderQuoteTable() {
    const tbody = $("quote-items-tbody");
    tbody.innerHTML = "";
    const evaluatedList = state.assessment ? state.assessment.quote_items : [];

    state.quoteItems.forEach((qi, idx) => {
      const ev = evaluatedList[idx] || null;
      const isMissing = qi.amount === "" || qi.amount === null || Number.isNaN(Number(qi.amount));
      const isDiscount = isDiscountName(qi.name) || (ev && ev.verdict === "discount");
      const isLowConf = (Number(qi.confidence) < 0.7 && !qi.confirmed) || isMissing;
      const isSuspicious = ev && ev.verdict === "suspicious";
      const termKey = findMatchedTermKey(qi.name);
      const unitList = [...new Set([...UNIT_OPTIONS, qi.unit].filter(Boolean))];

      const tr = document.createElement("tr");
      if (isDiscount) tr.classList.add("row-discount");
      else if (isSuspicious) tr.classList.add("row-suspicious");
      else if (isLowConf) tr.classList.add("row-low-conf");

      tr.innerHTML = `
        <td data-col="name">
          <div class="name-cell-wrap">
            <input type="text" class="cell-input" aria-label="收费项目名称" data-field="name" data-idx="${idx}" value="${escapeHtml(qi.name)}" placeholder="输入项目名…" autocomplete="off" />
            ${termKey ? `<button type="button" class="term-help-btn" data-term-name="${escapeHtml(qi.name)}" title="查看「${escapeHtml(termKey)}」大白话解释">?</button>` : ""}
          </div>
        </td>
        <td data-col="desc">
          <input type="text" class="cell-input" aria-label="备注说明" data-field="description" data-idx="${idx}" value="${escapeHtml(qi.description)}" placeholder="可选备注…" autocomplete="off" />
        </td>
        <td data-col="qty">
          <div class="qty-unit-wrap">
            <div class="qty-stepper">
              <button type="button" class="qty-step-btn" data-qty-idx="${idx}" data-qty-delta="-1" aria-label="减少数量">−</button>
              <input type="number" class="cell-input is-num" aria-label="数量" min="0.5" step="0.5" inputmode="decimal" data-field="quantity" data-idx="${idx}" value="${qi.quantity}" autocomplete="off" />
              <button type="button" class="qty-step-btn" data-qty-idx="${idx}" data-qty-delta="1" aria-label="增加数量">+</button>
            </div>
            <select class="unit-mini-select" aria-label="计价单位" data-field="unit" data-idx="${idx}">
              ${unitList.map((u) => `<option value="${escapeHtml(u)}" ${u === (qi.unit || "次") ? "selected" : ""}>${escapeHtml(u)}</option>`).join("")}
            </select>
          </div>
        </td>
        <td data-col="unit">
          <input type="number" class="cell-input is-num ${isMissing ? "is-missing" : ""}" aria-label="单价" min="0" step="10" inputmode="decimal" data-field="unit_price" data-idx="${idx}" value="${qi.unit_price}" placeholder="${isDiscount ? "—" : "待填"}" ${isDiscount ? "disabled" : ""} autocomplete="off" />
        </td>
        <td data-col="amount">
          <input type="number" class="cell-input is-num ${isMissing ? "is-missing" : ""}" aria-label="金额" ${isDiscount ? "" : 'min="0"'} step="10" inputmode="decimal" data-field="amount" data-idx="${idx}" value="${qi.amount}" placeholder="待补录" autocomplete="off" />
        </td>
        <td data-col="range">${buildRangeCellHtml(ev, qi.amount, idx)}</td>
        <td data-col="verdict">${buildVerdictCellHtml(qi, ev, idx)}</td>
        <td data-col="remove">
          <button type="button" class="btn-icon" data-remove-idx="${idx}" aria-label="删除「${escapeHtml(qi.name || "此报价项")}」">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </td>
      `;
      tbody.appendChild(tr);
    });

    bindQuoteTableEvents(tbody);
  }

  function bindQuoteTableEvents(tbody) {
    tbody.querySelectorAll("input:not([type='checkbox'])").forEach((input) => {
      input.addEventListener("input", handleQuoteCellInput);
    });
    tbody.querySelectorAll("select[data-field='unit']").forEach((sel) => {
      sel.addEventListener("change", (e) => {
        const idx = Number(e.target.dataset.idx);
        if (!state.quoteItems[idx]) return;
        state.quoteItems[idx].unit = e.target.value;
        scheduleRecalculation();
      });
    });
    tbody.querySelectorAll("[data-confirm-idx]").forEach((cb) => {
      cb.addEventListener("change", (e) => {
        const idx = Number(e.target.dataset.confirmIdx);
        if (!state.quoteItems[idx]) return;
        state.quoteItems[idx].confirmed = e.target.checked;
        scheduleRecalculation();
      });
    });
    tbody.querySelectorAll("[data-term-name]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        openGlossaryModal(e.currentTarget.dataset.termName);
      });
    });
    tbody.querySelectorAll("[data-qty-delta]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const idx = Number(e.currentTarget.dataset.qtyIdx);
        const delta = Number(e.currentTarget.dataset.qtyDelta);
        const row = state.quoteItems[idx];
        if (!row) return;
        const nextQty = Math.max(0.5, Math.round((Number(row.quantity || 1) + delta) * 10) / 10);
        applyQuantityChange(idx, nextQty);
      });
    });
    tbody.querySelectorAll("[data-remove-idx]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const idx = Number(e.currentTarget.dataset.removeIdx);
        if (state.quoteItems.length <= 1) {
          showToast("至少保留一项报价明细");
          return;
        }
        state.quoteItems.splice(idx, 1);
        state.declaredTotalAmount = null;
        state.expandedBasisRows.clear();
        renderQuoteTable();
        scheduleRecalculation();
      });
    });
    bindBasisToggleButtons(tbody);
  }

  function bindBasisToggleButtons(scopeEl) {
    scopeEl.querySelectorAll("[data-toggle-basis]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const idx = Number(e.currentTarget.dataset.toggleBasis);
        const cell = e.currentTarget.closest(".range-cell");
        const detail = cell ? cell.querySelector(".range-basis-detail") : null;
        if (!detail) return;
        const willOpen = detail.classList.contains("hidden");
        detail.classList.toggle("hidden", !willOpen);
        e.currentTarget.setAttribute("aria-expanded", willOpen ? "true" : "false");
        if (willOpen) state.expandedBasisRows.add(idx);
        else state.expandedBasisRows.delete(idx);
      });
    });
  }

  function applyQuantityChange(idx, nextQty) {
    const row = state.quoteItems[idx];
    if (!row) return;
    state.declaredTotalAmount = null;
    row.quantity = Number.isFinite(nextQty) && nextQty > 0 ? nextQty : 1;
    const qtyInput = document.querySelector(`input[data-field="quantity"][data-idx="${idx}"]`);
    if (qtyInput && Number(qtyInput.value) !== row.quantity) {
      qtyInput.value = row.quantity;
    }

    if (!isDiscountName(row.name)) {
      if (row.lastEdited === "amount" && row.amount !== "" && Number.isFinite(Number(row.amount))) {
        row.unit_price = Number((Number(row.amount) / row.quantity).toFixed(2));
        const unitInput = document.querySelector(`input[data-field="unit_price"][data-idx="${idx}"]`);
        if (unitInput) unitInput.value = row.unit_price;
      } else if (row.unit_price !== "" && Number.isFinite(Number(row.unit_price))) {
        row.amount = Number((row.quantity * Number(row.unit_price)).toFixed(2));
        const amtInput = document.querySelector(`input[data-field="amount"][data-idx="${idx}"]`);
        if (amtInput) amtInput.value = row.amount;
      }
    }
    scheduleRecalculation();
  }

  function handleQuoteCellInput(e) {
    const idx = Number(e.target.dataset.idx);
    const field = e.target.dataset.field;
    const val = e.target.value;
    const row = state.quoteItems[idx];
    if (!row) return;

    if (field === "name" || field === "description") {
      row[field] = val;
      if (field === "name") {
        e.target.classList.remove("input-error");
        if (isDiscountName(val) && row.amount !== "" && Number(row.amount) > 0) {
          row.amount = -Math.abs(Number(row.amount));
          row.unit_price = "";
        }
      }
    } else if (field === "quantity") {
      const q = parseFloat(val);
      applyQuantityChange(idx, Number.isFinite(q) && q > 0 ? q : 1);
      return;
    } else if (field === "unit_price") {
      state.declaredTotalAmount = null;
      row.lastEdited = "unit_price";
      row.unit_price = val === "" ? "" : parseFloat(val);
      if (val !== "" && Number.isFinite(Number(val))) {
        row.amount = Number((Number(row.quantity || 1) * Number(val)).toFixed(2));
        row.confidence = 1.0;
        row.confirmed = true;
        const amtInput = document.querySelector(`input[data-field="amount"][data-idx="${idx}"]`);
        if (amtInput) {
          amtInput.value = row.amount;
          amtInput.classList.remove("is-missing");
        }
        e.target.classList.remove("is-missing");
      }
    } else if (field === "amount") {
      state.declaredTotalAmount = null;
      row.lastEdited = "amount";
      row.amount = val === "" ? "" : parseFloat(val);
      if (val !== "" && Number.isFinite(Number(val))) {
        row.confidence = 1.0;
        row.confirmed = true;
        if (!isDiscountName(row.name)) {
          const qty = Number(row.quantity || 1);
          row.unit_price = qty > 0 && Number(val) >= 0 ? Number((Number(val) / qty).toFixed(2)) : "";
          const unitInput = document.querySelector(`input[data-field="unit_price"][data-idx="${idx}"]`);
          if (unitInput) {
            unitInput.value = row.unit_price;
            unitInput.classList.remove("is-missing");
          }
        }
        e.target.classList.remove("is-missing");
      }
    }

    scheduleRecalculation();
  }

  function updateValidationState(issues) {
    const banner = $("input-validation-banner");
    const textEl = $("input-validation-text");
    const decisionCard = $("decision-section");
    const stalePill = $("verdict-stale-pill");

    const hasAnyName = state.quoteItems.some((qi) => String(qi.name || "").trim().length > 0);
    document.querySelectorAll('#quote-items-tbody input[data-field="name"]').forEach((inp) => {
      inp.classList.toggle("input-error", !hasAnyName);
    });

    if (issues.length > 0) {
      textEl.textContent = issues.join("；") + "。补全后将立即重算。";
      banner.classList.remove("hidden");
      decisionCard.classList.add("is-stale");
      stalePill.classList.remove("hidden");
      return false;
    }

    banner.classList.add("hidden");
    decisionCard.classList.remove("is-stale");
    stalePill.classList.add("hidden");
    return true;
  }

  function scheduleRecalculation() {
    clearTimeout(state.recalcTimer);
    state.recalcTimer = setTimeout(() => triggerAssessment(false), 220);
  }

  async function triggerAssessment(saveRecord = false) {
    const validItems = state.quoteItems
      .filter((qi) => String(qi.name || "").trim().length > 0)
      .map((qi) => {
        const name = String(qi.name).trim();
        const isDisc = isDiscountName(name);
        let amount = qi.amount === "" || qi.amount === null || Number.isNaN(Number(qi.amount)) ? null : Number(qi.amount);
        if (isDisc && amount !== null) amount = -Math.abs(amount);
        const unitPrice =
          isDisc || qi.unit_price === "" || qi.unit_price === null || Number.isNaN(Number(qi.unit_price))
            ? null
            : Math.max(0, Number(qi.unit_price));
        return {
          name,
          description: String(qi.description || "").trim(),
          quantity: Number(qi.quantity) > 0 ? Number(qi.quantity) : 1,
          unit: String(qi.unit || "次").slice(0, 8),
          unit_price: unitPrice,
          amount,
          confidence: Number.isFinite(Number(qi.confidence)) ? Number(qi.confidence) : 1.0,
          confirmed: Boolean(qi.confirmed),
        };
      });

    const issues = [];
    if (validItems.length === 0) issues.push("请至少填写一项「收费项目名称」");
    const badNeg = validItems.find((qi) => qi.amount !== null && qi.amount < 0 && !isDiscountName(qi.name));
    if (badNeg) issues.push(`「${badNeg.name}」为负金额，请将名称改为含「优惠/减免」或改为正数`);

    if (!updateValidationState(issues)) {
      return;
    }

    const rawPrice = state.item.purchase_price;
    const purchasePrice =
      rawPrice !== "" && rawPrice !== null && Number.isFinite(Number(rawPrice)) && Number(rawPrice) > 0
        ? Number(rawPrice)
        : null;
    const rawLife = state.item.expected_life_years;
    const expectedLife =
      rawLife !== "" && rawLife !== null && Number.isFinite(Number(rawLife)) && Number(rawLife) > 0
        ? Number(rawLife)
        : null;

    const payload = {
      item: {
        name: String(state.item.name || state.item.category || "家用电器").trim() || "家用电器",
        category: state.item.category,
        purchase_date: state.item.purchase_date || null,
        purchase_price: purchasePrice,
        expected_life_years: expectedLife,
        repair_count: Math.max(0, parseInt(state.item.repair_count || 0, 10) || 0),
        brand_model: String(state.item.brand_model || "").trim(),
        warranty: String(state.item.warranty || "").trim(),
      },
      quote_items: validItems,
      total_amount: state.declaredTotalAmount,
      raw_image_path: state.rawImagePath,
      demo: state.isDemoCase,
      save_record: Boolean(saveRecord && !state.isDemoCase),
      record_id: saveRecord && !state.isDemoCase ? state.currentRecordId : null,
    };

    const reqId = ++state.assessSerial;
    try {
      const resp = await fetch("/api/assess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        showToast(typeof err.detail === "string" ? err.detail : "核价计算失败，请检查输入");
        return;
      }
      const data = await resp.json();
      if (reqId !== state.assessSerial) return;
      state.assessment = data;
      state.assessmentWarnings = data.warnings || [];
      updateWarningBannerUI();
      if (data.record_id) {
        state.currentRecordId = data.record_id;
        syncUrlState(`#record/${data.record_id}`);
        if (saveRecord) showToast(`已保存为记录 #${data.record_id}`);
      } else if (saveRecord && data.needs_manual_review) {
        showToast("当前还有待补齐或待确认项，核对完成后才能保存");
      }
      renderAssessment(data);
      refreshQuoteTableVerdicts(data);
    } catch {
      showToast("评估计算失败，请检查本地服务是否运行");
    }
  }

  function refreshQuoteTableVerdicts(data) {
    const tbody = $("quote-items-tbody");
    const rows = tbody.querySelectorAll("tr");
    const evaluatedList = data.quote_items || [];

    rows.forEach((tr, idx) => {
      const qi = state.quoteItems[idx];
      const ev = evaluatedList[idx];
      if (!qi || !ev) return;

      const isMissing = qi.amount === "" || qi.amount === null || Number.isNaN(Number(qi.amount));
      const isDiscount = ev.verdict === "discount";
      const isLowConf = (Number(qi.confidence) < 0.7 && !qi.confirmed) || isMissing;

      tr.classList.toggle("row-discount", isDiscount);
      tr.classList.toggle("row-suspicious", !isDiscount && ev.verdict === "suspicious");
      tr.classList.toggle("row-low-conf", !isDiscount && ev.verdict !== "suspicious" && isLowConf);

      const cells = tr.querySelectorAll("td");
      if (cells.length >= 7) {
        cells[5].innerHTML = buildRangeCellHtml(ev, qi.amount, idx);
        cells[6].innerHTML = buildVerdictCellHtml(qi, ev, idx);
      }
    });
    bindBasisToggleButtons(tbody);
    tbody.querySelectorAll("[data-confirm-idx]").forEach((cb) => {
      cb.addEventListener("change", (e) => {
        const idx = Number(e.target.dataset.confirmIdx);
        if (!state.quoteItems[idx]) return;
        state.quoteItems[idx].confirmed = e.target.checked;
        scheduleRecalculation();
      });
    });
  }

  // ==================== 评估结果与风险渲染 ====================

  function renderRisksSection(data) {
    const section = $("risks-section");
    const list = $("risks-list");
    const badge = $("risks-count-badge");
    const risks = Array.isArray(data.risks) ? data.risks : [];

    if (!risks.length) {
      section.classList.add("hidden");
      list.innerHTML = "";
      return;
    }

    section.classList.remove("hidden");
    badge.textContent = `${risks.length} 条提醒`;
    list.innerHTML = risks
      .map((r, idx) => {
        const names = (r.names || []).filter(Boolean).join("、") || data.item.category;
        const amtPart = r.amount !== null && r.amount !== undefined ? ` · ${formatMoney(r.amount)}` : "";
        const levelCls = r.level === "high" ? "level-high" : r.level === "unknown" ? "level-unknown" : "level-check";
        return `
          <article class="risk-card ${levelCls}">
            <div class="risk-card-body">
              <div class="risk-card-meta num">${escapeHtml(names)}${amtPart}</div>
              <h3 class="risk-card-title">${escapeHtml(r.label)}</h3>
              <p class="risk-card-ask">建议问法：${escapeHtml(r.ask)}</p>
            </div>
            <button type="button" class="btn btn-outline btn-xs" data-ask-risk="${idx}">去问师傅</button>
          </article>
        `;
      })
      .join("");

    list.querySelectorAll("[data-ask-risk]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const r = risks[Number(e.currentTarget.dataset.askRisk)];
        if (r) openChatModal(r.ask);
      });
    });
  }

  function renderAssessment(data) {
    const { decision, depreciation, replace_reference, coverage, quote_items } = data;
    const isPending = decision.suggestion === "pending" || !depreciation;

    // 顶栏保存状态与显式保存按钮
    const saveBadge = $("save-status-badge");
    const saveBtn = $("btn-save-record");
    if (state.isDemoCase) {
      saveBadge.textContent = "模拟场景（不写入历史）";
      saveBadge.classList.remove("saved");
      saveBtn.classList.add("hidden");
    } else if (data.record_id) {
      saveBadge.textContent = `已保存记录 #${data.record_id}`;
      saveBadge.classList.add("saved");
      saveBtn.textContent = "更新记录";
      saveBtn.classList.toggle("hidden", Boolean(data.needs_manual_review));
    } else {
      saveBadge.textContent = data.needs_manual_review ? "待核对后可保存" : "实时核价 · 未保存";
      saveBadge.classList.remove("saved");
      saveBtn.textContent = "保存记录";
      saveBtn.classList.toggle("hidden", Boolean(data.needs_manual_review));
    }

    updateRentContextBanner();

    // 报价汇总 + 核价覆盖率
    $("quote-total-display").textContent = formatMoney(decision.total_quote_amount);
    $("quote-overpay-display").textContent = formatMoney(decision.estimated_overpay, "¥0");
    $("overpay-summary-box").classList.toggle("has-overpay", decision.estimated_overpay > 0);

    const covEl = $("coverage-summary-text");
    if (covEl && coverage && typeof coverage.count === "number") {
      const moneyPart = coverage.money !== null && coverage.money !== undefined && coverage.matched > 0
        ? `（覆盖 ${coverage.money}% 收费金额）`
        : "";
      const unm = coverage.count - coverage.matched;
      const tail = unm > 0 ? `；其余 ${unm} 项标为「待核实」，不编造参考区间。` : "；各项均已匹配本地参考价。";
      covEl.textContent = `已核价 ${coverage.matched} / ${coverage.count} 项${moneyPart}${tail}`;
    }
    const discEl = $("discount-note-text");
    const hasDiscount = (quote_items || []).some((q) => q.verdict === "discount");
    if (discEl) {
      discEl.textContent = "注：折前超参考上限按优惠前单项计算，优惠项仅抵扣整单实付。";
      discEl.classList.toggle("hidden", !hasDiscount);
    }

    // 收费疑点卡片
    renderRisksSection(data);

    // 残值卡（兼容 depreciation 为 null）
    if (depreciation) {
      $("dep-age").textContent = `${depreciation.age_years} 年`;
      $("dep-residual").textContent = formatMoney(depreciation.residual_value);
      $("dep-remaining").textContent = `${depreciation.remaining_years} 年`;
      syncQuickPickerHighlights(depreciation.age_years);
      const lifePct = Math.min(100, Math.round((depreciation.age_years / depreciation.expected_life_years) * 100));
      $("dep-bar-fill").style.width = `${lifePct}%`;
      $("dep-bar-text").textContent = `${depreciation.age_years} / ${depreciation.expected_life_years} 年`;
    } else {
      $("dep-age").textContent = "待填写";
      $("dep-residual").textContent = "待补资料";
      $("dep-remaining").textContent = "--";
      syncQuickPickerHighlights(null);
      $("dep-bar-fill").style.width = "0%";
      $("dep-bar-text").textContent = "补填年限与买价后估算";
    }

    // 结论卡
    const card = $("decision-section");
    card.classList.remove("tone-replace", "tone-negotiate", "tone-repair", "tone-pending");
    card.classList.add(`tone-${decision.suggestion}`);

    $("decision-label").textContent = decision.suggestion_label;
    $("decision-rule-id").textContent = decision.rule_id === "WAIT" ? "待确认" : `规则 ${decision.rule_id}`;
    $("decision-percent").textContent = isPending ? "--" : `${decision.repair_to_residual_percent}%`;
    $("decision-reason").textContent = decision.reason;

    const historyWarnBox = $("repair-history-warning");
    const multiRepairRisk = (data.risks || []).find((r) => String(r.label || "").includes("多次维修"));
    if (multiRepairRisk || Number(data.item.repair_count || 0) >= 2) {
      $("repair-history-warning-text").textContent =
        `该设备已有 ${data.item.repair_count || 2} 次维修记录，建议先核实是否同一原因返修及能否免收重复费用。`;
      historyWarnBox.classList.remove("hidden");
    } else {
      historyWarnBox.classList.add("hidden");
    }

    $("kpi-quote").textContent = formatMoney(decision.total_quote_amount);
    $("kpi-residual").textContent = depreciation ? formatMoney(depreciation.residual_value) : "待补资料";
    $("kpi-percent").textContent = isPending ? "--" : `${decision.repair_to_residual_percent}%`;
    $("kpi-overpay").textContent = formatMoney(decision.estimated_overpay, "¥0");
    $("kpi-overpay-card").classList.toggle("has-overpay", decision.estimated_overpay > 0);

    // 手机端底部悬浮栏
    const msb = $("mobile-sticky-bar");
    msb.classList.remove("tone-replace", "tone-negotiate", "tone-repair", "tone-pending");
    msb.classList.add(`tone-${decision.suggestion}`);
    $("msb-verdict").textContent = decision.suggestion_label;
    $("msb-ratio").textContent = isPending ? "待核" : `${decision.repair_to_residual_percent}%`;
    const overpayPart = decision.estimated_overpay > 0 ? ` · 超标 ${formatMoney(decision.estimated_overpay)}` : "";
    $("msb-sub").textContent = `报价 ${formatMoney(decision.total_quote_amount)} · 残值 ${depreciation ? formatMoney(depreciation.residual_value) : "待补"}${overpayPart}`;

    // 标尺指针
    const clampedPct = isPending ? 0 : Math.max(0, Math.min(100, decision.repair_to_residual_percent));
    $("gauge-marker").style.left = `${clampedPct}%`;
    $("gauge-marker-label").textContent = isPending ? "待核" : `${decision.repair_to_residual_percent}%`;

    const refBar = $("replace-ref-bar");
    if (replace_reference && depreciation && decision.annual_replace_cost_low !== null) {
      refBar.innerHTML = `
        <strong>换新成本参考：</strong>${escapeHtml(replace_reference.note)}
        <strong class="num">${formatMoney(replace_reference.low)}–${formatMoney(replace_reference.high)}</strong>，
        按预期寿命 <span class="num">${depreciation.expected_life_years}</span> 年折算，换新年均约
        <strong class="num">${formatMoney(decision.annual_replace_cost_low)}–${formatMoney(decision.annual_replace_cost_high)} / 年</strong>。
      `;
      refBar.classList.remove("hidden");
    } else if (replace_reference) {
      refBar.innerHTML = `<strong>同品类新机参考：</strong>${escapeHtml(replace_reference.note)} <strong class="num">${formatMoney(replace_reference.low)}–${formatMoney(replace_reference.high)}</strong>。`;
      refBar.classList.remove("hidden");
    } else {
      refBar.classList.add("hidden");
    }

    renderVerdictBasisDetails(data);
    renderElderHero(data);
    syncFeedbackItemSuggestions(data);

    // 话术区
    const abnormalList = $("abnormal-scripts-list");
    abnormalList.innerHTML = "";
    const abnormalScripts = data.abnormal_item_scripts || [];
    if (abnormalScripts.length === 0) {
      abnormalList.innerHTML = `<li class="dialogue-card"><span>当前没有超出参考上限或风险提示项目，可结合下方常规问题与师傅确认细节。</span></li>`;
    } else {
      abnormalScripts.forEach((text) => abnormalList.appendChild(createDialogueCard(text, true)));
    }

    const conclusionList = $("conclusion-scripts-list");
    conclusionList.innerHTML = "";
    const conclusionScripts = (data.negotiate_questions || []).slice(abnormalScripts.length);
    conclusionScripts.forEach((text) => conclusionList.appendChild(createDialogueCard(text, false)));

    // 验收清单（按记录 ID 持久化勾选状态）
    $("checklist-title").textContent = `${data.item.category}现场验收清单`;
    const checklistEl = $("acceptance-checklist");
    checklistEl.innerHTML = "";
    const checklist = data.acceptance_checklist || [];
    const savedChecks = loadSavedChecklist(data.record_id);
    checklist.forEach((itemText, idx) => {
      const isChecked = Boolean(savedChecks[idx]);
      const li = document.createElement("li");
      if (isChecked) li.classList.add("checked");
      li.innerHTML = `
        <label>
          <input type="checkbox" data-check-idx="${idx}" ${isChecked ? "checked" : ""} />
          <span>${escapeHtml(itemText)}</span>
        </label>
      `;
      const cb = li.querySelector("input");
      cb.addEventListener("change", () => {
        li.classList.toggle("checked", cb.checked);
        updateChecklistProgress();
        saveChecklistState(data.record_id);
      });
      checklistEl.appendChild(li);
    });
    updateChecklistProgress();
  }

  function loadSavedChecklist(recordId) {
    if (!recordId) return [];
    try {
      const raw = localStorage.getItem(`xiuchacha_checks_${recordId}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveChecklistState(recordId) {
    if (!recordId) return;
    const boxes = Array.from($("acceptance-checklist").querySelectorAll("input[type='checkbox']")).map((b) => b.checked);
    try {
      localStorage.setItem(`xiuchacha_checks_${recordId}`, JSON.stringify(boxes));
    } catch {
      // ignore
    }
  }

  function renderVerdictBasisDetails(data) {
    const body = $("verdict-basis-body");
    if (!body) return;
    const { decision, depreciation, quote_items } = data;
    const rules = [
      { id: "R1", text: "R1：报价 ≥ 残值 60% → 建议换新" },
      { id: "R2", text: "R2：剩余寿命 < 2 年且报价 > 残值 30% → 建议换新" },
      { id: "R3", text: "R3：报价 ≤ 残值 30% 且剩余寿命 ≥ 2 年 → 建议修" },
      { id: "R4", text: "R4：其余区间 → 先砍价再修（压到残值 30% 内）" },
    ];
    const matchedItems = (quote_items || []).filter((qi) => qi.matched && qi.ref_range);
    const sourcesHtml = matchedItems.length
      ? `<ul class="basis-sources-list">${matchedItems
          .map(
            (qi) =>
              `<li><strong>${escapeHtml(qi.name)}</strong>（参考 ${formatMoney(qi.ref_range.low)}–${formatMoney(
                qi.ref_range.high
              )}）：${escapeHtml(qi.ref_range.basis)}（更新：${escapeHtml(qi.ref_range.updated_at)}）</li>`
          )
          .join("")}</ul>`
      : `<div>当前未命中本地参考价条目，所有未收录项目均按「待核实」处理，不编造区间。</div>`;

    const depHtml = depreciation
      ? `<div class="num">当前估算残值 = ${formatMoney(depreciation.purchase_price)} × max(0.1, 1 − ${depreciation.age_years} ÷ ${depreciation.expected_life_years}) = <strong>${formatMoney(depreciation.residual_value)}</strong>（剩余预期寿命 ${depreciation.remaining_years} 年）</div>`
      : `<div>补充购买日期和原价后，按直线折旧公式计算当前估算残值。</div>`;

    body.innerHTML = `
      <div>
        <div class="basis-block-title">1. 直线折旧计算与行业寿命标准</div>
        ${depHtml}
        <div>默认预期寿命参考中国家用电器协会《家用电器安全使用年限》团体标准。</div>
      </div>
      <div>
        <div class="basis-block-title">2. 四条固定决策规则（当前状态：${escapeHtml(decision.rule_id)}）</div>
        <div class="basis-rules-grid">
          ${rules
            .map(
              (r) =>
                `<div class="basis-rule-pill ${r.id === decision.rule_id ? "is-active" : ""}">${escapeHtml(r.text)}</div>`
            )
            .join("")}
        </div>
      </div>
      <div>
        <div class="basis-block-title">3. 本次命中的参考价出处（演示参考）</div>
        ${sourcesHtml}
      </div>
    `;
  }

  // ==================== V2 模块 A：独立修换试算器 (/api/simulate) ====================

  function openSimModal() {
    if (!state.assessment) {
      showToast("请先完成一次核价");
      return;
    }
    const { decision, depreciation, replace_reference } = state.assessment;
    if (state.assessment.needs_manual_review || !depreciation || decision.total_quote_amount === null) {
      showToast("请先补齐报价金额、使用年限和买价后再试算");
      return;
    }
    const rr = replace_reference || { low: 2000, high: 4000 };
    if (!state.sim) {
      state.sim = {
        repair: Number(decision.total_quote_amount),
        age: Number(depreciation.age_years),
        years: Math.max(1, Number(depreciation.remaining_years || 1)),
        new: Math.round((rr.low + rr.high) / 2),
        recovery: 0,
        subsidy: 0,
        life: Number(depreciation.expected_life_years || 10),
      };
    }
    renderSimControls();
    $("sim-modal").classList.remove("hidden");
    runSimulation();
  }

  function closeSimModal() {
    $("sim-modal").classList.add("hidden");
  }

  function renderSimControls() {
    const s = state.sim;
    const controls = [
      { key: "repair", label: "维修报价（元）", max: Math.max(2000, Math.round(s.repair * 2)), min: 0, step: 10 },
      { key: "age", label: "已使用年数", max: 30, min: 0, step: 0.5 },
      { key: "years", label: "修后预计再用（年）", max: 15, min: 0.5, step: 0.5 },
      { key: "new", label: "同类新机价（元）", max: 10000, min: 100, step: 50 },
      { key: "recovery", label: "旧机回收抵扣（元）", max: 3000, min: 0, step: 50 },
      { key: "subsidy", label: "换新实际补贴（元）", max: 2000, min: 0, step: 50 },
      { key: "life", label: "新机预期寿命（年）", max: 0, min: 1, step: 0.5 },
    ];
    const grid = $("sim-controls-grid");
    grid.innerHTML = controls
      .map(
        (c) => `
        <div class="sim-control-item">
          <label for="sim-num-${c.key}">${c.label}</label>
          <input type="number" id="sim-num-${c.key}" data-sim-num="${c.key}" value="${s[c.key]}" min="${c.min}" step="${c.step}" inputmode="decimal" />
          ${
            c.max > 0
              ? `<input type="range" id="sim-rng-${c.key}" data-sim-rng="${c.key}" value="${s[c.key]}" min="${c.min}" max="${c.max}" step="${c.step}" aria-label="调整${c.label}" />`
              : ""
          }
        </div>
      `
      )
      .join("");

    grid.querySelectorAll("[data-sim-num], [data-sim-rng]").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const key = e.target.dataset.simNum || e.target.dataset.simRng;
        const val = parseFloat(e.target.value);
        if (!Number.isFinite(val) || val < 0) return;
        state.sim[key] = val;
        if (e.target.dataset.simNum && $(`sim-rng-${key}`)) $(`sim-rng-${key}`).value = val;
        if (e.target.dataset.simRng && $(`sim-num-${key}`)) $(`sim-num-${key}`).value = val;
        runSimulation();
      });
    });
  }

  async function runSimulation() {
    const box = $("sim-result-box");
    const reqId = ++state.simSerial;
    const s = state.sim;
    if (!s || !state.assessment || !state.assessment.depreciation) return;

    try {
      const dep = state.assessment.depreciation;
      const purchaseDate =
        Math.abs(s.age - dep.age_years) < 0.05 ? state.assessment.item.purchase_date : yearsAgoISO(s.age);
      const resp = await fetch("/api/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item: {
            ...state.assessment.item,
            purchase_date: purchaseDate,
          },
          repair: s.repair,
          years: Math.max(0.1, s.years),
          new: Math.max(1, s.new),
          recovery: s.recovery,
          subsidy: s.subsidy,
          life: Math.max(0.5, s.life),
        }),
      });
      const res = await resp.json();
      if (reqId !== state.simSerial) return;
      if (!resp.ok) {
        box.textContent = res.detail || "请检查输入参数（回收与补贴合计不可超过新机价）";
        return;
      }

      const d = res.decision;
      const maxBar = Math.max(1, res.repair, res.replace);
      const diff = res.repair - res.replace;
      const cheaperText =
        Math.abs(diff) < 0.01
          ? "两种方案年均花费基本持平"
          : `${diff < 0 ? "维修" : "换新"}每年少花 ${formatMoney(Math.abs(diff))}`;
      const conflict = (diff > 0 && d.suggestion === "repair") || (diff < 0 && d.suggestion === "replace");
      const balanceText =
        res.balance !== null && res.balance > 0
          ? `修好后再用约 <strong class="num">${res.balance}</strong> 年，年均花费就与换新打平。`
          : "";

      box.innerHTML = `
        <div class="sim-verdict-row">
          <strong class="sim-verdict-title tone-${escapeHtml(d.suggestion)}">${escapeHtml(d.suggestion_label)}（规则 ${escapeHtml(d.rule_id)}）</strong>
          <span class="num">残值 ${formatMoney(res.dep.residual_value)} · 占比 ${d.repair_to_residual_percent}%</span>
        </div>
        <div class="sim-bars">
          <div class="sim-bar-row">
            <span>维修 / 年</span>
            <div class="sim-bar-track"><div class="sim-bar-fill is-repair" style="width:${Math.min(100, (res.repair / maxBar) * 100).toFixed(1)}%"></div></div>
            <strong class="num">${formatMoney(res.repair)}</strong>
          </div>
          <div class="sim-bar-row">
            <span>换新 / 年</span>
            <div class="sim-bar-track"><div class="sim-bar-fill is-replace" style="width:${Math.min(100, (res.replace / maxBar) * 100).toFixed(1)}%"></div></div>
            <strong class="num">${formatMoney(res.replace)}</strong>
          </div>
        </div>
        <p style="margin:0;font-size:13.5px;">${cheaperText}。扣掉回收与补贴后换新净支出 <strong class="num">${formatMoney(res.net)}</strong>。${balanceText}</p>
        ${
          conflict
            ? `<div class="sim-conflict-note">口径说明：上方结论按「维修报价占当前残值比例」触发；下方柱状图按「假设修后可用年数」平摊年均花费，可调低修后可用年数对比。</div>`
            : ""
        }
      `;
    } catch {
      if (reqId === state.simSerial) box.textContent = "试算请求失败，请重试。";
    }
  }

  // ==================== V2 模块 B：帮我砍价三语气弹窗 (/api/chat) ====================

  function openChatModal(prefillText = "") {
    if (!state.assessment) {
      showToast("请先完成一次核价");
      return;
    }
    updateDemoModeUI();
    renderChatHistory();
    $("chat-modal").classList.remove("hidden");
    const inp = $("chat-question-input");
    if (prefillText) inp.value = prefillText;
    inp.focus();
  }

  function closeChatModal() {
    $("chat-modal").classList.add("hidden");
  }

  function renderChatHistory() {
    const box = $("chat-history-box");
    if (!state.chatHistory.length) {
      box.innerHTML = `<div class="empty-chat-hint">输入师傅的原话（如“加氟就得 800 块”或“配件不包修”），或点下方「试一句」生成可直接照读的回应。</div>`;
      return;
    }
    box.innerHTML = state.chatHistory
      .map(
        (turn, idx) => `
        <article class="chat-turn">
          <div class="chat-turn-q">问：${escapeHtml(turn.text)}</div>
          <div class="chat-turn-meta">${escapeHtml(turn.mode)} · ${escapeHtml(turn.tone)} · ${escapeHtml(turn.analysis)}</div>
          <p class="chat-turn-reply">${escapeHtml(turn.reply)}</p>
          <div class="chat-turn-next">下一步建议：${escapeHtml(turn.next)}</div>
          <div class="chat-turn-actions">
            <button type="button" class="btn btn-outline btn-xs" data-chat-copy="${idx}">复制</button>
            <button type="button" class="btn btn-outline btn-xs" data-chat-speak="${idx}">朗读</button>
            <button type="button" class="btn btn-outline btn-xs" data-chat-big="${idx}">大字给师傅看</button>
            <button type="button" class="btn btn-ghost btn-xs" data-chat-again="${idx}">换语气重来</button>
          </div>
        </article>
      `
      )
      .join("");
    box.scrollTop = box.scrollHeight;

    box.querySelectorAll("[data-chat-copy]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const turn = state.chatHistory[Number(e.currentTarget.dataset.chatCopy)];
        if (turn) copyWithFeedback(turn.reply, e.currentTarget);
      });
    });
    box.querySelectorAll("[data-chat-speak]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const turn = state.chatHistory[Number(e.currentTarget.dataset.chatSpeak)];
        if (turn) speakText(turn.reply, state.elderMode);
      });
    });
    box.querySelectorAll("[data-chat-big]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const turn = state.chatHistory[Number(e.currentTarget.dataset.chatBig)];
        if (turn) openBigCardModal([turn.reply]);
      });
    });
    box.querySelectorAll("[data-chat-again]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const turn = state.chatHistory[Number(e.currentTarget.dataset.chatAgain)];
        if (turn) sendChatQuestion(turn.text);
      });
    });
  }

  async function sendChatQuestion(rawText) {
    const text = String(rawText || "").trim();
    if (!text) {
      showToast("请先输入师傅的原话或你的追问");
      return;
    }
    if (!state.assessment) return;

    const sendBtn = $("btn-chat-send");
    const inp = $("chat-question-input");
    sendBtn.disabled = true;
    inp.disabled = true;

    const lines = (state.assessment.quote_items || [])
      .filter((q) => q.verdict !== "discount")
      .map((q) => {
        const risk = (state.assessment.risks || []).find((r) => (r.names || []).includes(q.name));
        return {
          name: q.name,
          amount: q.amount,
          basis: q.ref_range
            ? `${q.name}（参考 ${formatMoney(q.ref_range.low)}–${formatMoney(q.ref_range.high)}）`
            : `${q.name} · ${q.reason}`,
          ask: risk ? risk.ask : "请确认总价、人工费和保修期。",
        };
      });

    try {
      const resp = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          tone: state.chatTone,
          history: state.chatHistory.slice(-4).flatMap((t) => [t.text, t.reply]),
          category: state.assessment.item.category,
          lines,
          context: [
            state.assessment.item.category,
            state.assessment.depreciation ? `${state.assessment.depreciation.age_years}年` : "",
            state.assessment.decision.reason,
          ]
            .filter(Boolean)
            .join(" · "),
          online: !state.demoMode && state.aiConfigured && !state.isDemoCase,
        }),
      });
      const res = await resp.json();
      if (!resp.ok) {
        showToast(res.detail || "生成回复失败");
        return;
      }
      state.chatHistory.push({ text, tone: state.chatTone, ...res });
      inp.value = "";
      renderChatHistory();
    } catch {
      showToast("请求失败，请检查本地服务");
    } finally {
      sendBtn.disabled = false;
      inp.disabled = false;
      inp.focus();
    }
  }

  // ==================== V2 模块 C：租房维修助手 ====================

  function openRentModal() {
    $("rent-tenancy").value = state.rent.tenancy;
    $("rent-ownership").value = state.rent.ownership;
    $("rent-damage").value = state.rent.damage;
    $("rent-contract").value = state.rent.contract;
    $("rent-covered").value = state.rent.covered;
    $("rent-notified").value = state.rent.notified;
    $("rent-style").value = state.rent.style;
    $("rent-income").value = state.rent.income;
    $("rent-budget").value = state.rent.budget;
    updateRentAdvice();
    $("rent-modal").classList.remove("hidden");
  }

  function closeRentModal() {
    $("rent-modal").classList.add("hidden");
  }

  function updateRentAdvice() {
    state.rent = {
      tenancy: $("rent-tenancy").value,
      ownership: $("rent-ownership").value,
      damage: $("rent-damage").value,
      contract: $("rent-contract").value,
      covered: $("rent-covered").value,
      notified: $("rent-notified").value,
      style: $("rent-style").value,
      income: $("rent-income").value,
      budget: $("rent-budget").value,
    };
    const a = state.rent;
    const p = state.assessment ? state.assessment.decision.total_quote_amount : null;
    const cat = state.assessment ? state.assessment.item.category : "家电";

    let conclusion = "";
    if (a.tenancy === "自有") conclusion = "自有住房，优先核对原厂或延保保修范围。";
    else if (a.ownership === "自己") conclusion = "自有购买的家电，通常需自行安排维修并承担费用。";
    else if (a.ownership !== "房东" || a.damage === "待检测") conclusion = "信息不足，建议先与房东核实家电归属及上门检测原因。";
    else if (a.damage === "可能人为") conclusion = "若确属人为损坏可能需租客承担，建议与房东共同确认检测结果后再定。";
    else if (a.contract === "租客承担") conclusion = "合同虽约定租客承担，但自然老化仍建议先与房东沟通协商分摊。";
    else conclusion = "房东配属家电正常使用损耗，通常由房东承担维修责任，建议提前沟通确认。";

    if (a.covered === "在保") conclusion += " 设备仍在保修期内，优先联系品牌官方售后。";
    if (a.notified === "还没有") conclusion += " 施工前请先发消息通知房东。";

    const prefixMap = {
      礼貌沟通: "房东您好，麻烦您帮忙看一下，",
      简洁直接: "您好，",
      正式确认: "您好，为便于双方留存记录，现同步以下家电维修事项：",
    };
    const moneyText = p !== null && p !== undefined ? `师傅目前报价 ${formatMoney(p)}` : "目前正待师傅上门检测报价";
    const msg = `${prefixMap[a.style] || ""}出租屋里的${cat}出现故障需要检修，${moneyText}。麻烦您确认一下由谁安排维修、费用如何承担以及是否需要我先垫付，谢谢！`;
    state.rentLastMessage = msg;

    const ratios = [];
    if (p !== null && Number(a.income) > 0) {
      ratios.push(`占月收入 ${((p / Number(a.income)) * 100).toFixed(1)}%`);
    }
    if (p !== null && Number(a.budget) > 0) {
      const over = p - Number(a.budget);
      ratios.push(`占维修预算 ${((p / Number(a.budget)) * 100).toFixed(1)}%${over > 0 ? `（超预算 ${formatMoney(over)}）` : ""}`);
    }

    $("rent-advice-box").innerHTML = `
      <div class="rent-conclusion">${escapeHtml(conclusion)}</div>
      ${ratios.length ? `<div class="rent-ratio-line num">${escapeHtml(ratios.join(" · "))}</div>` : ""}
      <div class="rent-msg-box">${escapeHtml(msg)}</div>
      <p class="rent-steps-note">留证四步：故障拍照留证 → 微信确认承担方与垫付方式 → 核对分项明细 → 保存收据与保修凭证（建议仅供参考，请结合租赁合同与当地规定）。</p>
    `;
    updateRentContextBanner();
  }

  // ==================== V2 模块 D：维修术语大白话词典 ====================

  function openGlossaryModal(focusName = "") {
    const entries = Object.entries(REPAIR_TERMS);
    const matchedKey = findMatchedTermKey(focusName);
    const hl = $("glossary-highlight");
    if (matchedKey) {
      hl.innerHTML = `<div class="alert-body"><strong>${escapeHtml(matchedKey)}</strong><p>${escapeHtml(REPAIR_TERMS[matchedKey])}</p></div>`;
      hl.classList.remove("hidden");
    } else if (focusName) {
      hl.innerHTML = `<div class="alert-body"><strong>未收录「${escapeHtml(focusName)}」</strong><p>可直接请师傅用大白话说明这项做什么用、更换前后对比及计费方式。</p></div>`;
      hl.classList.remove("hidden");
    } else {
      hl.classList.add("hidden");
    }

    $("glossary-list").innerHTML = entries
      .map(
        ([k, v]) => `
        <details class="glossary-item" ${k === matchedKey ? "open" : ""}>
          <summary>${escapeHtml(k)}</summary>
          <p>${escapeHtml(v)}</p>
        </details>
      `
      )
      .join("");
    $("glossary-modal").classList.remove("hidden");
  }

  function closeGlossaryModal() {
    $("glossary-modal").classList.add("hidden");
  }

  // ==================== V2 模块 E：大字给师傅看 & 悬浮朗读播放器 ====================

  function openBigCardModal(customQuestions = null) {
    let list = Array.isArray(customQuestions) && customQuestions.length ? customQuestions : [];
    if (!list.length && state.assessment) {
      list = (state.assessment.negotiate_questions || []).slice(0, 4);
    }
    if (!list.length) {
      list = ["师傅，麻烦把材料费和人工费分开写清楚，再告诉我保修多久好吗？"];
    }
    state.bigCardQuestions = list;
    state.bigCardIndex = 0;
    renderBigCard();
    $("bigcard-modal").classList.remove("hidden");
  }

  function renderBigCard() {
    const total = state.bigCardQuestions.length;
    const text = state.bigCardQuestions[state.bigCardIndex] || "";
    $("bigcard-counter").textContent = `第 ${state.bigCardIndex + 1} / ${total} 句`;
    $("bigcard-text").textContent = text;
    $("btn-bigcard-next").classList.toggle("hidden", total <= 1);
  }

  function closeBigCardModal() {
    $("bigcard-modal").classList.add("hidden");
  }

  function stopSpeaking() {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    const player = $("tts-player");
    if (player) player.classList.add("hidden");
    const label = $("btn-speak-label");
    if (label) label.textContent = "语音朗读";
    const elderLabel = $("btn-elder-speak-label");
    if (elderLabel) elderLabel.textContent = "大声读给我听";
  }

  function speakText(text, slow = false) {
    if (!("speechSynthesis" in window)) {
      showToast("当前浏览器暂不支持语音朗读，请直接阅读大字文字");
      return;
    }
    const clean = String(text || "").trim();
    if (!clean) return;
    window.speechSynthesis.cancel();
    state.ttsText = clean;
    state.ttsSlow = Boolean(slow);

    const utter = new SpeechSynthesisUtterance(clean.replaceAll("¥", "人民币"));
    utter.lang = "zh-CN";
    utter.rate = state.ttsSlow ? 0.76 : 0.96;

    const player = $("tts-player");
    $("tts-status-label").textContent = state.ttsSlow ? "慢速朗读中" : "正在朗读";
    $("btn-tts-pause").textContent = "暂停";
    $("btn-tts-speed").textContent = state.ttsSlow ? "正常语速" : "慢速";
    player.classList.remove("hidden");

    utter.onend = () => {
      if (!window.speechSynthesis.speaking) stopSpeaking();
    };
    utter.onerror = (e) => {
      if (!["interrupted", "canceled"].includes(e.error)) {
        stopSpeaking();
      }
    };
    window.speechSynthesis.speak(utter);
  }

  // ==================== 真实落库行情反馈 (/api/feedback) ====================

  function syncFeedbackItemSuggestions(data) {
    const dl = $("fb-item-suggestions");
    const input = $("fb-item-name");
    if (!dl || !input) return;
    const names = (data.quote_items || []).map((qi) => qi.name).filter(Boolean);
    dl.innerHTML = names.map((n) => `<option value="${escapeHtml(n)}"></option>`).join("");
    if (!input.value && names.length > 0) {
      input.value = names.slice(0, 2).join("、");
    }
  }

  function loadLocalFeedbacks() {
    try {
      const raw = localStorage.getItem(FEEDBACK_STORAGE_KEY) || localStorage.getItem(LEGACY_FEEDBACK_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveLocalFeedback(entry) {
    const list = loadLocalFeedbacks();
    list.unshift(entry);
    const trimmed = list.slice(0, 30);
    try {
      localStorage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // ignore
    }
    return trimmed;
  }

  function renderLocalFeedbackSummary() {
    const list = loadLocalFeedbacks();
    const badge = $("feedback-count-badge");
    if (badge) badge.textContent = `已记录 ${list.length} 条`;
    const container = $("feedback-recent-list");
    if (!container) return;
    if (list.length === 0) {
      container.classList.add("hidden");
      container.innerHTML = "";
      return;
    }
    container.classList.remove("hidden");
    container.innerHTML = list
      .slice(0, 4)
      .map(
        (fb) => `
        <div class="feedback-recent-item">
          <span><strong>${escapeHtml(fb.category)} · ${escapeHtml(fb.project || fb.item_name)}</strong>${fb.city ? `（${escapeHtml(fb.city)}）` : ""}</span>
          <span class="num">实付 ${formatMoney(fb.actual ?? fb.actual_amount)} · ${fb.synced ? "已入库" : "本地暂存"}</span>
        </div>`
      )
      .join("");
  }

  async function handleFeedbackSubmit(e) {
    e.preventDefault();
    const project = String($("fb-item-name").value || "").trim();
    const city = String($("fb-city").value || "").trim();
    const actual = parseFloat($("fb-amount").value);
    const result = String($("fb-result").value || "").trim();
    const warranty = String($("fb-warranty").value || "").trim();
    const statusEl = $("feedback-status");

    if (!project || !Number.isFinite(actual) || actual < 0) {
      statusEl.textContent = "请填写维修项目和有效的实际成交金额（免费填 0）。";
      statusEl.classList.remove("hidden");
      return;
    }

    const quoted =
      state.assessment && state.assessment.decision.total_quote_amount !== null
        ? Number(state.assessment.decision.total_quote_amount)
        : actual;

    const payload = {
      category: state.item.category,
      city,
      project,
      quoted: Math.max(0, quoted),
      actual,
      result,
      warranty,
    };

    try {
      const resp = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      saveLocalFeedback({ ...payload, synced: true, created_at: new Date().toLocaleDateString("zh-CN") });
      renderLocalFeedbackSummary();
      statusEl.textContent = "已提交并保存到本机 SQLite 反馈库，感谢贡献真实成交样本。";
      statusEl.classList.remove("hidden");
      $("fb-amount").value = "";
      $("fb-result").value = "";
      $("fb-warranty").value = "";
      showToast("实测成交价已入库");
    } catch {
      saveLocalFeedback({ ...payload, synced: false, created_at: new Date().toLocaleDateString("zh-CN") });
      renderLocalFeedbackSummary();
      statusEl.textContent = "提交接口暂时不可用，已在本机浏览器暂存。";
      statusEl.classList.remove("hidden");
      showToast("已本地暂存");
    }
  }

  // ==================== 微信核价长图 PNG（修查查账本风） ====================

  function wrapCanvasText(ctx, text, maxWidth) {
    const lines = [];
    const closingPunct = new Set("，。、！？：；））」』》】%");
    const paragraphs = String(text || "").split("\n");

    for (const para of paragraphs) {
      const tokens = para.match(/[¥￥]?[0-9A-Za-z]+(?:[.,–—-][¥￥]?[0-9A-Za-z]+)*%?|./g) || [];
      let current = "";
      for (const tok of tokens) {
        const test = current + tok;
        if (ctx.measureText(test).width > maxWidth && current.length > 0) {
          if (closingPunct.has(tok)) {
            lines.push(current + tok);
            current = "";
          } else {
            lines.push(current);
            current = tok.trimStart();
          }
        } else {
          current = test;
        }
      }
      if (current) lines.push(current);
    }
    return lines;
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function renderFamilyPoster(data) {
    const W = 750;
    const PAD = 36;
    const INNER = W - PAD * 2;
    const SCALE = 2;
    const fontSans = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
    const fontMono = 'ui-monospace, "SF Mono", Menlo, monospace';

    const { decision, depreciation, quote_items, negotiate_questions, item } = data;
    const suspicious = (quote_items || []).filter((qi) => qi.verdict === "suspicious" && qi.ref_range);
    const questions = (negotiate_questions || []).slice(0, 3);

    const toneColors = {
      replace: { fg: "#c82829", bg: "#fdf2f2", border: "#f3c4c4" },
      negotiate: { fg: "#b45309", bg: "#fef9eb", border: "#f3d796" },
      repair: { fg: "#0d7a56", bg: "#eefbf5", border: "#b4e4cf" },
      pending: { fg: "#525866", bg: "#f2f3f5", border: "#d9dce2" },
    };
    const tone = toneColors[decision.suggestion] || toneColors.pending;

    const scratch = document.createElement("canvas");
    const mctx = scratch.getContext("2d");

    mctx.font = `500 22px ${fontSans}`;
    const reasonLines = wrapCanvasText(mctx, decision.reason, INNER - 48);
    const questionBlocks = questions.map((q, idx) => wrapCanvasText(mctx, `${idx + 1}. ${q}`, INNER - 48));

    let totalH = 128 + 24;
    const verdictCardH = 126 + reasonLines.length * 32 + 128;
    totalH += verdictCardH + 22;

    const overpayCardH = suspicious.length > 0 ? 78 + suspicious.length * 64 + 16 : 86;
    totalH += overpayCardH + 22;

    const qTextH = questionBlocks.reduce((acc, lines) => acc + lines.length * 32 + 18, 0);
    const qCardH = 74 + Math.max(40, qTextH) + 16;
    totalH += qCardH + 92;

    const canvas = document.createElement("canvas");
    canvas.width = W * SCALE;
    canvas.height = totalH * SCALE;
    const ctx = canvas.getContext("2d");
    ctx.scale(SCALE, SCALE);

    ctx.fillStyle = "#f7f7f5";
    ctx.fillRect(0, 0, W, totalH);

    // Header
    ctx.fillStyle = "#0f514e";
    ctx.fillRect(0, 0, W, 128);
    ctx.fillStyle = "#ffffff";
    ctx.font = `700 32px ${fontSans}`;
    ctx.fillText(`${state.isDemoCase ? "[模拟] " : ""}修查查 · 家电维修核价单`, PAD, 58);
    ctx.fillStyle = "#cce6e4";
    ctx.font = `500 20px ${fontSans}`;
    const todayStr = new Date().toLocaleDateString("zh-CN");
    const agePart = depreciation ? ` · 约用 ${depreciation.age_years} 年` : "";
    ctx.fillText(`${item.name}（${item.category}${agePart}） · ${todayStr}`, PAD, 96);

    let y = 152;

    // 1. Verdict card
    drawRoundedRect(ctx, PAD, y, INNER, verdictCardH, 16);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = tone.border;
    ctx.lineWidth = 2;
    ctx.stroke();

    drawRoundedRect(ctx, PAD, y, 8, verdictCardH, 4);
    ctx.fillStyle = tone.fg;
    ctx.fill();

    ctx.fillStyle = "#71767f";
    ctx.font = `600 18px ${fontSans}`;
    ctx.fillText("综合核价结论", PAD + 28, y + 40);

    ctx.fillStyle = tone.fg;
    ctx.font = `700 40px ${fontSans}`;
    ctx.fillText(decision.suggestion_label, PAD + 28, y + 96);

    ctx.textAlign = "right";
    ctx.fillStyle = "#71767f";
    ctx.font = `600 18px ${fontSans}`;
    ctx.fillText("维修报价占残值", W - PAD - 24, y + 40);
    ctx.fillStyle = tone.fg;
    ctx.font = `700 42px ${fontMono}`;
    ctx.fillText(depreciation && decision.suggestion !== "pending" ? `${decision.repair_to_residual_percent}%` : "--", W - PAD - 24, y + 96);
    ctx.textAlign = "left";

    ctx.fillStyle = "#111315";
    ctx.font = `500 22px ${fontSans}`;
    let ry = y + 136;
    reasonLines.forEach((line) => {
      ctx.fillText(line, PAD + 28, ry);
      ry += 32;
    });

    const kpiY = ry + 14;
    const kpiGap = 12;
    const kpiW = (INNER - 56 - kpiGap * 3) / 4;
    const kpis = [
      { label: "维修报价", val: formatMoney(decision.total_quote_amount), danger: false },
      { label: "估算残值", val: depreciation ? formatMoney(depreciation.residual_value) : "待补", danger: false },
      { label: "占残值比", val: depreciation && decision.suggestion !== "pending" ? `${decision.repair_to_residual_percent}%` : "--", danger: false },
      { label: "超参考上限", val: formatMoney(decision.estimated_overpay, "¥0"), danger: decision.estimated_overpay > 0 },
    ];
    kpis.forEach((k, i) => {
      const kx = PAD + 28 + i * (kpiW + kpiGap);
      drawRoundedRect(ctx, kx, kpiY, kpiW, 84, 10);
      ctx.fillStyle = k.danger ? "#fdf2f2" : "#f7f7f5";
      ctx.fill();
      ctx.strokeStyle = k.danger ? "#f3c4c4" : "#e5e5df";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = k.danger ? "#c82829" : "#71767f";
      ctx.font = `600 17px ${fontSans}`;
      ctx.fillText(k.label, kx + 14, kpiY + 30);

      ctx.fillStyle = k.danger ? "#c82829" : "#111315";
      ctx.font = `700 24px ${fontMono}`;
      ctx.fillText(k.val, kx + 14, kpiY + 66);
    });

    y += verdictCardH + 22;

    // 2. Overpriced items
    drawRoundedRect(ctx, PAD, y, INNER, overpayCardH, 16);
    ctx.fillStyle = suspicious.length > 0 ? "#fdf2f2" : "#eefbf5";
    ctx.fill();
    ctx.strokeStyle = suspicious.length > 0 ? "#f3c4c4" : "#b4e4cf";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = suspicious.length > 0 ? "#c82829" : "#0d7a56";
    ctx.font = `700 24px ${fontSans}`;
    ctx.fillText(
      suspicious.length > 0
        ? `偏高收费明细（折前超参考上限 ${formatMoney(decision.estimated_overpay)}）`
        : "已核价项目未发现明显高于参考区间",
      PAD + 24,
      y + 46
    );

    if (suspicious.length > 0) {
      let iy = y + 78;
      suspicious.forEach((qi) => {
        drawRoundedRect(ctx, PAD + 24, iy, INNER - 48, 52, 8);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.fillStyle = "#111315";
        ctx.font = `700 22px ${fontSans}`;
        ctx.fillText(qi.name, PAD + 40, iy + 34);

        ctx.textAlign = "right";
        ctx.fillStyle = "#c82829";
        ctx.font = `700 20px ${fontMono}`;
        ctx.fillText(
          `报 ${formatMoney(qi.amount)}（参考 ${formatMoney(qi.ref_range.low)}–${formatMoney(qi.ref_range.high)} · 高 ${formatMoney(qi.overpay)}）`,
          W - PAD - 40,
          iy + 34
        );
        ctx.textAlign = "left";
        iy += 64;
      });
    }

    y += overpayCardH + 22;

    // 3. Questions
    drawRoundedRect(ctx, PAD, y, INNER, qCardH, 16);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = "#e5e5df";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#0f514e";
    ctx.font = `700 24px ${fontSans}`;
    ctx.fillText("可以直接照着这么问师傅", PAD + 24, y + 44);

    let qy = y + 84;
    ctx.fillStyle = "#111315";
    ctx.font = `500 22px ${fontSans}`;
    questionBlocks.forEach((lines) => {
      lines.forEach((line) => {
        ctx.fillText(line, PAD + 24, qy);
        qy += 32;
      });
      qy += 18;
    });

    ctx.fillStyle = "#71767f";
    ctx.font = `500 17px ${fontSans}`;
    ctx.textAlign = "center";
    ctx.fillText("修查查 · 依据《家用电器安全使用年限》与本地演示参考价估算，仅供参考", W / 2, totalH - 36);
    ctx.textAlign = "left";

    return canvas.toDataURL("image/png");
  }

  function setFamilyModalTab(mode) {
    const isPoster = mode === "poster";
    $("tab-family-text").classList.toggle("active", !isPoster);
    $("tab-family-text").setAttribute("aria-selected", String(!isPoster));
    $("tab-family-poster").classList.toggle("active", isPoster);
    $("tab-family-poster").setAttribute("aria-selected", String(isPoster));

    $("family-text-pane").classList.toggle("hidden", isPoster);
    $("family-poster-pane").classList.toggle("hidden", !isPoster);

    $("btn-generate-poster").classList.toggle("hidden", isPoster);
    $("btn-download-poster").classList.toggle("hidden", !isPoster);
    $("btn-copy-family-summary").classList.toggle("hidden", isPoster);

    if (isPoster && state.assessment) {
      state.lastPosterDataUrl = renderFamilyPoster(state.assessment);
      $("family-poster-img").src = state.lastPosterDataUrl;
    }
  }

  function downloadFamilyPoster() {
    if (!state.lastPosterDataUrl && state.assessment) {
      state.lastPosterDataUrl = renderFamilyPoster(state.assessment);
    }
    if (!state.lastPosterDataUrl) return;
    const link = document.createElement("a");
    const cat = state.assessment ? state.assessment.item.category : "家电";
    const verdict = state.assessment ? state.assessment.decision.suggestion_label : "核价";
    link.download = `修查查_${cat}_${verdict}.png`;
    link.href = state.lastPosterDataUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast("核价长图已开始保存");
  }

  // ==================== 话术卡片与历史记录 ====================

  function createDialogueCard(text, isAbnormal) {
    const li = document.createElement("li");
    li.className = isAbnormal ? "dialogue-card is-abnormal" : "dialogue-card";
    const span = document.createElement("span");
    span.textContent = text;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "copy-mini";
    btn.textContent = "复制";
    btn.addEventListener("click", () => copyWithFeedback(text, btn));
    li.appendChild(span);
    li.appendChild(btn);
    return li;
  }

  async function copyWithFeedback(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
      if (btn) {
        const orig = btn.textContent;
        btn.textContent = "已复制";
        btn.classList.add("copied");
        setTimeout(() => {
          btn.textContent = orig;
          btn.classList.remove("copied");
        }, 1600);
      }
      showToast("已复制到剪贴板");
    } catch {
      showToast("复制失败，请手动选中文本");
    }
  }

  function updateChecklistProgress() {
    const boxes = $("acceptance-checklist").querySelectorAll("input[type='checkbox']");
    const total = boxes.length;
    const checked = Array.from(boxes).filter((b) => b.checked).length;
    $("checklist-progress").textContent = `${checked} / ${total}`;
    $("checklist-bar-fill").style.width = total > 0 ? `${Math.round((checked / total) * 100)}%` : "0%";
  }

  async function loadRecords() {
    const container = $("records-list");
    try {
      const resp = await fetch("/api/records");
      const records = await resp.json();
      if (!records.length) {
        container.innerHTML = `<div class="empty-ledger">还没有评估记录。点上方任意样例单体验，或上传/录入真实报价单后保存留档。</div>`;
        return;
      }
      container.innerHTML = "";
      records.forEach((rec) => {
        const item = document.createElement("div");
        item.className = "record-item";
        const isConfirming = state.pendingDeleteId === rec.id;

        item.innerHTML = `
          <button type="button" class="record-open-btn" data-open-id="${rec.id}">
            <span class="record-title-line">
              <span class="record-name">${escapeHtml(rec.item_name)}</span>
              <span class="tag tag-neutral">${escapeHtml(rec.category)}</span>
              <span class="tag tag-${escapeHtml(rec.suggestion)}">${escapeHtml(rec.suggestion_label)}</span>
              <span class="rule-chip num">${escapeHtml(rec.rule_id)}</span>
            </span>
            <span class="record-sub-line num">
              报价 ${formatMoney(rec.total_amount)} · 残值 ${formatMoney(rec.residual_value)}（${rec.repair_to_residual_percent}%）${
                rec.estimated_overpay > 0 ? ` · 超标 ${formatMoney(rec.estimated_overpay)}` : ""
              } · ${escapeHtml(rec.created_at)}
            </span>
          </button>
          <div class="record-actions">
            ${
              isConfirming
                ? `<button type="button" class="btn-delete-confirm" data-confirm-delete="${rec.id}">确认删除</button>`
                : `<button type="button" class="btn-icon" data-arm-delete="${rec.id}" aria-label="删除「${escapeHtml(rec.item_name)}」记录">
                     <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                       <polyline points="3 6 5 6 21 6"/>
                       <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                       <path d="M10 11v6"/><path d="M14 11v6"/>
                       <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                     </svg>
                   </button>`
            }
          </div>
        `;

        item.querySelector("[data-open-id]").addEventListener("click", () => openRecord(rec.id));
        const armBtn = item.querySelector("[data-arm-delete]");
        if (armBtn) {
          armBtn.addEventListener("click", () => {
            state.pendingDeleteId = rec.id;
            clearTimeout(state.pendingDeleteTimer);
            state.pendingDeleteTimer = setTimeout(() => {
              state.pendingDeleteId = null;
              loadRecords();
            }, 3500);
            loadRecords();
          });
        }
        const confirmBtn = item.querySelector("[data-confirm-delete]");
        if (confirmBtn) {
          confirmBtn.addEventListener("click", async () => {
            state.pendingDeleteId = null;
            clearTimeout(state.pendingDeleteTimer);
            await fetch(`/api/records/${rec.id}`, { method: "DELETE" });
            localStorage.removeItem(`xiuchacha_checks_${rec.id}`);
            showToast("记录及独占原图已清理");
            loadRecords();
          });
        }

        container.appendChild(item);
      });
    } catch {
      container.innerHTML = `<div class="empty-ledger">无法读取历史记录，请刷新重试。</div>`;
    }
  }

  async function openRecord(recordId) {
    try {
      const resp = await fetch(`/api/records/${recordId}`);
      if (!resp.ok) {
        showToast("未找到该评估记录");
        switchPage("upload");
        return;
      }
      const data = await resp.json();
      state.chatHistory = [];
      state.sim = null;
      state.activePresetId = null;
      state.activeScenario = "";
      state.isDemoCase = false;
      updateActivePresetButtons();
      updateDemoModeUI();
      state.currentRecordId = data.record_id;
      state.rawImagePath = data.raw_image_path || "";
      state.parseWarning = null;
      state.declaredTotalAmount = data.declared_total_amount;
      state.assessmentWarnings = data.warnings || [];
      state.needsManualEntry = false;
      state.spokenSourceText = "";
      updateSpokenSourceBanner();
      state.item = {
        brand_model: "",
        warranty: "",
        ...data.item,
      };
      state.quoteItems = data.quote_items.map((qi) => ({
        name: qi.name,
        description: qi.description,
        quantity: qi.quantity,
        unit: qi.unit || "次",
        unit_price: qi.unit_price ?? "",
        amount: qi.amount ?? "",
        confidence: qi.confidence,
        confirmed: Boolean(qi.confirmed),
        lastEdited: "amount",
      }));
      state.assessment = data;

      syncItemFormFromState();
      updateImagePreviewUI();
      updateWarningBannerUI();
      switchPage("result", `#record/${recordId}`);
      renderQuoteTable();
      renderAssessment(data);
    } catch {
      showToast("打开历史记录失败");
    }
  }

  // ==================== 参考价目表弹窗 ====================

  async function openReferencesModal() {
    $("references-modal").classList.remove("hidden");
    renderRefFilters();
    await loadReferencesTable(state.refFilter === "全部" ? "" : state.refFilter);
    $("btn-close-references").focus();
  }

  function closeReferencesModal() {
    $("references-modal").classList.add("hidden");
  }

  function renderRefFilters() {
    const bar = $("ref-filter-bar");
    bar.innerHTML = "";
    ["全部", ...state.categories].forEach((cat) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.role = "tab";
      btn.setAttribute("aria-selected", state.refFilter === cat ? "true" : "false");
      btn.className = `filter-tab ${state.refFilter === cat ? "active" : ""}`;
      btn.textContent = cat;
      btn.addEventListener("click", () => {
        state.refFilter = cat;
        renderRefFilters();
        loadReferencesTable(cat === "全部" ? "" : cat);
      });
      bar.appendChild(btn);
    });
  }

  async function loadReferencesTable(category) {
    const tbody = $("ref-table-tbody");
    tbody.innerHTML = `<tr><td colspan="5">正在加载参考价目表…</td></tr>`;
    const url = category ? `/api/references?category=${encodeURIComponent(category)}` : "/api/references";
    try {
      const resp = await fetch(url);
      const rows = await resp.json();
      tbody.innerHTML = rows
        .map(
          (r) => `
          <tr>
            <td><span class="tag tag-neutral">${escapeHtml(r.category)}</span></td>
            <td>
              <strong>${escapeHtml(r.item_alias.split(",")[0])}</strong>
              <div class="alias-sub">匹配别名：${escapeHtml(r.item_alias)}</div>
            </td>
            <td class="col-num num">
              <strong>${formatMoney(r.low)}–${formatMoney(r.high)}</strong>
              <div class="alias-sub">/ ${escapeHtml(r.unit || "次")}</div>
            </td>
            <td>
              <div>${escapeHtml(r.basis)}</div>
              <div class="alias-sub">${escapeHtml(r.scope || "")} · ${escapeHtml(r.status || "演示参考")}</div>
            </td>
            <td class="num">${escapeHtml(r.updated_at)}</td>
          </tr>`
        )
        .join("");
    } catch {
      tbody.innerHTML = `<tr><td colspan="5">参考价目表加载失败</td></tr>`;
    }
  }

  // ==================== 长辈大字版 ====================

  function applyElderMode(enabled, { persist = true, toast = false, syncUrl = true } = {}) {
    state.elderMode = Boolean(enabled);
    document.body.classList.toggle("elder-mode", state.elderMode);
    const btn = $("btn-elder-mode");
    if (btn) btn.setAttribute("aria-pressed", String(state.elderMode));
    const lbl = $("elder-mode-label");
    if (lbl) lbl.textContent = state.elderMode ? "已开长辈版" : "长辈大字版";
    const lblMobile = $("elder-mode-label-mobile");
    if (lblMobile) lblMobile.textContent = state.elderMode ? "已开长辈" : "长辈版";

    if (state.elderMode) {
      state.elderShowDetails = false;
      const rp = $("result-page");
      if (rp) rp.classList.remove("elder-show-details");
      const toggleBtn = $("btn-elder-toggle-details");
      if (toggleBtn) {
        toggleBtn.setAttribute("aria-expanded", "false");
        toggleBtn.textContent = "展开查看 / 修改具体项目和买价";
      }
    }
    if (persist) {
      try {
        localStorage.setItem(ELDER_MODE_STORAGE_KEY, state.elderMode ? "1" : "0");
      } catch {
        // ignore
      }
    }
    if (syncUrl) syncUrlState();
    if (toast) {
      showToast(state.elderMode ? "已开启长辈大字版：字号放大，一屏直看核心结论" : "已切回标准专业版");
    }
  }

  function toggleElderDetails() {
    state.elderShowDetails = !state.elderShowDetails;
    const rp = $("result-page");
    if (rp) rp.classList.toggle("elder-show-details", state.elderShowDetails);
    const btn = $("btn-elder-toggle-details");
    if (btn) {
      btn.setAttribute("aria-expanded", String(state.elderShowDetails));
      btn.textContent = state.elderShowDetails ? "收起明细，回到大字结论" : "展开查看 / 修改具体项目和买价";
    }
    if (state.elderShowDetails) {
      const qs = $("quote-section");
      if (qs) qs.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function buildElderSpokenScript(data) {
    const { item, decision, depreciation, quote_items } = data;
    if (decision.suggestion === "pending" || !depreciation) {
      return `您好，这张${item.category}报价单还有几项没看清或没填全。${decision.reason}`;
    }
    const labelMap = {
      replace: "建议直接换新，不要再修了",
      negotiate: "先跟师傅砍价，谈下来再修",
      repair: "价格比较合适，可以放心修",
    };
    const verdictSpoken = labelMap[decision.suggestion] || decision.suggestion_label;
    const total = Math.round(Number(decision.total_quote_amount || 0));
    const residual = Math.round(Number(depreciation.residual_value || 0));
    const overpay = Math.round(Number(decision.estimated_overpay || 0));
    const flagged = (quote_items || []).filter((qi) => qi.verdict === "suspicious");

    const parts = [
      `您好，修查查帮您核完价了。结论是：${verdictSpoken}。`,
      `师傅一共报了 ${total} 块钱，您这台${item.category}现在大概还值 ${residual} 块钱，维修费占了残值的 ${decision.repair_to_residual_percent}%。`,
    ];
    if (overpay > 0) {
      const itemNames = flagged.map((f) => f.name).slice(0, 2).join("和");
      parts.push(
        itemNames
          ? `其中${itemNames}比参考价偏高，一共高出大概 ${overpay} 块钱。`
          : `其中有项目比参考价高出大概 ${overpay} 块钱。`
      );
    }
    if (decision.suggestion !== "repair" || overpay >= 200) {
      parts.push("建议您先别急着付钱，可以先跟师傅说：师傅您稍等，这电器是孩子买的，他让我先把报价发他看一眼，您先别拆机。");
    } else {
      parts.push("修完记得当场通电试一下，没问题再付款。");
    }
    return parts.join("");
  }

  function renderElderHero(data) {
    const hero = $("elder-verdict-hero");
    if (!hero || !data) return;
    const { item, decision, depreciation, quote_items } = data;

    hero.classList.remove("tone-replace", "tone-negotiate", "tone-repair", "tone-pending");
    hero.classList.add(`tone-${decision.suggestion}`);

    const badgeMap = {
      replace: "高价预警 · 不建议修",
      negotiate: "报价偏高 · 先砍价",
      repair: "价格合理 · 可以修",
      pending: "信息待确认",
    };
    const headlineMap = {
      replace: "建议直接换新",
      negotiate: "先砍价再决定修",
      repair: "可以放心修",
      pending: "先补齐信息再决定",
    };

    $("elder-verdict-badge").textContent = badgeMap[decision.suggestion] || "核查结论";
    $("elder-device-name").textContent = depreciation
      ? `${item.category} · 已用约 ${depreciation.age_years} 年`
      : `${item.category} · 待补使用年限`;
    $("elder-verdict-word").textContent = headlineMap[decision.suggestion] || decision.suggestion_label;

    const totalText = formatMoney(decision.total_quote_amount);
    const residualText = depreciation ? formatMoney(depreciation.residual_value) : "待补资料";
    const overpayVal = Number(decision.estimated_overpay || 0);
    const overpayText = overpayVal > 0 ? `，其中偏贵项超出参考上限约 ${formatMoney(overpayVal)}` : "";

    let plainSummary = "";
    if (decision.suggestion === "pending" || !depreciation) {
      plainSummary = decision.reason;
    } else if (decision.suggestion === "replace") {
      plainSummary = `师傅报 ${totalText}，这台${item.category}现在大概只值 ${residualText}（维修费占了 ${decision.repair_to_residual_percent}%）${overpayText}，修起来不划算。`;
    } else if (decision.suggestion === "negotiate") {
      plainSummary = `师傅报 ${totalText}，这台${item.category}大概还值 ${residualText}（占比 ${decision.repair_to_residual_percent}%）${overpayText}，建议把价格谈下来再修。`;
    } else {
      plainSummary = `师傅报 ${totalText}，这台${item.category}大概还值 ${residualText}（占比 ${decision.repair_to_residual_percent}%），价格在参考范围内，可以修。`;
    }
    $("elder-plain-summary").textContent = plainSummary;

    $("elder-kpi-quote").textContent = totalText;
    $("elder-kpi-residual").textContent = residualText;
    $("elder-kpi-overpay").textContent = overpayVal > 0 ? formatMoney(overpayVal) : "未超参考上限";
    $("elder-kpi-overpay-box").classList.toggle("has-overpay", overpayVal > 0);

    const calmBox = $("elder-calm-box");
    const showCalm = decision.suggestion !== "repair" || overpayVal >= 200;
    calmBox.classList.toggle("hidden", !showCalm);

    const flagged = (quote_items || []).filter((qi) => qi.verdict === "suspicious");
    const abBox = $("elder-abnormal-box");
    const abList = $("elder-abnormal-list");
    if (flagged.length > 0) {
      abList.innerHTML = flagged
        .map((qi) => {
          const refRange = qi.ref_range
            ? `常见价 ${formatMoney(qi.ref_range.low)}–${formatMoney(qi.ref_range.high)}`
            : "偏高";
          const over = Number(qi.overpay || 0) > 0 ? `，高出约 ${formatMoney(qi.overpay)}` : "";
          return `<li><strong>${escapeHtml(qi.name)}</strong>：师傅报 <strong class="num">${formatMoney(qi.amount)}</strong>（${refRange}${over}）</li>`;
        })
        .join("");
      abBox.classList.remove("hidden");
    } else {
      abList.innerHTML = "";
      abBox.classList.add("hidden");
    }
  }

  // ==================== 口头报价解析（保留你原版中文口语解析） ====================

  function updateSpokenSourceBanner() {
    const banner = $("spoken-source-banner");
    const textEl = $("spoken-source-text");
    if (!banner || !textEl) return;
    if (state.spokenSourceText) {
      textEl.textContent = `原话：“${state.spokenSourceText}”。如有出入，下方数字都能直接点着修改。`;
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
  }

  function chineseNumToArabic(str) {
    const digitMap = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    const unitMap = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
    if (/^\d+(?:\.\d+)?$/.test(str)) return Number(str);
    if (str === "半") return 0.5;
    let total = 0;
    let current = 0;
    let lastUnit = 1;
    let hasUnit = false;
    for (let i = 0; i < str.length; i += 1) {
      const ch = str[i];
      if (ch in digitMap) {
        current = digitMap[ch];
      } else if (ch in unitMap) {
        hasUnit = true;
        const unit = unitMap[ch];
        if (current === 0 && unit === 10 && total === 0) current = 1;
        total += current * unit;
        current = 0;
        lastUnit = unit;
      }
    }
    if (current > 0) {
      if (hasUnit && lastUnit >= 100 && !str.includes("零")) total += current * (lastUnit / 10);
      else total += current;
    }
    return total;
  }

  function normalizeChineseNumbers(raw) {
    let text = String(raw || "");
    text = text.replace(/([一二两三四五六七八九十])年半/g, (_, n) => `${chineseNumToArabic(n) + 0.5}年`);
    text = text.replace(/半年/g, "0.5年");
    text = text.replace(
      /([一二两三四五六七八九十百千万零〇]+)(?=\s*(?:块钱?|元|买|购|入|收|年|米|个|套|根|压|斤|组|片|台|左右|多|上下|[，,、。；;\s]|$))/g,
      (match) => {
        if (match.length === 1 && !/[一二两三四五六七八九十]/.test(match)) return match;
        const val = chineseNumToArabic(match);
        return val > 0 ? String(val) : match;
      }
    );
    return text;
  }

  function parseSpokenQuote(rawText) {
    const original = String(rawText || "").trim();
    if (!original) return { ok: false, reason: "请先说出或输入师傅的口头报价" };
    const text = normalizeChineseNumbers(original);

    const categoryRules = [
      { cat: "空调", re: /空调|挂机|柜机|加氟|雪种|制冷剂|冷媒|压缩机|外机|铜管/ },
      { cat: "洗衣机", re: /洗衣机|滚筒|波轮|排水泵|排水阀|门封圈|内筒|脱水/ },
      { cat: "热水器", re: /热水器|镁棒|加热管|发热管|内胆|点火器|混水阀|安全阀|水流传感器/ },
      { cat: "冰箱", re: /冰箱|冰柜|冷柜|门封条|化霜|制冷系统/ },
      { cat: "油烟机", re: /油烟机|抽油烟机|烟机|叶轮|风轮|止逆阀|止回阀/ },
    ];
    let category = "空调";
    let categoryMatched = false;
    for (const rule of categoryRules) {
      if (rule.re.test(text)) {
        category = rule.cat;
        categoryMatched = true;
        break;
      }
    }

    const defaultPrices = { 空调: 3500, 洗衣机: 2500, 热水器: 1800, 冰箱: 3200, 油烟机: 2200 };
    const defaultNames = { 空调: "家用空调", 洗衣机: "家用洗衣机", 热水器: "家用热水器", 冰箱: "家用冰箱", 油烟机: "厨房油烟机" };

    let working = text;
    let ageYears = 4;
    let inferredAge = true;
    const ageMatch = working.match(/(?:已经?|大概|大约|差不多)?(?:用了|使用|买了|买来|用了快|快)\s*(\d+(?:\.\d+)?)\s*年(?:多|左右)?/);
    if (ageMatch) {
      const parsedAge = parseFloat(ageMatch[1]);
      if (Number.isFinite(parsedAge) && parsedAge > 0 && parsedAge <= 30) {
        ageYears = parsedAge;
        inferredAge = false;
      }
      working = working.replace(ageMatch[0], "，");
    }

    let purchasePrice = defaultPrices[category] || 2500;
    let inferredPrice = true;
    for (const re of [
      /(?:当年|原价|买的时候|买成|花了|购入|新机|买价)\s*(?:大概|大约|差不多|花了)?\s*(\d+(?:\.\d+)?)\s*(?:块钱?|元)?(?:买的|购入|入手)?/,
      /(\d+(?:\.\d+)?)\s*(?:块钱?|元)?\s*(?:买的|购入|入手)/,
    ]) {
      const m = working.match(re);
      if (m) {
        const val = parseFloat(m[1]);
        if (Number.isFinite(val) && val >= 200) {
          purchasePrice = val;
          inferredPrice = false;
          working = working.replace(m[0], "，");
          break;
        }
      }
    }

    const splitAfterMaster = working.split(/师傅(?:口头)?(?:说|报|报价|开口|要价|让|收)?[：:，,\s]*/);
    const itemSource = splitAfterMaster.length > 1 ? splitAfterMaster.slice(1).join("，") : working;
    const rawSegments = itemSource
      .split(/[，,、。；;！!\n]+|(?:以及|加上|再加|还有|另外|再加上)/)
      .map((s) => s.trim())
      .filter(Boolean);

    const items = [];
    let fallbackTotal = null;

    rawSegments.forEach((seg) => {
      if (/^(?:修|家里|我家|我这台)?(?:空调|洗衣机|热水器|冰箱|油烟机)$/.test(seg)) return;
      const isSummaryTotal = /^(?:一共|总共|合计|总计|共要|总共要|一共要|全部|总价)/.test(seg);
      let quantity = 1;
      let unit = "次";
      let unitNote = "";
      let cleanedSeg = seg;
      const qtyMatch = cleanedSeg.match(/(\d+(?:\.\d+)?)\s*(米|个|套|根|件|台)/);
      if (qtyMatch) {
        const qVal = parseFloat(qtyMatch[1]);
        if (Number.isFinite(qVal) && qVal > 0 && qVal <= 50) {
          quantity = qVal;
          unit = UNIT_OPTIONS.includes(qtyMatch[2]) ? qtyMatch[2] : "次";
          unitNote = `${qVal}${qtyMatch[2]}`;
          cleanedSeg = cleanedSeg.replace(qtyMatch[0], " ");
        }
      }

      const numMatches = [...cleanedSeg.matchAll(/(\d+(?:\.\d+)?)\s*(?:块钱?|元)?/g)];
      if (numMatches.length === 0) return;
      const lastNum = numMatches[numMatches.length - 1];
      const amount = parseFloat(lastNum[1]);
      if (!Number.isFinite(amount) || amount <= 0) return;

      if (isSummaryTotal) {
        fallbackTotal = amount;
        return;
      }

      let namePart = cleanedSeg
        .slice(0, lastNum.index)
        .replace(/(?:收了?|要了?|报了?|报价|大约|大概|差不多|一共|总共|¥|￥|是|为|价格|费用)$/g, "")
        .replace(/^(?:师傅口头说|师傅说|他说|说要|需要|帮我|给我|还有|再|把|修|家里|我家|这台)/g, "")
        .replace(/^(?:空调|洗衣机|热水器|冰箱|油烟机)(?:要|说|需要)?/, "")
        .trim();

      if (!namePart) namePart = "维修项目";
      items.push({
        name: namePart,
        description: unitNote ? `口头报价 · ${unitNote}` : "口头报价",
        quantity,
        unit,
        unit_price: Math.round((amount / quantity) * 100) / 100,
        amount,
        confidence: 1.0,
        confirmed: true,
        lastEdited: "amount",
      });
    });

    if (items.length === 0 && fallbackTotal) {
      items.push({
        name: "综合维修报价",
        description: "师傅口头总报价",
        quantity: 1,
        unit: "次",
        unit_price: fallbackTotal,
        amount: fallbackTotal,
        confidence: 0.9,
        confirmed: true,
        lastEdited: "amount",
      });
    }

    if (items.length === 0) {
      return { ok: false, reason: "还没听出具体金额，例如可以说「换主板800、加氟300」" };
    }

    const totalAmount = items.reduce((sum, it) => sum + Number(it.amount || 0), 0);
    return {
      ok: true,
      category,
      categoryMatched,
      itemName: defaultNames[category] || "家用电器",
      ageYears,
      inferredAge,
      purchasePrice,
      inferredPrice,
      items,
      totalAmount,
    };
  }

  function updateVoiceLivePreview() {
    const textarea = $("voice-transcript");
    const preview = $("voice-live-preview");
    if (!textarea || !preview) return;
    const raw = textarea.value.trim();
    if (!raw) {
      preview.classList.add("hidden");
      preview.innerHTML = "";
      return;
    }
    const parsed = parseSpokenQuote(raw);
    preview.classList.remove("hidden");
    if (!parsed.ok) {
      preview.innerHTML = `<span>${escapeHtml(parsed.reason)}</span>`;
      return;
    }
    const priceHint = parsed.inferredPrice ? `按常见价 ${formatMoney(parsed.purchasePrice)} 估算` : `买价 ${formatMoney(parsed.purchasePrice)}`;
    const ageHint = parsed.inferredAge ? `暂按 ${parsed.ageYears} 年估算` : `已用 ${parsed.ageYears} 年`;
    preview.innerHTML = `
      <span>已听懂：</span>
      <span class="voice-preview-chip">${escapeHtml(parsed.category)}</span>
      <span class="voice-preview-chip">${escapeHtml(ageHint)}</span>
      <span class="voice-preview-chip">${escapeHtml(priceHint)}</span>
      <span class="voice-preview-chip num">${parsed.items.length} 项 · 合计 ${formatMoney(parsed.totalAmount)}</span>
    `;
  }

  function stopVoiceRecording() {
    if (state.voiceRecognition) {
      try {
        state.voiceRecognition.stop();
      } catch {
        // ignore
      }
    }
    state.isListening = false;
    const btn = $("btn-voice-record");
    if (btn) {
      btn.classList.remove("is-listening");
      btn.setAttribute("aria-pressed", "false");
    }
    const lbl = $("voice-record-label");
    if (lbl) lbl.textContent = "点一下开始说话";
  }

  function toggleVoiceRecording() {
    const statusEl = $("voice-status");
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      if (statusEl) {
        statusEl.textContent = "当前浏览器暂不支持麦克风语音识别，可点下方示例或直接打字输入。";
        statusEl.classList.remove("hidden");
      }
      return;
    }
    if (state.isListening) {
      stopVoiceRecording();
      return;
    }
    if (statusEl) statusEl.classList.add("hidden");
    try {
      const rec = new SpeechRec();
      rec.lang = "zh-CN";
      rec.interimResults = true;
      rec.continuous = false;
      state.voiceRecognition = rec;
      state.isListening = true;
      $("btn-voice-record").classList.add("is-listening");
      $("btn-voice-record").setAttribute("aria-pressed", "true");
      $("voice-record-label").textContent = "正在听您说… 说完点一下停止";

      const baseText = $("voice-transcript").value.trim();
      rec.onresult = (event) => {
        let spoken = "";
        for (let i = 0; i < event.results.length; i += 1) spoken += event.results[i][0].transcript;
        $("voice-transcript").value = baseText ? `${baseText}，${spoken}` : spoken;
        updateVoiceLivePreview();
      };
      rec.onerror = (event) => {
        stopVoiceRecording();
        if (statusEl) {
          statusEl.textContent =
            event.error === "not-allowed"
              ? "未开启麦克风权限，可直接打字或点下方示例体验。"
              : "刚才没听清，可再点一次重说或直接打字。";
          statusEl.classList.remove("hidden");
        }
      };
      rec.onend = () => {
        stopVoiceRecording();
        updateVoiceLivePreview();
      };
      rec.start();
    } catch {
      stopVoiceRecording();
    }
  }

  function submitSpokenQuote() {
    stopVoiceRecording();
    const raw = ($("voice-transcript").value || "").trim();
    const parsed = parseSpokenQuote(raw);
    const statusEl = $("voice-status");
    if (!parsed.ok) {
      if (statusEl) {
        statusEl.textContent = parsed.reason;
        statusEl.classList.remove("hidden");
      }
      showToast(parsed.reason);
      return;
    }
    if (statusEl) statusEl.classList.add("hidden");

    const defaultLife = state.defaultLifeYears[parsed.category] || 10;
    state.chatHistory = [];
    state.sim = null;
    state.activePresetId = null;
    state.activeScenario = "";
    state.isDemoCase = false;
    updateActivePresetButtons();
    updateDemoModeUI();
    state.currentRecordId = null;
    state.rawImagePath = "";
    state.parseWarning = null;
    state.assessmentWarnings = [];
    state.declaredTotalAmount = null;
    state.needsManualEntry = false;
    state.spokenSourceText = raw;

    state.item = {
      name: parsed.itemName,
      category: parsed.category,
      purchase_date: yearsAgoISO(parsed.ageYears),
      purchase_price: parsed.purchasePrice,
      expected_life_years: defaultLife,
      repair_count: 0,
      brand_model: "",
      warranty: "",
    };
    state.expandedBasisRows.clear();
    state.quoteItems = parsed.items;

    syncItemFormFromState();
    updateImagePreviewUI();
    updateWarningBannerUI();
    updateSpokenSourceBanner();
    switchPage("result", "#result");
    renderQuoteTable();
    triggerAssessment(false);
    showToast(`已从口头报价提取 ${parsed.items.length} 项明细`);
  }

  // ==================== 家人弹窗与 Tab ====================

  function openFamilyModal() {
    if (!state.assessment || !state.assessment.family_summary) {
      showToast("请先完成一次核价评估");
      return;
    }
    $("family-summary-text").textContent = state.assessment.family_summary;
    const speakBtn = $("btn-speak-summary");
    if (speakBtn) speakBtn.classList.toggle("hidden", !("speechSynthesis" in window));
    stopSpeaking();
    setFamilyModalTab("text");
    $("family-modal").classList.remove("hidden");
    $("btn-copy-family-summary").focus();
  }

  function closeFamilyModal() {
    stopSpeaking();
    $("family-modal").classList.add("hidden");
  }

  function setEntryTab(tab) {
    const tabs = ["upload", "voice", "manual"];
    const activeTab = tabs.includes(tab) ? tab : "upload";
    tabs.forEach((t) => {
      const isActive = t === activeTab;
      const btn = $(`tab-${t}`);
      const panel = $(`panel-${t}`);
      if (btn) {
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-selected", String(isActive));
      }
      if (panel) panel.classList.toggle("hidden", !isActive);
    });
    if (activeTab !== "voice") stopVoiceRecording();
  }

  async function restoreFromHash() {
    const hash = window.location.hash || "";
    if (hash.startsWith("#preset/")) {
      const pid = hash.slice("#preset/".length);
      if (["ac_replace", "washer_repair", "blurry_quote", "rent_student", "family_fridge"].includes(pid)) {
        await runScenario(pid);
        return;
      }
    } else if (hash.startsWith("#record/")) {
      const rid = parseInt(hash.slice("#record/".length), 10);
      if (Number.isFinite(rid) && rid > 0) {
        await openRecord(rid);
        return;
      }
    }
    switchPage("upload");
  }

  // ==================== 事件绑定 ====================

  function bindEvents() {
    $("brand-home").addEventListener("click", () => switchPage("upload"));
    $("btn-back-upload").addEventListener("click", () => switchPage("upload"));

    $("btn-save-record").addEventListener("click", () => triggerAssessment(true));

    // 顶栏与首页工具入口
    $("btn-open-rent-nav").addEventListener("click", openRentModal);
    $("btn-home-rent").addEventListener("click", openRentModal);
    $("btn-open-rent-banner").addEventListener("click", openRentModal);
    $("btn-open-glossary-nav").addEventListener("click", () => openGlossaryModal(""));
    $("btn-home-glossary").addEventListener("click", () => openGlossaryModal(""));
    $("btn-home-senior-help").addEventListener("click", () => {
      speakText("您好，欢迎使用修查查。有维修报价单请点拍照查单；师傅口头报价可以点说一句；也可以直接点右边案例先看效果。", true);
    });

    // 长辈模式
    $("btn-elder-mode").addEventListener("click", () => {
      applyElderMode(!state.elderMode, { persist: true, toast: true, syncUrl: true });
    });
    $("btn-elder-toggle-details").addEventListener("click", toggleElderDetails);
    $("btn-elder-speak").addEventListener("click", () => {
      if (state.assessment) speakText(buildElderSpokenScript(state.assessment), true);
    });
    $("btn-elder-bigcard").addEventListener("click", () => openBigCardModal());
    $("btn-elder-poster").addEventListener("click", () => {
      openFamilyModal();
      setFamilyModalTab("poster");
    });
    $("btn-elder-sim").addEventListener("click", openSimModal);

    // 录入 Tabs 与口头报价
    $("tab-upload").addEventListener("click", () => setEntryTab("upload"));
    $("tab-voice").addEventListener("click", () => setEntryTab("voice"));
    $("tab-manual").addEventListener("click", () => setEntryTab("manual"));
    $("btn-voice-record").addEventListener("click", toggleVoiceRecording);
    $("voice-transcript").addEventListener("input", updateVoiceLivePreview);
    $("btn-voice-submit").addEventListener("click", submitSpokenQuote);
    document.querySelectorAll("[data-voice-sample]").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("voice-transcript").value = btn.dataset.voiceSample || "";
        $("voice-status").classList.add("hidden");
        updateVoiceLivePreview();
      });
    });
    $("btn-re-speak").addEventListener("click", () => {
      switchPage("upload");
      setEntryTab("voice");
      $("voice-transcript").focus();
    });

    $("demo-mode-toggle").addEventListener("change", (e) => {
      state.demoMode = e.target.checked;
      updateDemoModeUI();
      showToast(state.demoMode ? "已切到演示模式" : state.aiConfigured ? "已切到 AI 识别模式" : "未配置模型密钥，上传将降级为手填");
    });

    // 首页次级案例按钮
    $("btn-sample-washer").addEventListener("click", () => runScenario("washer_repair"));
    $("btn-sample-blurry").addEventListener("click", () => runScenario("blurry_quote"));

    // 拖拽上传
    const dropzone = $("dropzone");
    const fileInput = $("quote-file-input");
    const cameraInput = $("quote-camera-input");
    fileInput.addEventListener("change", (e) => {
      if (e.target.files && e.target.files[0]) {
        uploadQuoteFile(e.target.files[0]);
        fileInput.value = "";
      }
    });
    if (cameraInput) {
      cameraInput.addEventListener("change", (e) => {
        if (e.target.files && e.target.files[0]) {
          uploadQuoteFile(e.target.files[0]);
          cameraInput.value = "";
        }
      });
    }
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("dragover");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("dragover");
      if (e.dataTransfer.files && e.dataTransfer.files[0]) uploadQuoteFile(e.dataTransfer.files[0]);
    });

    $("btn-manual-start").addEventListener("click", () => startManualEntry($("quick-category").value));
    $("btn-refresh-records").addEventListener("click", loadRecords);

    document.querySelectorAll("[data-quick-preset]").forEach((btn) => {
      btn.addEventListener("click", () => runScenario(btn.dataset.quickPreset));
    });

    $("btn-toggle-image").addEventListener("click", () => $("raw-image-panel").classList.toggle("hidden"));
    $("btn-close-image").addEventListener("click", () => $("raw-image-panel").classList.add("hidden"));

    $("btn-switch-manual-clean").addEventListener("click", () => {
      state.parseWarning = null;
      state.assessmentWarnings = [];
      state.declaredTotalAmount = null;
      state.needsManualEntry = false;
      state.quoteItems = state.quoteItems.map((qi) => ({
        ...qi,
        name: qi.name.replace(/（模糊）|\(模糊\)/g, "").trim() || "维修项目",
        description: "",
        confidence: 1.0,
        confirmed: true,
      }));
      updateWarningBannerUI();
      renderQuoteTable();
      const firstAmt = document.querySelector('#quote-items-tbody input[data-field="amount"]');
      if (firstAmt) firstAmt.focus();
      showToast("已切换为手动录入，请填写金额");
    });

    $("btn-add-line-item").addEventListener("click", () => {
      state.declaredTotalAmount = null;
      state.quoteItems.push({
        name: "",
        description: "",
        quantity: 1,
        unit: "次",
        unit_price: "",
        amount: "",
        confidence: 1.0,
        confirmed: true,
        lastEdited: "unit_price",
      });
      renderQuoteTable();
      const inputs = document.querySelectorAll('#quote-items-tbody input[data-field="name"]');
      if (inputs.length) inputs[inputs.length - 1].focus();
    });

    $("btn-add-discount-item").addEventListener("click", () => {
      state.declaredTotalAmount = null;
      state.quoteItems.push({
        name: "优惠减免",
        description: "整单优惠",
        quantity: 1,
        unit: "次",
        unit_price: "",
        amount: -50,
        confidence: 1.0,
        confirmed: true,
        lastEdited: "amount",
      });
      renderQuoteTable();
      scheduleRecalculation();
    });

    $("feedback-form").addEventListener("submit", handleFeedbackSubmit);

    // 物品信息
    $("item-category").addEventListener("change", (e) => {
      const cat = e.target.value;
      state.item.category = cat;
      const defaultLife = state.defaultLifeYears[cat] || 10;
      state.item.expected_life_years = defaultLife;
      $("item-life").value = defaultLife;
      scheduleRecalculation();
    });
    $("item-name").addEventListener("input", (e) => {
      state.item.name = e.target.value;
      scheduleRecalculation();
    });
    $("item-price").addEventListener("input", (e) => {
      state.item.purchase_price = e.target.value === "" ? "" : parseFloat(e.target.value);
      syncQuickPickerHighlights();
      scheduleRecalculation();
    });
    document.querySelectorAll("[data-set-price]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = parseFloat(btn.dataset.setPrice);
        state.item.purchase_price = val;
        $("item-price").value = val;
        syncQuickPickerHighlights();
        scheduleRecalculation();
      });
    });
    $("item-date").addEventListener("change", (e) => {
      state.item.purchase_date = e.target.value;
      syncQuickPickerHighlights();
      scheduleRecalculation();
    });
    $("item-life").addEventListener("input", (e) => {
      state.item.expected_life_years = e.target.value === "" ? "" : parseFloat(e.target.value);
      scheduleRecalculation();
    });
    $("item-repairs").addEventListener("input", (e) => {
      state.item.repair_count = parseInt(e.target.value || "0", 10);
      scheduleRecalculation();
    });
    $("item-brand-model").addEventListener("input", (e) => {
      state.item.brand_model = e.target.value;
      scheduleRecalculation();
    });
    $("item-warranty").addEventListener("input", (e) => {
      state.item.warranty = e.target.value;
      scheduleRecalculation();
    });

    document.querySelectorAll("[data-set-age]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const yrs = parseFloat(btn.dataset.setAge);
        state.item.purchase_date = yearsAgoISO(yrs);
        $("item-date").value = state.item.purchase_date;
        syncQuickPickerHighlights(yrs);
        scheduleRecalculation();
      });
    });

    // 结论卡 4 大按钮 & 话术区
    $("btn-open-sim-modal").addEventListener("click", openSimModal);
    $("btn-open-chat-modal").addEventListener("click", () => openChatModal());
    $("btn-open-family-modal").addEventListener("click", openFamilyModal);
    $("btn-read-conclusion").addEventListener("click", () => {
      if (state.assessment) speakText(buildElderSpokenScript(state.assessment), state.elderMode);
    });
    $("btn-open-bigcard").addEventListener("click", () => openBigCardModal());
    $("btn-copy-all-scripts").addEventListener("click", () => {
      if (!state.assessment) return;
      const all = (state.assessment.negotiate_questions || []).map((q, idx) => `${idx + 1}. ${q}`).join("\n");
      copyWithFeedback(all, null);
    });

    // 弹窗关闭与动作绑定
    $("btn-open-references").addEventListener("click", openReferencesModal);
    $("btn-close-references").addEventListener("click", closeReferencesModal);
    $("ref-modal-backdrop").addEventListener("click", closeReferencesModal);

    $("msb-share-btn").addEventListener("click", openFamilyModal);
    const jumpDecision = () => $("decision-section").scrollIntoView({ behavior: "smooth", block: "start" });
    $("msb-jump-decision").addEventListener("click", jumpDecision);
    $("msb-jump-decision").addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        jumpDecision();
      }
    });
    $("tab-family-text").addEventListener("click", () => setFamilyModalTab("text"));
    $("tab-family-poster").addEventListener("click", () => setFamilyModalTab("poster"));
    $("btn-generate-poster").addEventListener("click", () => setFamilyModalTab("poster"));
    $("btn-download-poster").addEventListener("click", downloadFamilyPoster);
    $("btn-close-family-modal").addEventListener("click", closeFamilyModal);
    $("family-modal-backdrop").addEventListener("click", closeFamilyModal);
    $("btn-speak-summary").addEventListener("click", () => {
      speakText($("family-summary-text").textContent || "", state.elderMode);
    });
    $("btn-copy-family-summary").addEventListener("click", () => {
      copyWithFeedback($("family-summary-text").textContent || "", $("btn-copy-family-summary"));
    });

    // 修换试算器弹窗
    $("btn-close-sim-modal").addEventListener("click", closeSimModal);
    $("sim-modal-backdrop").addEventListener("click", closeSimModal);
    $("btn-sim-restore").addEventListener("click", () => {
      state.sim = null;
      openSimModal();
    });

    // 帮我砍价弹窗
    $("btn-close-chat-modal").addEventListener("click", closeChatModal);
    $("chat-modal-backdrop").addEventListener("click", closeChatModal);
    document.querySelectorAll("[data-chat-tone]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.chatTone = btn.dataset.chatTone;
        document.querySelectorAll("[data-chat-tone]").forEach((b) => {
          b.classList.toggle("active", b.dataset.chatTone === state.chatTone);
        });
      });
    });
    $("btn-chat-send").addEventListener("click", () => sendChatQuestion($("chat-question-input").value));
    $("chat-question-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        sendChatQuestion($("chat-question-input").value);
      }
    });
    $("btn-chat-try").addEventListener("click", () => {
      const firstItem = state.assessment && state.assessment.quote_items[0] ? state.assessment.quote_items[0].name : "加氟";
      sendChatQuestion(`师傅说${firstItem}就得这个价，我该怎么问？`);
    });

    // 租房助手弹窗
    $("btn-close-rent-modal").addEventListener("click", closeRentModal);
    $("rent-modal-backdrop").addEventListener("click", closeRentModal);
    $("rent-form-grid").querySelectorAll("select, input").forEach((el) => {
      el.addEventListener("input", updateRentAdvice);
      el.addEventListener("change", updateRentAdvice);
    });
    $("btn-copy-rent-msg").addEventListener("click", () => {
      copyWithFeedback(state.rentLastMessage, $("btn-copy-rent-msg"));
    });
    $("btn-rent-start-case").addEventListener("click", () => {
      closeRentModal();
      runScenario("rent_student");
    });

    // 术语词典弹窗
    $("btn-close-glossary-modal").addEventListener("click", closeGlossaryModal);
    $("glossary-modal-backdrop").addEventListener("click", closeGlossaryModal);

    // 大字卡弹窗
    $("btn-close-bigcard").addEventListener("click", closeBigCardModal);
    $("bigcard-modal-backdrop").addEventListener("click", closeBigCardModal);
    $("btn-bigcard-speak").addEventListener("click", () => {
      speakText(state.bigCardQuestions[state.bigCardIndex] || "", true);
    });
    $("btn-bigcard-next").addEventListener("click", () => {
      if (!state.bigCardQuestions.length) return;
      state.bigCardIndex = (state.bigCardIndex + 1) % state.bigCardQuestions.length;
      renderBigCard();
    });

    // 悬浮朗读条
    $("btn-tts-pause").addEventListener("click", () => {
      if (!("speechSynthesis" in window)) return;
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
        $("btn-tts-pause").textContent = "暂停";
      } else {
        window.speechSynthesis.pause();
        $("btn-tts-pause").textContent = "继续";
      }
    });
    $("btn-tts-repeat").addEventListener("click", () => speakText(state.ttsText, state.ttsSlow));
    $("btn-tts-speed").addEventListener("click", () => speakText(state.ttsText, !state.ttsSlow));
    $("btn-tts-stop").addEventListener("click", stopSpeaking);

    // ESC 键关闭弹窗
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        ["family-modal", "references-modal", "sim-modal", "chat-modal", "rent-modal", "glossary-modal", "bigcard-modal"].forEach(
          (id) => $(id).classList.add("hidden")
        );
      }
    });

    window.addEventListener("hashchange", restoreFromHash);
  }

  async function init() {
    bindEvents();
    const path = window.location.pathname;
    if (path === "/senior") {
      applyElderMode(true, { persist: true, toast: false, syncUrl: false });
    } else if (path === "/standard") {
      applyElderMode(false, { persist: true, toast: false, syncUrl: false });
    } else {
      try {
        if (localStorage.getItem(ELDER_MODE_STORAGE_KEY) === "1") {
          applyElderMode(true, { persist: false, toast: false, syncUrl: false });
        }
      } catch {
        // ignore
      }
    }
    renderLocalFeedbackSummary();
    await loadPresets();
    await restoreFromHash();
  }

  init();
})();
