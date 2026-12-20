(() => {
  "use strict";

  const state = {
    demoMode: true,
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
    status.classList.remove("hidden");

    const formData = new FormData();
    formData.append("file", file);
    formData.append("demo_mode", state.demoMode ? "true" : "false");

    try {
      const resp = await fetch("/api/quote/parse", { method: "POST", body: formData });
      const parsed = await resp.json();
      status.classList.add("hidden");
      state.activePresetId = parsed.suggested_preset_id || null;
      updateActivePresetButtons();
      applyParsedQuote(parsed, parsed.suggested_item || null, { hash: "#result" });
    } catch {
      status.classList.add("hidden");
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
    } else if (!state.item.purchase_date) {
      state.item.purchase_date = yearsAgoISO(4);
    }

    const items = Array.isArray(parsed.items) && parsed.items.length > 0
      ? parsed.items
      : [{ name: "", description: "", quantity: 1, unit_price: null, amount: null, confidence: 0.5 }];

    state.quoteItems = items.map((qi) => ({
      name: qi.name ?? "",
      description: qi.description ?? "",
      quantity: Number(qi.quantity || 1),
      unit_price: qi.unit_price === null || qi.unit_price === undefined ? "" : Number(qi.unit_price),
      amount: qi.amount === null || qi.amount === undefined ? "" : Number(qi.amount),
      confidence: qi.confidence === undefined ? 1.0 : Number(qi.confidence),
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
    state.item = {
      name: defaultNames[category] || "家用电器",
      category,
      purchase_date: yearsAgoISO(4),
      purchase_price: defaultPrices[category] || 2500,
      expected_life_years: defaultLife,
      repair_count: 0,
    };
    state.quoteItems = [
      { name: "上门费", description: "", quantity: 1, unit_price: 100, amount: 100, confidence: 1.0 },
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

  function buildRangeCellHtml(ev, amountVal) {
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

    return `
      <div class="range-cell" title="${escapeHtml(basis)}（更新：${escapeHtml(updated_at)}）">
        <div class="range-numbers">
          <span class="range-span num">${formatMoney(low)}–${formatMoney(high)}</span>
          <span class="range-alias">${escapeHtml(matched_alias)}</span>
        </div>
        <div class="range-meter" aria-hidden="true">
          <div class="range-band" style="left: ${leftPct.toFixed(1)}%; width: ${widthPct.toFixed(1)}%;"></div>
          ${amt > 0 ? `<div class="range-dot ${dotClass}" style="left: ${dotPct.toFixed(1)}%;"></div>` : ""}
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
          <input type="number" class="cell-input is-num" aria-label="数量" min="0.1" step="0.5" inputmode="decimal" data-field="quantity" data-idx="${idx}" value="${qi.quantity}" autocomplete="off" />
        </td>
        <td data-col="unit">
          <input type="number" class="cell-input is-num ${isMissing ? "is-missing" : ""}" aria-label="单价" min="0" step="10" inputmode="decimal" data-field="unit_price" data-idx="${idx}" value="${qi.unit_price}" placeholder="待填" autocomplete="off" />
        </td>
        <td data-col="amount">
          <input type="number" class="cell-input is-num ${isMissing ? "is-missing" : ""}" aria-label="金额" min="0" step="10" inputmode="decimal" data-field="amount" data-idx="${idx}" value="${qi.amount}" placeholder="待补录" autocomplete="off" />
        </td>
        <td data-col="range">${buildRangeCellHtml(ev, qi.amount)}</td>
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
    tbody.querySelectorAll("[data-remove-idx]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const idx = Number(e.currentTarget.dataset.removeIdx);
        if (state.quoteItems.length <= 1) {
          showToast("至少保留一项报价明细");
          return;
        }
        state.quoteItems.splice(idx, 1);
        renderQuoteTable();
        scheduleRecalculation();
      });
    });
  }

  function handleQuoteCellInput(e) {
    const idx = Number(e.target.dataset.idx);
    const field = e.target.dataset.field;
    const val = e.target.value;
    const row = state.quoteItems[idx];
    if (!row) return;

    if (field === "name" || field === "description") {
      row[field] = val;
    } else if (field === "quantity") {
      const q = parseFloat(val);
      row.quantity = Number.isFinite(q) && q > 0 ? q : 1;
      if (row.unit_price !== "" && Number.isFinite(Number(row.unit_price))) {
        row.amount = Number((row.quantity * Number(row.unit_price)).toFixed(2));
        const amtInput = document.querySelector(`input[data-field="amount"][data-idx="${idx}"]`);
        if (amtInput) amtInput.value = row.amount;
      }
    } else if (field === "unit_price") {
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

    if (validItems.length === 0) return;

    const purchasePrice = Number(state.item.purchase_price);
    const expectedLife = Number(state.item.expected_life_years);
    if (!Number.isFinite(purchasePrice) || purchasePrice <= 0 || !state.item.purchase_date) {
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
        cells[5].innerHTML = buildRangeCellHtml(ev, qi.amount);
        cells[6].innerHTML = buildVerdictCellHtml(qi, ev);
      }
    });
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
    $("dep-formula-note").textContent = depreciation.formula_note;

    // Verdict sheet
    const card = $("decision-section");
    card.classList.remove("tone-replace", "tone-negotiate", "tone-repair");
    card.classList.add(`tone-${decision.suggestion}`);

    $("decision-label").textContent = decision.suggestion_label;
    $("decision-rule-id").textContent = `规则 ${decision.rule_id}`;
    $("decision-percent").textContent = `${decision.repair_to_residual_percent}%`;
    $("decision-reason").textContent = decision.reason;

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
    utter.rate = 0.95;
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
            <td class="col-num num"><strong>${formatMoney(r.low)}–${formatMoney(r.high)}</strong></td>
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
    const isUpload = tab === "upload";
    $("tab-upload").classList.toggle("active", isUpload);
    $("tab-upload").setAttribute("aria-selected", String(isUpload));
    $("tab-manual").classList.toggle("active", !isUpload);
    $("tab-manual").setAttribute("aria-selected", String(!isUpload));
    $("panel-upload").classList.toggle("hidden", !isUpload);
    $("panel-manual").classList.toggle("hidden", isUpload);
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

    $("tab-upload").addEventListener("click", () => setEntryTab("upload"));
    $("tab-manual").addEventListener("click", () => setEntryTab("manual"));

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
      state.quoteItems.push({
        name: "",
        description: "",
        quantity: 1,
        unit_price: "",
        amount: "",
        confidence: 1.0,
      });
      renderQuoteTable();
      const inputs = document.querySelectorAll('#quote-items-tbody input[data-field="name"]');
      if (inputs.length) inputs[inputs.length - 1].focus();
    });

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
    $("msb-jump-decision").addEventListener("click", () => {
      $("decision-section").scrollIntoView({ behavior: "smooth", block: "start" });
    });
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
    await loadPresets();
    await restoreFromHash();
  }

  init();
})();
