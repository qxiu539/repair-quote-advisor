(() => {
  "use strict";

  const state = {
    demoMode: true,
    categories: ["空调", "洗衣机", "热水器", "冰箱", "油烟机"],
    defaultLifeYears: { 空调: 10, 洗衣机: 10, 热水器: 8, 冰箱: 12, 油烟机: 8 },
    presets: [],
    currentRecordId: null,
    rawImagePath: "",
    parseWarning: null,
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
  };

  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.add("hidden"), 2400);
  }

  function formatMoney(num) {
    if (num === null || num === undefined || Number.isNaN(Number(num))) return "¥0";
    const n = Number(num);
    const fixed = Number.isInteger(n) ? n.toLocaleString("zh-CN") : n.toFixed(2).replace(/\.?0+$/, "");
    return `¥${fixed}`;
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

  function switchPage(page) {
    if (page === "result") {
      $("upload-page").classList.add("hidden");
      $("result-page").classList.remove("hidden");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      $("result-page").classList.add("hidden");
      $("upload-page").classList.remove("hidden");
      loadRecords();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function updateDemoModeUI() {
    $("demo-mode-toggle").checked = state.demoMode;
    $("demo-mode-label").textContent = state.demoMode ? "演示模式：开" : "AI 识别模式";
    $("dropzone-hint").textContent = state.demoMode
      ? "当前为演示模式：上传任意样例图即 1 秒内返回预置识别结果"
      : "当前为 AI 识别模式：调用配置的多模态视觉模型，异常时自动降级为手动录入";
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
      renderPresetCards();
    } catch (err) {
      showToast("加载预置样例失败，请检查后端服务");
    }
  }

  function renderPresetCards() {
    const grid = $("preset-grid");
    grid.innerHTML = "";
    state.presets.forEach((preset) => {
      const card = document.createElement("div");
      card.className = "preset-card";
      card.innerHTML = `
        <div class="preset-top">
          <img class="preset-thumb" src="${preset.sample_image_url}" alt="${preset.title}" />
          <div class="preset-meta">
            <h3 class="preset-title">${preset.title}</h3>
            <span class="pill pill-${preset.badge_tone}">${preset.badge}</span>
            <p class="preset-summary">${preset.summary}</p>
          </div>
        </div>
        <div class="preset-cta">点击一键识别并评估 →</div>
      `;
      card.addEventListener("click", () => runPresetDemo(preset.preset_id));
      grid.appendChild(card);
    });
  }

  async function runPresetDemo(presetId) {
    const preset = state.presets.find((p) => p.preset_id === presetId);
    if (!preset) return;

    const formData = new FormData();
    formData.append("demo_mode", "true");
    formData.append("preset_id", presetId);

    try {
      const resp = await fetch("/api/quote/parse", { method: "POST", body: formData });
      const parsed = await resp.json();
      applyParsedQuote(parsed, preset.item);
    } catch (err) {
      showToast("解析样例失败，请重试");
    }
  }

  async function uploadQuoteFile(file) {
    if (!file) return;
    const status = $("upload-status");
    status.textContent = state.demoMode
      ? `正在以演示模式识别「${file.name}」...`
      : `正在调用多模态模型识别「${file.name}」...`;
    status.classList.remove("hidden");

    const formData = new FormData();
    formData.append("file", file);
    formData.append("demo_mode", state.demoMode ? "true" : "false");

    try {
      const resp = await fetch("/api/quote/parse", { method: "POST", body: formData });
      const parsed = await resp.json();
      status.classList.add("hidden");
      applyParsedQuote(parsed, parsed.suggested_item || null);
    } catch (err) {
      status.classList.add("hidden");
      showToast("识别请求失败，已切换至手动录入");
      startManualEntry($("quick-category").value);
    }
  }

  function applyParsedQuote(parsed, suggestedItem) {
    state.currentRecordId = null;
    state.rawImagePath = parsed.raw_image_path || "";
    state.parseWarning = parsed.warning || null;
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
    switchPage("result");
    renderQuoteTable();
    triggerAssessment(true);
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

    state.currentRecordId = null;
    state.rawImagePath = "";
    state.parseWarning = null;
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
    switchPage("result");
    renderQuoteTable();
    triggerAssessment(true);
  }

  function syncItemFormFromState() {
    $("item-category").value = state.item.category;
    $("item-name").value = state.item.name;
    $("item-price").value = state.item.purchase_price;
    $("item-date").value = state.item.purchase_date;
    $("item-life").value = state.item.expected_life_years;
    $("item-repairs").value = state.item.repair_count;
  }

  function updateImagePreviewUI() {
    const toggleBtn = $("btn-toggle-image");
    const panel = $("raw-image-panel");
    const img = $("raw-image-preview");
    if (state.rawImagePath) {
      toggleBtn.classList.remove("hidden");
      img.src = state.rawImagePath;
      if (state.needsManualEntry) {
        panel.classList.remove("hidden");
      } else {
        panel.classList.add("hidden");
      }
    } else {
      toggleBtn.classList.add("hidden");
      panel.classList.add("hidden");
      img.src = "";
    }
  }

  function updateWarningBannerUI() {
    const banner = $("parse-warning-banner");
    if (state.parseWarning || state.needsManualEntry) {
      $("parse-warning-text").textContent =
        state.parseWarning || "检测到部分项目置信度偏低或金额为空，请补录后查看准确结论。";
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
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
      if (isSuspicious) {
        tr.classList.add("row-suspicious");
      } else if (isLowConf) {
        tr.classList.add("row-low-conf");
      }

      let refHtml = `<span class="pill pill-unknown">待核实</span>`;
      if (ev && ev.matched && ev.ref_range) {
        refHtml = `
          <div class="ref-range-text">${formatMoney(ev.ref_range.low)}–${formatMoney(ev.ref_range.high)}</div>
          <span class="ref-basis-hint" title="${ev.ref_range.basis}（更新：${ev.ref_range.updated_at}）">
            匹配「${ev.ref_range.matched_alias}」
          </span>
        `;
      }

      let verdictHtml = `<span class="pill pill-muted">待计算</span>`;
      if (isMissing) {
        verdictHtml = `
          <span class="pill pill-warning">金额待补录</span>
          <span class="conf-note">置信度 ${Math.round(Number(qi.confidence) * 100)}%</span>
        `;
      } else if (ev) {
        if (ev.verdict === "suspicious") {
          verdictHtml = `<span class="pill pill-replace">偏高 +${formatMoney(ev.overpay)}</span>`;
        } else if (ev.verdict === "normal") {
          verdictHtml = `<span class="pill pill-normal">区间正常</span>`;
        } else {
          verdictHtml = `<span class="pill pill-unknown">待核实</span>`;
        }
        if (Number(qi.confidence) < 0.7) {
          verdictHtml += `<span class="conf-note">低置信度 ${Math.round(Number(qi.confidence) * 100)}%</span>`;
        }
      }

      tr.innerHTML = `
        <td><input type="text" data-field="name" data-idx="${idx}" value="${escapeAttr(qi.name)}" placeholder="输入维修项目名" /></td>
        <td><input type="text" data-field="description" data-idx="${idx}" value="${escapeAttr(qi.description)}" placeholder="可选说明" /></td>
        <td><input type="number" min="0.1" step="0.5" data-field="quantity" data-idx="${idx}" value="${qi.quantity}" /></td>
        <td><input type="number" min="0" step="10" data-field="unit_price" data-idx="${idx}" class="${isMissing ? "input-missing" : ""}" value="${qi.unit_price}" placeholder="待填" /></td>
        <td><input type="number" min="0" step="10" data-field="amount" data-idx="${idx}" class="${isMissing ? "input-missing" : ""}" value="${qi.amount}" placeholder="待补录" /></td>
        <td>${refHtml}</td>
        <td><div class="verdict-cell">${verdictHtml}</div></td>
        <td><button type="button" class="btn-icon-danger" data-remove-idx="${idx}" title="删除此项">✕</button></td>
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
          showToast("至少保留一条报价项");
          return;
        }
        state.quoteItems.splice(idx, 1);
        renderQuoteTable();
        scheduleRecalculation();
      });
    });
  }

  function escapeAttr(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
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
        if (amtInput) amtInput.value = row.amount;
      }
    } else if (field === "amount") {
      row.amount = val === "" ? "" : parseFloat(val);
      if (val !== "" && Number.isFinite(Number(val))) {
        row.confidence = 1.0;
        const qty = Number(row.quantity || 1);
        row.unit_price = qty > 0 ? Number((Number(val) / qty).toFixed(2)) : Number(val);
        const unitInput = document.querySelector(`input[data-field="unit_price"][data-idx="${idx}"]`);
        if (unitInput) unitInput.value = row.unit_price;
      }
    }

    scheduleRecalculation();
  }

  function scheduleRecalculation() {
    clearTimeout(state.recalcTimer);
    state.recalcTimer = setTimeout(() => triggerAssessment(true), 220);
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
      if (data.record_id) {
        state.currentRecordId = data.record_id;
      }
      renderAssessment(data);
      // Update quote row badges without losing input focus
      refreshQuoteTableVerdicts(data);
    } catch (err) {
      showToast("重算评估失败，请检查输入数据");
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
        if (ev.matched && ev.ref_range) {
          cells[5].innerHTML = `
            <div class="ref-range-text">${formatMoney(ev.ref_range.low)}–${formatMoney(ev.ref_range.high)}</div>
            <span class="ref-basis-hint" title="${ev.ref_range.basis}（更新：${ev.ref_range.updated_at}）">
              匹配「${ev.ref_range.matched_alias}」
            </span>
          `;
        } else {
          cells[5].innerHTML = `<span class="pill pill-unknown">待核实</span>`;
        }

        let verdictHtml = "";
        if (isMissing) {
          verdictHtml = `<span class="pill pill-warning">金额待补录</span>`;
        } else if (ev.verdict === "suspicious") {
          verdictHtml = `<span class="pill pill-replace">偏高 +${formatMoney(ev.overpay)}</span>`;
        } else if (ev.verdict === "normal") {
          verdictHtml = `<span class="pill pill-normal">区间正常</span>`;
        } else {
          verdictHtml = `<span class="pill pill-unknown">待核实</span>`;
        }
        if (Number(qi.confidence) < 0.7) {
          verdictHtml += `<span class="conf-note">低置信度 ${Math.round(Number(qi.confidence) * 100)}%</span>`;
        }
        cells[6].innerHTML = `<div class="verdict-cell">${verdictHtml}</div>`;
      }
    });
  }

  function renderAssessment(data) {
    const { decision, depreciation, replace_reference } = data;

    // Save badge
    const saveBadge = $("save-status-badge");
    if (data.record_id) {
      saveBadge.textContent = `已自动保存记录 #${data.record_id}`;
      saveBadge.className = "pill pill-normal";
    } else {
      saveBadge.textContent = "实时试算";
      saveBadge.className = "pill pill-muted";
    }

    // Quote footer totals
    $("quote-total-display").textContent = formatMoney(decision.total_quote_amount);
    $("quote-overpay-display").textContent = formatMoney(decision.estimated_overpay);
    $("overpay-summary-box").classList.toggle("has-overpay", decision.estimated_overpay > 0);

    // Depreciation strip
    $("dep-age").textContent = `${depreciation.age_years} 年`;
    $("dep-residual").textContent = formatMoney(depreciation.residual_value);
    $("dep-remaining").textContent = `${depreciation.remaining_years} 年`;
    const lifePct = Math.min(100, Math.round((depreciation.age_years / depreciation.expected_life_years) * 100));
    $("dep-bar-fill").style.width = `${lifePct}%`;
    $("dep-bar-text").textContent = `已用 ${depreciation.age_years} / ${depreciation.expected_life_years} 年`;
    $("dep-formula-note").textContent = depreciation.formula_note;

    // Decision card
    const card = $("decision-section");
    card.classList.remove("tone-replace", "tone-negotiate", "tone-repair");
    card.classList.add(`tone-${decision.suggestion}`);

    $("decision-label").textContent = decision.suggestion_label;
    $("decision-rule-id").textContent = `触发规则 ${decision.rule_id}`;
    $("decision-percent").textContent = `${decision.repair_to_residual_percent}%`;
    $("decision-reason").textContent = decision.reason;

    $("kpi-quote").textContent = formatMoney(decision.total_quote_amount);
    $("kpi-residual").textContent = formatMoney(depreciation.residual_value);
    $("kpi-percent").textContent = `${decision.repair_to_residual_percent}%`;
    $("kpi-overpay").textContent = formatMoney(decision.estimated_overpay);
    document.querySelector(".kpi-overpay").classList.toggle("has-overpay", decision.estimated_overpay > 0);

    // Ratio gauge marker (capped at 100% visually)
    const clampedPct = Math.max(0, Math.min(100, decision.repair_to_residual_percent));
    $("gauge-marker").style.left = `${clampedPct}%`;
    $("gauge-marker-label").textContent = `${decision.repair_to_residual_percent}%`;

    // Replace reference & annual cost
    const refBar = $("replace-ref-bar");
    if (replace_reference && decision.annual_replace_cost_low !== null) {
      refBar.innerHTML = `
        <strong>换新参考：</strong>${replace_reference.note}
        <strong>${formatMoney(replace_reference.low)}–${formatMoney(replace_reference.high)}</strong>，
        按预期寿命 ${depreciation.expected_life_years} 年折算，换新年均成本约
        <strong>${formatMoney(decision.annual_replace_cost_low)}–${formatMoney(decision.annual_replace_cost_high)} / 年</strong>。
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
      abnormalList.innerHTML = `<li class="script-item">当前未检测到超出参考区间上限的异常项目，可按下方常规问题与师傅确认细节。</li>`;
    } else {
      abnormalScripts.forEach((text) => {
        abnormalList.appendChild(createScriptItem(text, true));
      });
    }

    const conclusionList = $("conclusion-scripts-list");
    conclusionList.innerHTML = "";
    const conclusionScripts = (data.negotiate_questions || []).slice(abnormalScripts.length);
    conclusionScripts.forEach((text) => {
      conclusionList.appendChild(createScriptItem(text, false));
    });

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
          <span>${itemText}</span>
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

  function createScriptItem(text, isAbnormal) {
    const li = document.createElement("li");
    li.className = isAbnormal ? "script-item script-abnormal" : "script-item";
    const span = document.createElement("span");
    span.textContent = text;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "script-copy-btn";
    btn.textContent = "复制";
    btn.addEventListener("click", () => copyText(text));
    li.appendChild(span);
    li.appendChild(btn);
    return li;
  }

  function updateChecklistProgress() {
    const boxes = $("acceptance-checklist").querySelectorAll("input[type='checkbox']");
    const checked = Array.from(boxes).filter((b) => b.checked).length;
    $("checklist-progress").textContent = `${checked} / ${boxes.length} 已核对`;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast("已复制到剪贴板");
    } catch {
      showToast("复制失败，请手动选中复制");
    }
  }

  async function loadRecords() {
    const container = $("records-list");
    try {
      const resp = await fetch("/api/records");
      const records = await resp.json();
      if (!records.length) {
        container.innerHTML = `<div class="empty-state">暂无评估记录，点击上方样例或上传报价单开始。</div>`;
        return;
      }
      container.innerHTML = "";
      records.forEach((rec) => {
        const row = document.createElement("div");
        row.className = "record-row";
        row.innerHTML = `
          <div class="record-main">
            <div class="record-title">
              <span>${rec.item_name}</span>
              <span class="pill pill-muted">${rec.category}</span>
              <span class="pill pill-${rec.suggestion}">${rec.suggestion_label}</span>
              <span class="pill pill-rule">${rec.rule_id}</span>
            </div>
            <div class="record-meta">
              报价 ${formatMoney(rec.total_amount)} ｜ 残值 ${formatMoney(rec.residual_value)}（占比 ${rec.repair_to_residual_percent}%）
              ${rec.estimated_overpay > 0 ? `｜ 预估多花 ${formatMoney(rec.estimated_overpay)}` : ""}
              ｜ ${rec.created_at}
            </div>
          </div>
          <div class="record-right">
            <button type="button" class="btn btn-ghost btn-sm" data-open-id="${rec.id}">查看</button>
            <button type="button" class="btn-icon-danger" data-delete-id="${rec.id}" title="删除记录">🗑</button>
          </div>
        `;
        row.addEventListener("click", (e) => {
          if (e.target.closest("[data-delete-id]")) return;
          openRecord(rec.id);
        });
        row.querySelector("[data-delete-id]").addEventListener("click", async (e) => {
          e.stopPropagation();
          await fetch(`/api/records/${rec.id}`, { method: "DELETE" });
          showToast("已删除记录");
          loadRecords();
        });
        container.appendChild(row);
      });
    } catch {
      container.innerHTML = `<div class="empty-state">加载历史记录失败。</div>`;
    }
  }

  async function openRecord(recordId) {
    try {
      const resp = await fetch(`/api/records/${recordId}`);
      if (!resp.ok) {
        showToast("记录不存在");
        return;
      }
      const data = await resp.json();
      state.currentRecordId = data.record_id;
      state.rawImagePath = data.raw_image_path || "";
      state.parseWarning = null;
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
      switchPage("result");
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
  }

  function renderRefFilters() {
    const bar = $("ref-filter-bar");
    bar.innerHTML = "";
    ["全部", ...state.categories].forEach((cat) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `btn btn-chip ${state.refFilter === cat ? "active" : ""}`;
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
    tbody.innerHTML = `<tr><td colspan="5">正在加载参考价目表...</td></tr>`;
    const url = category ? `/api/references?category=${encodeURIComponent(category)}` : "/api/references";
    try {
      const resp = await fetch(url);
      const rows = await resp.json();
      tbody.innerHTML = rows
        .map(
          (r) => `
          <tr>
            <td><span class="pill pill-muted">${r.category}</span></td>
            <td><strong>${r.item_alias.split(",")[0]}</strong><div class="ref-basis-hint">别名：${r.item_alias}</div></td>
            <td><strong>${formatMoney(r.low)}–${formatMoney(r.high)}</strong></td>
            <td>${r.basis}</td>
            <td>${r.updated_at}</td>
          </tr>`
        )
        .join("");
    } catch {
      tbody.innerHTML = `<tr><td colspan="5">加载失败</td></tr>`;
    }
  }

  function bindEvents() {
    $("brand-home").addEventListener("click", () => switchPage("upload"));
    $("btn-back-upload").addEventListener("click", () => switchPage("upload"));

    $("demo-mode-toggle").addEventListener("change", (e) => {
      state.demoMode = e.target.checked;
      updateDemoModeUI();
      showToast(state.demoMode ? "已开启演示模式（预置数据）" : "已切换为 AI 识别模式");
    });

    // Dropzone & file upload
    const dropzone = $("dropzone");
    const fileInput = $("quote-file-input");
    fileInput.addEventListener("change", (e) => {
      if (e.target.files && e.target.files[0]) {
        uploadQuoteFile(e.target.files[0]);
        fileInput.value = "";
      }
    });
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

    // Result page quick preset switcher (handy for 90s demo)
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
      showToast("已切换到手动核对模式，请填写金额");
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

    // Item form instant recalc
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
      scheduleRecalculation();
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
      copyText(all);
    });

    // References modal
    $("btn-open-references").addEventListener("click", openReferencesModal);
    $("btn-close-references").addEventListener("click", () => $("references-modal").classList.add("hidden"));
    $("ref-modal-backdrop").addEventListener("click", () => $("references-modal").classList.add("hidden"));
  }

  async function init() {
    bindEvents();
    await loadPresets();
    await loadRecords();
  }

  init();
})();
