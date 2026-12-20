(() => {
  "use strict";

  const FEEDBACK_STORAGE_KEY = "mingjiadan_price_feedback_v1";
  const ELDER_MODE_STORAGE_KEY = "mingjiadan_elder_mode_v1";

  const state = {
    demoMode: true,
    elderMode: false,
    elderShowDetails: false,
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
    cityTier: "tier2",
    expandedBasisRows: new Set(),
    lastPosterDataUrl: "",
    item: {
      name: "客厅 1.5 匹变频空调",
      category: "空调",
      purchase_date: "",
      purchase_price: 3500,
      expected_life_years: 10,
      repair_count: 0,
    },
    quoteItems: [],
    assessment: null,
    recalcTimer: null,
    refFilter: "全部",
    pendingDeleteId: null,
    pendingDeleteTimer: null,
  };

  const $ = (id) => document.getElementById(id);

  const moneyFmt = new Intl.NumberFormat("zh-CN", {
    maximumFractionDigits: 2,
  });

  function formatMoney(num) {
    if (num === null || num === undefined || Number.isNaN(Number(num))) return "¥0";
    return `¥${moneyFmt.format(Number(num))}`;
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
    el._timer = setTimeout(() => el.classList.add("hidden"), 2400);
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

  function syncUrlHash(hash) {
    if (window.location.hash !== hash) {
      history.replaceState(null, "", hash);
    }
  }

  function switchPage(page, hashOverride = null) {
    stopSpeaking();
    stopVoiceRecording();
    if (page === "result") {
      $("upload-page").classList.add("hidden");
      $("result-page").classList.remove("hidden");
      $("mobile-sticky-bar").classList.remove("hidden");
      if (hashOverride) syncUrlHash(hashOverride);
      window.scrollTo({ top: 0 });
    } else {
      $("result-page").classList.add("hidden");
      $("mobile-sticky-bar").classList.add("hidden");
      $("upload-page").classList.remove("hidden");
      syncUrlHash("#upload");
      loadRecords();
      window.scrollTo({ top: 0 });
    }
  }

  function updateDemoModeUI() {
    $("demo-mode-toggle").checked = state.demoMode;
    $("demo-mode-label").textContent = state.demoMode ? "演示模式" : "AI 识别";
    $("dropzone-hint").textContent = state.demoMode
      ? "支持 JPG / PNG / WebP · 当前为演示模式，上传后立即返回预置结果"
      : "支持 JPG / PNG / WebP · 当前为 AI 识别模式，识别异常时自动转手动录入";
  }

  function updateActivePresetButtons() {
    document.querySelectorAll("[data-quick-preset]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.quickPreset === state.activePresetId);
    });
  }

  async function loadPresets() {
    try {
      const resp = await fetch("/api/presets");
      const data = await resp.json();
      state.demoMode = Boolean(data.demo_mode_default);
      state.categories = data.categories || state.categories;
      state.defaultLifeYears = data.default_life_years || state.defaultLifeYears;
      state.presets = data.presets || [];
      updateDemoModeUI();
      renderPresetDeck();
    } catch {
      showToast("加载样例失败，请检查服务是否已启动");
    }
  }

  function renderPresetDeck() {
    const list = $("preset-list");
    list.innerHTML = "";
    state.presets.forEach((preset) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "preset-btn";
      const statsHtml = String(preset.summary || "")
        .split("｜")
        .map((part) => `<span class="preset-stat">${escapeHtml(part.trim())}</span>`)
        .join("");
      btn.innerHTML = `
        <img class="preset-thumb" src="${escapeHtml(preset.sample_image_url)}" alt="${escapeHtml(preset.title)}报价单缩略图" width="56" height="70" />
        <span class="preset-body">
          <span class="preset-row-top">
            <span class="preset-name">${escapeHtml(preset.title)}</span>
            <span class="tag tag-${escapeHtml(preset.badge_tone)}">${escapeHtml(preset.badge)}</span>
          </span>
          <span class="preset-figures">${statsHtml}</span>
        </span>
        <span class="preset-arrow" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="9 18 15 12 9 6"/>
          </svg>
        </span>
      `;
      btn.addEventListener("click", () => runPresetDemo(preset.preset_id));
      list.appendChild(btn);
    });
  }

  async function runPresetDemo(presetId, { saveRecord = true } = {}) {
    const preset = state.presets.find((p) => p.preset_id === presetId);
    if (!preset) return;

    state.activePresetId = presetId;
    updateActivePresetButtons();

    const formData = new FormData();
    formData.append("demo_mode", "true");
    formData.append("preset_id", presetId);

    try {
      const resp = await fetch("/api/quote/parse", { method: "POST", body: formData });
      const parsed = await resp.json();
      applyParsedQuote(parsed, preset.item, {
        hash: `#preset/${presetId}`,
        saveRecord,
      });
    } catch {
      showToast("样例识别失败，请重试");
    }
  }

  async function uploadQuoteFile(file) {
    if (!file) return;
    const status = $("upload-status");
    status.textContent = state.demoMode
      ? `正在识别「${file.name}」…`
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
      state.activePresetId = parsed.suggested_preset_id || null;
      updateActivePresetButtons();
      applyParsedQuote(parsed, parsed.suggested_item || null, { hash: "#result" });
    } catch {
      status.classList.add("hidden");
      status.classList.remove("is-error");
      showToast("识别请求失败，已转为手动录入");
      startManualEntry($("quick-category").value);
    }
  }

  function applyParsedQuote(parsed, suggestedItem, { hash = "#result", saveRecord = true } = {}) {
    state.currentRecordId = null;
    state.rawImagePath = parsed.raw_image_path || "";
    state.parseWarning = parsed.warning || null;
    state.assessmentWarnings = [];
    state.declaredTotalAmount = parsed.total_amount !== null && parsed.total_amount !== undefined
      && Number.isFinite(Number(parsed.total_amount))
      ? Number(parsed.total_amount)
      : null;
    state.needsManualEntry = Boolean(parsed.needs_manual_entry);
    state.spokenSourceText = "";
    updateSpokenSourceBanner();

    if (suggestedItem) {
      state.item = {
        name: suggestedItem.name || "家用电器",
        category: suggestedItem.category || "空调",
        purchase_date: suggestedItem.purchase_date || yearsAgoISO(4),
        purchase_price: Number(suggestedItem.purchase_price || 3000),
        expected_life_years: Number(
          suggestedItem.expected_life_years || state.defaultLifeYears[suggestedItem.category] || 10
        ),
        repair_count: Number(suggestedItem.repair_count || 0),
      };
    } else {
      if (parsed.suggested_category && state.categories.includes(parsed.suggested_category)) {
        state.item.category = parsed.suggested_category;
        state.item.expected_life_years = state.defaultLifeYears[parsed.suggested_category] || 10;
        showToast(`已自动识别品类：${parsed.suggested_category}`);
      }
      if (!state.item.purchase_date) {
        state.item.purchase_date = yearsAgoISO(4);
      }
    }

    const items = Array.isArray(parsed.items) && parsed.items.length > 0
      ? parsed.items
      : [{ name: "", description: "", quantity: 1, unit_price: null, amount: null, confidence: 0.5 }];

    state.expandedBasisRows.clear();
    state.quoteItems = items.map((qi) => ({
      name: qi.name ?? "",
      description: qi.description ?? "",
      quantity: Number(qi.quantity || 1),
      unit_price: qi.unit_price === null || qi.unit_price === undefined ? "" : Number(qi.unit_price),
      amount: qi.amount === null || qi.amount === undefined ? "" : Number(qi.amount),
      confidence: qi.confidence === undefined ? 1.0 : Number(qi.confidence),
      lastEdited: "unit_price",
    }));

    syncItemFormFromState();
    updateImagePreviewUI();
    updateWarningBannerUI();
    switchPage("result", hash);
    renderQuoteTable();
    triggerAssessment(saveRecord);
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
    const defaultPrices = {
      空调: 3500,
      洗衣机: 2500,
      热水器: 1800,
      冰箱: 3200,
      油烟机: 2200,
    };

    state.activePresetId = null;
    updateActivePresetButtons();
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
    };
    state.expandedBasisRows.clear();
    state.quoteItems = [
      { name: "上门费", description: "", quantity: 1, unit_price: 100, amount: 100, confidence: 1.0, lastEdited: "unit_price" },
    ];

    syncItemFormFromState();
    updateImagePreviewUI();
    updateWarningBannerUI();
    switchPage("result", "#result");
    renderQuoteTable();
    triggerAssessment(true);
  }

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
      btn.classList.toggle("active", Number(btn.dataset.setPrice) === price);
    });

    const resolvedAge =
      ageYears !== null && Number.isFinite(ageYears)
        ? ageYears
        : estimateAgeYearsFromDate(state.item.purchase_date);

    if (resolvedAge !== null && Number.isFinite(resolvedAge)) {
      const rounded = Math.round(resolvedAge);
      const hint = $("age-picked-hint");
      if (hint) hint.textContent = `当前按约 ${resolvedAge} 年估算`;
      document.querySelectorAll("[data-set-age]").forEach((btn) => {
        const target = Number(btn.dataset.setAge);
        const match = target === 10 ? rounded >= 10 : Math.abs(resolvedAge - target) <= 0.4;
        btn.classList.toggle("active", match);
      });
    }
  }

  function syncItemFormFromState() {
    $("item-category").value = state.item.category;
    $("item-name").value = state.item.name;
    $("item-price").value = state.item.purchase_price;
    $("item-date").value = state.item.purchase_date;
    $("item-life").value = state.item.expected_life_years;
    $("item-repairs").value = state.item.repair_count;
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
    if (state.parseWarning || state.assessmentWarnings.length || state.needsManualEntry) {
      $("parse-warning-text").textContent =
        state.parseWarning || state.assessmentWarnings.join(" ") || "检测到部分项目置信度偏低或金额为空，请补填高亮单元格。";
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
  }

  function buildRangeCellHtml(ev, amountVal, idx) {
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
          ${escapeHtml(basis)}（更新：${escapeHtml(updated_at)}）
        </div>
      </div>
    `;
  }

  function buildVerdictCellHtml(qi, ev) {
    const isMissing = qi.amount === "" || qi.amount === null || Number.isNaN(Number(qi.amount));
    const lowConf = Number(qi.confidence) < 0.7;
    let html = "";

    if (isMissing) {
      html += `<span class="tag tag-warning">待补录金额</span>`;
    } else if (ev) {
      if (ev.verdict === "suspicious") {
        html += `<span class="tag tag-replace num">偏高 +${formatMoney(ev.overpay)}</span>`;
      } else if (ev.verdict === "normal") {
        html += `<span class="tag tag-normal">区间正常</span>`;
      } else {
        html += `<span class="tag tag-unknown">待核实</span>`;
      }
    } else {
      html += `<span class="tag tag-neutral">待评估</span>`;
    }

    if (lowConf) {
      html += `<span class="conf-sub num">置信度 ${Math.round(Number(qi.confidence) * 100)}%</span>`;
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
      const isLowConf = Number(qi.confidence) < 0.7 || isMissing;
      const isSuspicious = ev && ev.verdict === "suspicious";

      const tr = document.createElement("tr");
      if (isSuspicious) tr.classList.add("row-suspicious");
      else if (isLowConf) tr.classList.add("row-low-conf");

      tr.innerHTML = `
        <td data-col="name">
          <input type="text" class="cell-input" aria-label="收费项目名称" data-field="name" data-idx="${idx}" value="${escapeHtml(qi.name)}" placeholder="输入项目名…" autocomplete="off" />
        </td>
        <td data-col="desc">
          <input type="text" class="cell-input" aria-label="备注说明" data-field="description" data-idx="${idx}" value="${escapeHtml(qi.description)}" placeholder="可选备注…" autocomplete="off" />
        </td>
        <td data-col="qty">
          <div class="qty-stepper">
            <button type="button" class="qty-step-btn" data-qty-idx="${idx}" data-qty-delta="-1" aria-label="减少数量">−</button>
            <input type="number" class="cell-input is-num" aria-label="数量" min="0.5" step="0.5" inputmode="decimal" data-field="quantity" data-idx="${idx}" value="${qi.quantity}" autocomplete="off" />
            <button type="button" class="qty-step-btn" data-qty-idx="${idx}" data-qty-delta="1" aria-label="增加数量">+</button>
          </div>
        </td>
        <td data-col="unit">
          <input type="number" class="cell-input is-num ${isMissing ? "is-missing" : ""}" aria-label="单价" min="0" step="10" inputmode="decimal" data-field="unit_price" data-idx="${idx}" value="${qi.unit_price}" placeholder="待填" autocomplete="off" />
        </td>
        <td data-col="amount">
          <input type="number" class="cell-input is-num ${isMissing ? "is-missing" : ""}" aria-label="金额" min="0" step="10" inputmode="decimal" data-field="amount" data-idx="${idx}" value="${qi.amount}" placeholder="待补录" autocomplete="off" />
        </td>
        <td data-col="range">${buildRangeCellHtml(ev, qi.amount, idx)}</td>
        <td data-col="verdict">${buildVerdictCellHtml(qi, ev)}</td>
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

    tbody.querySelectorAll("input").forEach((input) => {
      input.addEventListener("input", handleQuoteCellInput);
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

    if (row.lastEdited === "amount" && row.amount !== "" && Number.isFinite(Number(row.amount))) {
      row.unit_price = Number((Number(row.amount) / row.quantity).toFixed(2));
      const unitInput = document.querySelector(`input[data-field="unit_price"][data-idx="${idx}"]`);
      if (unitInput) unitInput.value = row.unit_price;
    } else if (row.unit_price !== "" && Number.isFinite(Number(row.unit_price))) {
      row.amount = Number((row.quantity * Number(row.unit_price)).toFixed(2));
      const amtInput = document.querySelector(`input[data-field="amount"][data-idx="${idx}"]`);
      if (amtInput) amtInput.value = row.amount;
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
      if (field === "name") e.target.classList.remove("input-error");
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
        const qty = Number(row.quantity || 1);
        row.unit_price = qty > 0 ? Number((Number(val) / qty).toFixed(2)) : Number(val);
        const unitInput = document.querySelector(`input[data-field="unit_price"][data-idx="${idx}"]`);
        if (unitInput) {
          unitInput.value = row.unit_price;
          unitInput.classList.remove("is-missing");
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

    const priceInput = $("item-price");
    const priceMissing = !Number.isFinite(Number(state.item.purchase_price)) || Number(state.item.purchase_price) <= 0;
    priceInput.classList.toggle("input-error", priceMissing);

    const hasAnyName = state.quoteItems.some((qi) => String(qi.name || "").trim().length > 0);
    document.querySelectorAll('#quote-items-tbody input[data-field="name"]').forEach((inp) => {
      inp.classList.toggle("input-error", !hasAnyName);
    });

    if (issues.length > 0) {
      textEl.textContent = issues.join("；") + "。补全后将立即重算残值与结论。";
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
    state.recalcTimer = setTimeout(() => triggerAssessment(true), 200);
  }

  async function triggerAssessment(saveRecord = true) {
    const validItems = state.quoteItems
      .filter((qi) => String(qi.name || "").trim().length > 0)
      .map((qi) => ({
        name: String(qi.name).trim(),
        description: String(qi.description || "").trim(),
        quantity: Number(qi.quantity) > 0 ? Number(qi.quantity) : 1,
        unit_price: qi.unit_price === "" || Number.isNaN(Number(qi.unit_price)) ? null : Number(qi.unit_price),
        amount: qi.amount === "" || Number.isNaN(Number(qi.amount)) ? null : Number(qi.amount),
        confidence: Number.isFinite(Number(qi.confidence)) ? Number(qi.confidence) : 1.0,
      }));

    const purchasePrice = Number(state.item.purchase_price);
    const expectedLife = Number(state.item.expected_life_years);
    const issues = [];
    if (validItems.length === 0) issues.push("请至少填写一项「收费项目名称」");
    if (!Number.isFinite(purchasePrice) || purchasePrice <= 0) issues.push("请填写大于 0 的「当年大概购买价」");
    if (!state.item.purchase_date) issues.push("请选择「大概使用年限」或「精确购买日期」");

    if (!updateValidationState(issues)) {
      return;
    }

    const payload = {
      item: {
        name: String(state.item.name || "家用电器").trim() || "家用电器",
        category: state.item.category,
        purchase_date: state.item.purchase_date,
        purchase_price: purchasePrice,
        expected_life_years: Number.isFinite(expectedLife) && expectedLife > 0 ? expectedLife : null,
        repair_count: Math.max(0, parseInt(state.item.repair_count || 0, 10) || 0),
      },
      quote_items: validItems,
      total_amount: state.declaredTotalAmount,
      raw_image_path: state.rawImagePath,
      city_tier: state.cityTier,
      save_record: saveRecord,
      record_id: state.currentRecordId,
    };

    try {
      const resp = await fetch("/api/assess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) return;
      const data = await resp.json();
      state.assessment = data;
      state.assessmentWarnings = data.warnings || [];
      updateWarningBannerUI();
      if (data.record_id) {
        state.currentRecordId = data.record_id;
        if (!state.activePresetId) {
          syncUrlHash(`#record/${data.record_id}`);
        }
      }
      renderAssessment(data);
      refreshQuoteTableVerdicts(data);
    } catch {
      showToast("评估计算失败，请检查输入");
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
      const isLowConf = Number(qi.confidence) < 0.7 || isMissing;
      tr.classList.toggle("row-suspicious", ev.verdict === "suspicious");
      tr.classList.toggle("row-low-conf", ev.verdict !== "suspicious" && isLowConf);

      const cells = tr.querySelectorAll("td");
      if (cells.length >= 7) {
        cells[5].innerHTML = buildRangeCellHtml(ev, qi.amount, idx);
        cells[6].innerHTML = buildVerdictCellHtml(qi, ev);
      }
    });
    bindBasisToggleButtons(tbody);
  }

  function renderAssessment(data) {
    const { decision, depreciation, replace_reference } = data;

    const saveBadge = $("save-status-badge");
    if (data.record_id) {
      saveBadge.textContent = `已保存记录 #${data.record_id}`;
      saveBadge.classList.add("saved");
    } else {
      saveBadge.textContent = "实时试算";
      saveBadge.classList.remove("saved");
    }

    // Quote summary footer
    $("quote-total-display").textContent = formatMoney(decision.total_quote_amount);
    $("quote-overpay-display").textContent = formatMoney(decision.estimated_overpay);
    $("overpay-summary-box").classList.toggle("has-overpay", decision.estimated_overpay > 0);

    // Depreciation card
    $("dep-age").textContent = `${depreciation.age_years} 年`;
    $("dep-residual").textContent = formatMoney(depreciation.residual_value);
    $("dep-remaining").textContent = `${depreciation.remaining_years} 年`;
    syncQuickPickerHighlights(depreciation.age_years);
    const lifePct = Math.min(100, Math.round((depreciation.age_years / depreciation.expected_life_years) * 100));
    $("dep-bar-fill").style.width = `${lifePct}%`;
    $("dep-bar-text").textContent = `${depreciation.age_years} / ${depreciation.expected_life_years} 年`;

    // Verdict sheet
    const card = $("decision-section");
    card.classList.remove("tone-replace", "tone-negotiate", "tone-repair");
    card.classList.add(`tone-${decision.suggestion}`);

    $("decision-label").textContent = decision.suggestion_label;
    $("decision-rule-id").textContent = `规则 ${decision.rule_id}`;
    $("decision-percent").textContent = `${decision.repair_to_residual_percent}%`;
    $("decision-reason").textContent = decision.reason;

    const historyWarnBox = $("repair-history-warning");
    if (decision.repair_history_warning) {
      $("repair-history-warning-text").textContent = decision.repair_history_warning;
      historyWarnBox.classList.remove("hidden");
    } else {
      historyWarnBox.classList.add("hidden");
    }

    $("kpi-quote").textContent = formatMoney(decision.total_quote_amount);
    $("kpi-residual").textContent = formatMoney(depreciation.residual_value);
    $("kpi-percent").textContent = `${decision.repair_to_residual_percent}%`;
    $("kpi-overpay").textContent = formatMoney(decision.estimated_overpay);
    $("kpi-overpay-card").classList.toggle("has-overpay", decision.estimated_overpay > 0);

    // Mobile sticky verdict bar
    const msb = $("mobile-sticky-bar");
    msb.classList.remove("tone-replace", "tone-negotiate", "tone-repair");
    msb.classList.add(`tone-${decision.suggestion}`);
    $("msb-verdict").textContent = decision.suggestion_label;
    $("msb-ratio").textContent = `${decision.repair_to_residual_percent}%`;
    const overpayPart = decision.estimated_overpay > 0 ? ` · 多花 ${formatMoney(decision.estimated_overpay)}` : "";
    $("msb-sub").textContent = `报价 ${formatMoney(decision.total_quote_amount)} · 残值 ${formatMoney(depreciation.residual_value)}${overpayPart}`;

    // Ruler needle
    const clampedPct = Math.max(0, Math.min(100, decision.repair_to_residual_percent));
    $("gauge-marker").style.left = `${clampedPct}%`;
    $("gauge-marker-label").textContent = `${decision.repair_to_residual_percent}%`;

    const refBar = $("replace-ref-bar");
    if (replace_reference && decision.annual_replace_cost_low !== null) {
      refBar.innerHTML = `
        <strong>换新成本参考：</strong>${escapeHtml(replace_reference.note)}
        <strong class="num">${formatMoney(replace_reference.low)}–${formatMoney(replace_reference.high)}</strong>，
        按预期寿命 <span class="num">${depreciation.expected_life_years}</span> 年折算，换新年均约
        <strong class="num">${formatMoney(decision.annual_replace_cost_low)}–${formatMoney(decision.annual_replace_cost_high)} / 年</strong>。
      `;
      refBar.classList.remove("hidden");
    } else {
      refBar.classList.add("hidden");
    }

    renderVerdictBasisDetails(data);
    renderElderHero(data);
    syncFeedbackItemSuggestions(data);

    // Scripts
    const abnormalList = $("abnormal-scripts-list");
    abnormalList.innerHTML = "";
    const abnormalScripts = data.abnormal_item_scripts || [];
    if (abnormalScripts.length === 0) {
      abnormalList.innerHTML = `<li class="dialogue-card"><span>当前没有超出参考上限的异常项目，可结合下方常规问题与师傅确认细节。</span></li>`;
    } else {
      abnormalScripts.forEach((text) => abnormalList.appendChild(createDialogueCard(text, true)));
    }

    const conclusionList = $("conclusion-scripts-list");
    conclusionList.innerHTML = "";
    const conclusionScripts = (data.negotiate_questions || []).slice(abnormalScripts.length);
    conclusionScripts.forEach((text) => conclusionList.appendChild(createDialogueCard(text, false)));

    // Checklist
    $("checklist-title").textContent = `${data.item.category}现场验收清单`;
    const checklistEl = $("acceptance-checklist");
    checklistEl.innerHTML = "";
    const checklist = data.acceptance_checklist || [];
    checklist.forEach((itemText, idx) => {
      const li = document.createElement("li");
      li.innerHTML = `
        <label>
          <input type="checkbox" data-check-idx="${idx}" />
          <span>${escapeHtml(itemText)}</span>
        </label>
      `;
      const cb = li.querySelector("input");
      cb.addEventListener("change", () => {
        li.classList.toggle("checked", cb.checked);
        updateChecklistProgress();
      });
      checklistEl.appendChild(li);
    });
    updateChecklistProgress();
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

    body.innerHTML = `
      <div>
        <div class="basis-block-title">1. 直线折旧计算与行业寿命标准</div>
        <div class="num">
          当前估算残值 = ${formatMoney(depreciation.purchase_price)} × max(0.1, 1 − ${depreciation.age_years} ÷ ${
            depreciation.expected_life_years
          }) = <strong>${formatMoney(depreciation.residual_value)}</strong>（剩余预期寿命 ${depreciation.remaining_years} 年）
        </div>
        <div>默认预期寿命参考中国家用电器协会《家用电器安全使用年限》团体标准。</div>
      </div>
      <div>
        <div class="basis-block-title">2. 四条固定决策规则（当前触发：${escapeHtml(decision.rule_id)}）</div>
        <div class="basis-rules-grid">
          ${rules
            .map(
              (r) =>
                `<div class="basis-rule-pill ${r.id === decision.rule_id ? "is-active" : ""}">${escapeHtml(
                  r.text
                )}</div>`
            )
            .join("")}
        </div>
      </div>
      <div>
        <div class="basis-block-title">3. 本次命中的参考价出处</div>
        ${sourcesHtml}
      </div>
    `;
  }

  function syncFeedbackItemSuggestions(data) {
    const dl = $("fb-item-suggestions");
    const input = $("fb-item-name");
    if (!dl || !input) return;
    const names = (data.quote_items || []).map((qi) => qi.name).filter(Boolean);
    dl.innerHTML = names.map((n) => `<option value="${escapeHtml(n)}"></option>`).join("");
    if (!input.value && names.length > 0) {
      input.value = names[0];
    }
  }

  function loadLocalFeedbacks() {
    try {
      const raw = localStorage.getItem(FEEDBACK_STORAGE_KEY);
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
      // Ignore storage quota errors
    }
    return trimmed;
  }

  function renderLocalFeedbackSummary() {
    const list = loadLocalFeedbacks();
    const badge = $("feedback-count-badge");
    if (badge) {
      badge.textContent = `本机已记录 ${list.length} 条`;
    }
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
          <span><strong>${escapeHtml(fb.category)} · ${escapeHtml(fb.item_name)}</strong>（${escapeHtml(fb.city)}）</span>
          <span class="num">${formatMoney(fb.actual_amount)} · ${fb.synced ? "已同步" : "本地暂存"}</span>
        </div>`
      )
      .join("");
  }

  async function handleFeedbackSubmit(e) {
    e.preventDefault();
    const itemName = String($("fb-item-name").value || "").trim();
    const city = String($("fb-city").value || "").trim();
    const actualAmount = parseFloat($("fb-amount").value);
    const statusEl = $("feedback-status");

    if (!itemName || !city || !Number.isFinite(actualAmount) || actualAmount <= 0) {
      statusEl.textContent = "请完整填写维修项目、所在城市和大于 0 的实际成交金额。";
      statusEl.classList.remove("hidden");
      return;
    }

    const payload = {
      category: state.item.category,
      item_name: itemName,
      city,
      actual_amount: actualAmount,
    };

    try {
      const resp = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (resp.ok) {
        const res = await resp.json();
        saveLocalFeedback({ ...payload, synced: true, created_at: new Date().toLocaleDateString("zh-CN") });
        renderLocalFeedbackSummary();
        const countPart = res && res.feedback_count ? `（该项目累计 ${res.feedback_count} 条实测反馈）` : "";
        statusEl.textContent = `感谢反馈！实际成交价已提交并用于后续行情校准${countPart}。`;
        statusEl.classList.remove("hidden");
        $("fb-amount").value = "";
        showToast("实测价格已提交");
        return;
      }
      throw new Error(`HTTP ${resp.status}`);
    } catch {
      const list = saveLocalFeedback({ ...payload, synced: false, created_at: new Date().toLocaleDateString("zh-CN") });
      renderLocalFeedbackSummary();
      statusEl.textContent = `已本地记录，待后端接口上线后同步（本机已暂存 ${list.length} 条实测反馈）。`;
      statusEl.classList.remove("hidden");
      $("fb-amount").value = "";
      showToast("已本地记录，待后端同步");
    }
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    const lines = [];
    const closingPunct = new Set("，。、！？：；））」』》】%");
    const paragraphs = String(text || "").split("\n");

    for (const para of paragraphs) {
      // Keep currency/number/word runs atomic so ¥400 or ¥1200 never splits mid-number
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
    };
    const tone = toneColors[decision.suggestion] || toneColors.replace;

    // Pre-measure wrapped lines using a scratch canvas
    const scratch = document.createElement("canvas");
    const mctx = scratch.getContext("2d");

    mctx.font = `500 22px ${fontSans}`;
    const reasonLines = wrapCanvasText(mctx, decision.reason, INNER - 48);

    mctx.font = `500 22px ${fontSans}`;
    const questionBlocks = questions.map((q, idx) =>
      wrapCanvasText(mctx, `${idx + 1}. ${q}`, INNER - 48)
    );

    // Calculate dynamic total height
    let totalH = 128; // header
    totalH += 24;
    const verdictCardH = 126 + reasonLines.length * 32 + 128;
    totalH += verdictCardH + 22;

    const overpayCardH = suspicious.length > 0 ? 78 + suspicious.length * 64 + 16 : 86;
    totalH += overpayCardH + 22;

    const qTextH = questionBlocks.reduce((acc, lines) => acc + lines.length * 32 + 18, 0);
    const qCardH = 74 + Math.max(40, qTextH) + 16;
    totalH += qCardH + 92; // footer

    const canvas = document.createElement("canvas");
    canvas.width = W * SCALE;
    canvas.height = totalH * SCALE;
    const ctx = canvas.getContext("2d");
    ctx.scale(SCALE, SCALE);

    // Background
    ctx.fillStyle = "#f7f7f5";
    ctx.fillRect(0, 0, W, totalH);

    // Top Header Banner
    ctx.fillStyle = "#0f514e";
    ctx.fillRect(0, 0, W, 128);
    ctx.fillStyle = "#ffffff";
    ctx.font = `700 32px ${fontSans}`;
    ctx.fillText("明价单 · 家电维修核价单", PAD, 58);
    ctx.fillStyle = "#cce6e4";
    ctx.font = `500 20px ${fontSans}`;
    const todayStr = new Date().toLocaleDateString("zh-CN");
    ctx.fillText(`${item.name}（${item.category} · 约用 ${depreciation.age_years} 年） · ${todayStr}`, PAD, 96);

    let y = 152;

    // 1. Verdict Card
    drawRoundedRect(ctx, PAD, y, INNER, verdictCardH, 16);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = tone.border;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Left accent strip
    drawRoundedRect(ctx, PAD, y, 8, verdictCardH, 4);
    ctx.fillStyle = tone.fg;
    ctx.fill();

    ctx.fillStyle = "#71767f";
    ctx.font = `600 18px ${fontSans}`;
    ctx.fillText("综合核价结论", PAD + 28, y + 40);

    ctx.fillStyle = tone.fg;
    ctx.font = `700 44px ${fontSans}`;
    ctx.fillText(decision.suggestion_label, PAD + 28, y + 96);

    // Ratio pill on top right
    ctx.textAlign = "right";
    ctx.fillStyle = "#71767f";
    ctx.font = `600 18px ${fontSans}`;
    ctx.fillText("维修报价占残值", W - PAD - 24, y + 40);
    ctx.fillStyle = tone.fg;
    ctx.font = `700 44px ${fontMono}`;
    ctx.fillText(`${decision.repair_to_residual_percent}%`, W - PAD - 24, y + 96);
    ctx.textAlign = "left";

    // Reason lines
    ctx.fillStyle = "#111315";
    ctx.font = `500 22px ${fontSans}`;
    let ry = y + 136;
    reasonLines.forEach((line) => {
      ctx.fillText(line, PAD + 28, ry);
      ry += 32;
    });

    // 4 KPI tiles inside verdict card
    const kpiY = ry + 14;
    const kpiGap = 12;
    const kpiW = (INNER - 56 - kpiGap * 3) / 4;
    const kpis = [
      { label: "维修报价", val: formatMoney(decision.total_quote_amount), danger: false },
      { label: "估算残值", val: formatMoney(depreciation.residual_value), danger: false },
      { label: "占残值比", val: `${decision.repair_to_residual_percent}%`, danger: false },
      { label: "预估多花", val: formatMoney(decision.estimated_overpay), danger: decision.estimated_overpay > 0 },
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
      ctx.font = `700 26px ${fontMono}`;
      ctx.fillText(k.val, kx + 14, kpiY + 66);
    });

    y += verdictCardH + 22;

    // 2. Overpriced Items Card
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
        ? `偏高收费明细（按高值计多报约 ${formatMoney(decision.estimated_overpay)}）`
        : "各项报价未发现明显高于常见参考区间",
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
        ctx.font = `700 21px ${fontMono}`;
        ctx.fillText(
          `报 ${formatMoney(qi.amount)}（常见 ${formatMoney(qi.ref_range.low)}–${formatMoney(
            qi.ref_range.high
          )} · 高出 ${formatMoney(qi.overpay)}）`,
          W - PAD - 40,
          iy + 34
        );
        ctx.textAlign = "left";
        iy += 64;
      });
    }

    y += overpayCardH + 22;

    // 3. Spoken Questions Card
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

    // Footer
    ctx.fillStyle = "#71767f";
    ctx.font = `500 17px ${fontSans}`;
    ctx.textAlign = "center";
    ctx.fillText(
      "依据《家用电器安全使用年限》标准与公开维修平台参考价估算 · 仅供参考",
      W / 2,
      totalH - 36
    );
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
    link.download = `明价单_${cat}_${verdict}.png`;
    link.href = state.lastPosterDataUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast("核价长图已开始保存");
  }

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
        container.innerHTML = `<div class="empty-ledger">还没有评估记录。点上方任意样例单，或上传一张报价单开始核查。</div>`;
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
                       <path d="M10 11v6"/>
                       <path d="M14 11v6"/>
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
            showToast("记录已删除");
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
      state.activePresetId = null;
      updateActivePresetButtons();
      state.currentRecordId = data.record_id;
      state.rawImagePath = data.raw_image_path || "";
      state.parseWarning = null;
      state.declaredTotalAmount = data.declared_total_amount;
      state.assessmentWarnings = data.warnings || [];
      state.needsManualEntry = false;
      state.spokenSourceText = "";
      updateSpokenSourceBanner();
      state.item = { ...data.item };
      state.quoteItems = data.quote_items.map((qi) => ({
        name: qi.name,
        description: qi.description,
        quantity: qi.quantity,
        unit_price: qi.unit_price,
        amount: qi.amount,
        confidence: qi.confidence,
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

  async function openReferencesModal() {
    $("references-modal").classList.remove("hidden");
    renderRefFilters();
    await loadReferencesTable(state.refFilter === "全部" ? "" : state.refFilter);
    $("btn-close-references").focus();
  }

  function closeReferencesModal() {
    $("references-modal").classList.add("hidden");
  }

  function stopSpeaking() {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    const label = $("btn-speak-label");
    if (label) label.textContent = "语音朗读一遍";
    const elderLabel = $("btn-elder-speak-label");
    if (elderLabel) elderLabel.textContent = "大声读给我听";
  }

  function applyElderMode(enabled, { persist = true, toast = false } = {}) {
    state.elderMode = Boolean(enabled);
    document.body.classList.toggle("elder-mode", state.elderMode);
    const btn = $("btn-elder-mode");
    if (btn) {
      btn.setAttribute("aria-pressed", String(state.elderMode));
    }
    const lbl = $("elder-mode-label");
    if (lbl) {
      lbl.textContent = state.elderMode ? "已开长辈版" : "长辈大字版";
    }
    const lblMobile = $("elder-mode-label-mobile");
    if (lblMobile) {
      lblMobile.textContent = state.elderMode ? "已开长辈" : "长辈版";
    }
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
        // Ignore storage restrictions
      }
    }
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
      btn.textContent = state.elderShowDetails
        ? "收起明细，回到大字结论"
        : "展开查看 / 修改具体项目和买价";
    }
    if (state.elderShowDetails) {
      const qs = $("quote-section");
      if (qs) qs.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function buildElderSpokenScript(data) {
    const { item, decision, depreciation, quote_items } = data;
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
      `您好，帮您核完价了。结论是：${verdictSpoken}。`,
      `师傅一共报了 ${total} 块钱，您这台${item.category}现在大概还值 ${residual} 块钱，维修费占了残值的 ${decision.repair_to_residual_percent}%。`,
    ];
    if (overpay > 0) {
      const itemNames = flagged.map((f) => f.name).slice(0, 2).join("和");
      parts.push(
        itemNames
          ? `其中${itemNames}比常见价偏高，一共多算了大概 ${overpay} 块钱。`
          : `其中有项目比常见价多算了大概 ${overpay} 块钱。`
      );
    }
    if (decision.suggestion !== "repair" || overpay >= 200) {
      parts.push(
        "建议您先别急着付钱，可以直接跟师傅说：师傅您稍等，这电器是孩子买的，他让我先把报价发他看一眼，您先别拆机。"
      );
    } else {
      parts.push("修完记得当场通电试一下，没问题再付款。");
    }
    return parts.join("");
  }

  function renderElderHero(data) {
    const hero = $("elder-verdict-hero");
    if (!hero || !data) return;
    const { item, decision, depreciation, quote_items } = data;

    hero.classList.remove("tone-replace", "tone-negotiate", "tone-repair");
    hero.classList.add(`tone-${decision.suggestion}`);

    const badgeMap = {
      replace: "高价预警 · 不建议修",
      negotiate: "报价偏高 · 先砍价",
      repair: "价格合理 · 可以修",
    };
    const headlineMap = {
      replace: "建议直接换新",
      negotiate: "先砍价再决定修",
      repair: "可以放心修",
    };

    $("elder-verdict-badge").textContent = badgeMap[decision.suggestion] || "核查结论";
    $("elder-device-name").textContent = `${item.category} · 已用约 ${depreciation.age_years} 年`;
    $("elder-verdict-word").textContent = headlineMap[decision.suggestion] || decision.suggestion_label;

    const totalText = formatMoney(decision.total_quote_amount);
    const residualText = formatMoney(depreciation.residual_value);
    const overpayVal = Number(decision.estimated_overpay || 0);
    const overpayText = overpayVal > 0 ? `，其中偏贵项多算了约 ${formatMoney(overpayVal)}` : "";

    let plainSummary = "";
    if (decision.suggestion === "replace") {
      plainSummary = `师傅报 ${totalText}，这台${item.category}现在大概只值 ${residualText}（维修费占了 ${decision.repair_to_residual_percent}%）${overpayText}，修起来不划算。`;
    } else if (decision.suggestion === "negotiate") {
      plainSummary = `师傅报 ${totalText}，这台${item.category}大概还值 ${residualText}（占比 ${decision.repair_to_residual_percent}%）${overpayText}，建议把价格谈下来再修。`;
    } else {
      plainSummary = `师傅报 ${totalText}，这台${item.category}大概还值 ${residualText}（占比 ${decision.repair_to_residual_percent}%），价格在常见范围内，可以修。`;
    }
    $("elder-plain-summary").textContent = plainSummary;

    $("elder-kpi-quote").textContent = totalText;
    $("elder-kpi-residual").textContent = residualText;
    $("elder-kpi-overpay").textContent = overpayVal > 0 ? formatMoney(overpayVal) : "未超常见价";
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
          const over = qi.overpay_amount > 0 ? `，多算约 ${formatMoney(qi.overpay_amount)}` : "";
          return `<li><strong>${escapeHtml(qi.name)}</strong>：师傅报 <strong class="num">${formatMoney(
            qi.amount
          )}</strong>（${refRange}${over}）</li>`;
        })
        .join("");
      abBox.classList.remove("hidden");
    } else {
      abList.innerHTML = "";
      abBox.classList.add("hidden");
    }
  }

  function toggleElderSpeak() {
    if (!("speechSynthesis" in window)) {
      showToast("当前浏览器暂不支持语音朗读");
      return;
    }
    if (!state.assessment) return;
    const synth = window.speechSynthesis;
    if (synth.speaking) {
      stopSpeaking();
      return;
    }
    const text = buildElderSpokenScript(state.assessment);
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "zh-CN";
    utter.rate = 0.88;
    utter.onend = () => stopSpeaking();
    utter.onerror = () => stopSpeaking();
    const elderLabel = $("btn-elder-speak-label");
    if (elderLabel) elderLabel.textContent = "停止朗读";
    synth.speak(utter);
  }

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
        if (current === 0 && unit === 10 && total === 0) {
          current = 1;
        }
        total += current * unit;
        current = 0;
        lastUnit = unit;
      }
    }
    if (current > 0) {
      if (hasUnit && lastUnit >= 100 && !str.includes("零")) {
        total += current * (lastUnit / 10);
      } else {
        total += current;
      }
    }
    return total;
  }

  function normalizeChineseNumbers(raw) {
    let text = String(raw || "");
    text = text.replace(/([一二两三四五六七八九十])年半/g, (_, n) => `${chineseNumToArabic(n) + 0.5}年`);
    text = text.replace(/半年/g, "0.5年");
    text = text.replace(/([一二两三四五六七八九十百千万零〇]+)(?=\s*(?:块钱?|元|买|购|入|收|年|米|个|套|根|压|斤|组|片|台|左右|多|上下|[，,、。；;\s]|$))/g, (match) => {
      if (match.length === 1 && !/[一二两三四五六七八九十]/.test(match)) return match;
      const val = chineseNumToArabic(match);
      return val > 0 ? String(val) : match;
    });
    return text;
  }

  function parseSpokenQuote(rawText) {
    const original = String(rawText || "").trim();
    if (!original) {
      return { ok: false, reason: "请先说出或输入师傅的口头报价" };
    }
    const text = normalizeChineseNumbers(original);

    // 1. Detect category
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
    const defaultNames = {
      空调: "家用空调",
      洗衣机: "家用洗衣机",
      热水器: "家用热水器",
      冰箱: "家用冰箱",
      油烟机: "厨房油烟机",
    };

    // 2. Extract age & purchase price, and remove those clauses before line-item parsing
    let working = text;
    let ageYears = 4;
    let inferredAge = true;
    const ageRe = /(?:已经?|大概|大约|差不多)?(?:用了|使用|买了|买来|用了快|快)\s*(\d+(?:\.\d+)?)\s*年(?:多|左右)?/;
    const ageMatch = working.match(ageRe);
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
    const pricePatterns = [
      /(?:当年|原价|买的时候|买成|花了|购入|新机|买价)\s*(?:大概|大约|差不多|花了)?\s*(\d+(?:\.\d+)?)\s*(?:块钱?|元)?(?:买的|购入|入手)?/,
      /(\d+(?:\.\d+)?)\s*(?:块钱?|元)?\s*(?:买的|购入|入手)/,
    ];
    for (const re of pricePatterns) {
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

    // Focus on part after "师傅说/报价/要" if present, while preserving items before it if none after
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
      // Extract optional quantity + unit like "3米" / "2个"
      let quantity = 1;
      let unitNote = "";
      let cleanedSeg = seg;
      const qtyMatch = cleanedSeg.match(/(\d+(?:\.\d+)?)\s*(米|个|套|根|压|斤|组|片|台)/);
      if (qtyMatch) {
        const qVal = parseFloat(qtyMatch[1]);
        if (Number.isFinite(qVal) && qVal > 0 && qVal <= 50) {
          quantity = qVal;
          unitNote = `${qVal}${qtyMatch[2]}`;
          cleanedSeg = cleanedSeg.replace(qtyMatch[0], " ");
        }
      }

      // Extract money amount (last numeric value in the segment)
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

      if (!namePart) {
        namePart = "维修项目";
      }

      const unitPrice = Math.round((amount / quantity) * 100) / 100;
      items.push({
        name: namePart,
        description: unitNote ? `口头报价 · ${unitNote}` : "口头报价",
        quantity,
        unit_price: unitPrice,
        amount,
        confidence: 1.0,
        lastEdited: "amount",
      });
    });

    if (items.length === 0 && fallbackTotal) {
      items.push({
        name: "综合维修报价",
        description: "师傅口头总报价",
        quantity: 1,
        unit_price: fallbackTotal,
        amount: fallbackTotal,
        confidence: 0.9,
        lastEdited: "amount",
      });
    }

    if (items.length === 0) {
      // Last resort: check if there's any standalone amount left in working text
      const anyNum = working.match(/(\d+(?:\.\d+)?)\s*(?:块钱?|元)?/);
      if (anyNum) {
        const amt = parseFloat(anyNum[1]);
        if (Number.isFinite(amt) && amt > 0) {
          items.push({
            name: "综合维修报价",
            description: "师傅口头报价",
            quantity: 1,
            unit_price: amt,
            amount: amt,
            confidence: 0.85,
            lastEdited: "amount",
          });
        }
      }
    }

    if (items.length === 0) {
      return {
        ok: false,
        reason: "还没听出具体金额，例如可以说「换主板800、加氟300」",
      };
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
        // Ignore stop errors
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
        statusEl.textContent =
          "当前浏览器暂不支持麦克风语音识别，您可以直接点下方示例体验，或用手机输入法语音键说完点「听懂了，立即查价」。";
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

      const btn = $("btn-voice-record");
      if (btn) {
        btn.classList.add("is-listening");
        btn.setAttribute("aria-pressed", "true");
      }
      const lbl = $("voice-record-label");
      if (lbl) lbl.textContent = "正在听您说… 说完点一下停止";

      const baseText = $("voice-transcript").value.trim();
      rec.onresult = (event) => {
        let spoken = "";
        for (let i = 0; i < event.results.length; i += 1) {
          spoken += event.results[i][0].transcript;
        }
        $("voice-transcript").value = baseText ? `${baseText}，${spoken}` : spoken;
        updateVoiceLivePreview();
      };
      rec.onerror = (event) => {
        stopVoiceRecording();
        if (statusEl) {
          statusEl.textContent =
            event.error === "not-allowed"
              ? "未开启麦克风权限。您可以点下方示例体验，或用手机输入法语音键输入。"
              : "刚才没听清，可以再点一次重说，或直接点下方示例试试。";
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
      if (statusEl) {
        statusEl.textContent = "语音启动失败，请直接打字或点下方示例体验。";
        statusEl.classList.remove("hidden");
      }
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
    state.activePresetId = null;
    updateActivePresetButtons();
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
    };
    state.expandedBasisRows.clear();
    state.quoteItems = parsed.items;

    syncItemFormFromState();
    updateImagePreviewUI();
    updateWarningBannerUI();
    updateSpokenSourceBanner();
    switchPage("result", "#result");
    renderQuoteTable();
    triggerAssessment(true);
    showToast(`已从口头报价提取 ${parsed.items.length} 项明细`);
  }

  function openFamilyModal() {
    if (!state.assessment || !state.assessment.family_summary) {
      showToast("请先完成一次核价评估");
      return;
    }
    $("family-summary-text").textContent = state.assessment.family_summary;
    const speakBtn = $("btn-speak-summary");
    if (speakBtn) {
      speakBtn.classList.toggle("hidden", !("speechSynthesis" in window));
    }
    stopSpeaking();
    setFamilyModalTab("text");
    $("family-modal").classList.remove("hidden");
    $("btn-copy-family-summary").focus();
  }

  function closeFamilyModal() {
    stopSpeaking();
    $("family-modal").classList.add("hidden");
  }

  function toggleSpeakSummary() {
    if (!("speechSynthesis" in window)) return;
    const synth = window.speechSynthesis;
    if (synth.speaking) {
      stopSpeaking();
      return;
    }
    const text = $("family-summary-text").textContent || "";
    if (!text) return;
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "zh-CN";
    utter.rate = 0.88;
    utter.onend = () => stopSpeaking();
    utter.onerror = () => stopSpeaking();
    $("btn-speak-label").textContent = "停止朗读";
    synth.speak(utter);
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
              ${
                Number(r.feedback_count || 0) > 0
                  ? `<div class="alias-sub">含 ${Number(r.feedback_count)} 条实测反馈</div>`
                  : ""
              }
            </td>
            <td>${escapeHtml(r.basis)}</td>
            <td class="num">${escapeHtml(r.updated_at)}</td>
          </tr>`
        )
        .join("");
    } catch {
      tbody.innerHTML = `<tr><td colspan="5">参考价目表加载失败</td></tr>`;
    }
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
      if (panel) {
        panel.classList.toggle("hidden", !isActive);
      }
    });
    if (activeTab !== "voice") {
      stopVoiceRecording();
    }
  }

  async function restoreFromHash() {
    const hash = window.location.hash || "";
    if (hash.startsWith("#preset/")) {
      const pid = hash.slice("#preset/".length);
      if (state.presets.some((p) => p.preset_id === pid)) {
        await runPresetDemo(pid, { saveRecord: false });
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

  function bindEvents() {
    $("brand-home").addEventListener("click", () => switchPage("upload"));
    $("btn-back-upload").addEventListener("click", () => switchPage("upload"));

    $("btn-elder-mode").addEventListener("click", () => {
      applyElderMode(!state.elderMode, { persist: true, toast: true });
    });
    $("btn-elder-toggle-details").addEventListener("click", toggleElderDetails);
    $("btn-elder-speak").addEventListener("click", toggleElderSpeak);
    $("btn-elder-poster").addEventListener("click", () => {
      openFamilyModal();
      setFamilyModalTab("poster");
    });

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
      showToast(state.demoMode ? "已切到演示模式" : "已切到 AI 识别模式");
    });

    // Dropzone & mobile camera input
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
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        uploadQuoteFile(e.dataTransfer.files[0]);
      }
    });

    $("btn-manual-start").addEventListener("click", () => {
      startManualEntry($("quick-category").value);
    });
    $("btn-refresh-records").addEventListener("click", loadRecords);

    document.querySelectorAll("[data-quick-preset]").forEach((btn) => {
      btn.addEventListener("click", () => runPresetDemo(btn.dataset.quickPreset));
    });

    $("btn-toggle-image").addEventListener("click", () => {
      $("raw-image-panel").classList.toggle("hidden");
    });
    $("btn-close-image").addEventListener("click", () => {
      $("raw-image-panel").classList.add("hidden");
    });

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
        unit_price: "",
        amount: "",
        confidence: 1.0,
        lastEdited: "unit_price",
      });
      renderQuoteTable();
      const inputs = document.querySelectorAll('#quote-items-tbody input[data-field="name"]');
      if (inputs.length) inputs[inputs.length - 1].focus();
    });

    document.querySelectorAll("[data-city-tier]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.cityTier = btn.dataset.cityTier;
        document.querySelectorAll("[data-city-tier]").forEach((b) => {
          b.classList.toggle("active", b.dataset.cityTier === state.cityTier);
        });
        scheduleRecalculation();
      });
    });

    $("feedback-form").addEventListener("submit", handleFeedbackSubmit);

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
      state.item.purchase_price = parseFloat(e.target.value);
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
      scheduleRecalculation();
    });
    $("item-life").addEventListener("input", (e) => {
      state.item.expected_life_years = parseFloat(e.target.value);
      scheduleRecalculation();
    });
    $("item-repairs").addEventListener("input", (e) => {
      state.item.repair_count = parseInt(e.target.value || "0", 10);
      scheduleRecalculation();
    });

    document.querySelectorAll("[data-set-age]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const yrs = parseFloat(btn.dataset.setAge);
        state.item.purchase_date = yearsAgoISO(yrs);
        $("item-date").value = state.item.purchase_date;
        scheduleRecalculation();
      });
    });

    $("btn-copy-all-scripts").addEventListener("click", () => {
      if (!state.assessment) return;
      const all = (state.assessment.negotiate_questions || [])
        .map((q, idx) => `${idx + 1}. ${q}`)
        .join("\n");
      copyWithFeedback(all, null);
    });

    $("btn-open-references").addEventListener("click", openReferencesModal);
    $("btn-close-references").addEventListener("click", closeReferencesModal);
    $("ref-modal-backdrop").addEventListener("click", closeReferencesModal);

    $("btn-open-family-modal").addEventListener("click", openFamilyModal);
    $("msb-share-btn").addEventListener("click", openFamilyModal);
    const jumpDecision = () => {
      $("decision-section").scrollIntoView({ behavior: "smooth", block: "start" });
    };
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
    $("btn-speak-summary").addEventListener("click", toggleSpeakSummary);
    $("btn-copy-family-summary").addEventListener("click", () => {
      const text = $("family-summary-text").textContent || "";
      copyWithFeedback(text, $("btn-copy-family-summary"));
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!$("family-modal").classList.contains("hidden")) closeFamilyModal();
        if (!$("references-modal").classList.contains("hidden")) closeReferencesModal();
      }
    });

    window.addEventListener("hashchange", restoreFromHash);
  }

  async function init() {
    bindEvents();
    try {
      if (localStorage.getItem(ELDER_MODE_STORAGE_KEY) === "1") {
        applyElderMode(true, { persist: false, toast: false });
      }
    } catch {
      // Ignore storage restrictions
    }
    renderLocalFeedbackSummary();
    await loadPresets();
    await restoreFromHash();
  }

  init();
})();
