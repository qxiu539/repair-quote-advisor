import {advice, explainRisk, lineNote, questions, reportText} from './report.js'
import {
  $,
  h,
  ic,
  b,
  input,
  select,
  logo,
  panel,
  fmt,
  num,
  api,
  tip,
  speak,
  stop,
  shareImage,
  terms
} from './ui.js'
const main = $('main'),
  modal = $('panel')
const cfg = await api('presets').catch(() => null)
if (!cfg) {
  main.textContent = '未能连接修查查，请重新启动并刷新。';
  throw Error('offline')
}
const cats = cfg.categories
const today = (years = 0) => {
  let d = new Date(Date.now() - years * 365.25 * 86400000);
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}
const line = (name = '', amount = null, unit = '次') => ({
  name,
  amount,
  unit,
  quantity: 1,
  unit_price: null,
  confidence: 1,
  description: ''
})
const fresh = () => ({
  item: {
    category: '空调',
    name: '空调',
    purchase_date: null,
    purchase_price: null,
    expected_life_years: null,
    repair_count: 0
  },
  quote_items: [line()],
  total_amount: null,
  save_record: false,
  demo: false
})
let data = fresh(),
  report = null,
  view = 'home',
  step = 0,
  senior = location.pathname === '/senior' || (location.pathname !== '/standard' && localStorage.xccMode === 'senior'),
  online = !cfg.demo_mode_default && cfg.ai,
  scenario = '',
  warning = '',
  photo = null,
  chat = [],
  tone = '礼貌询问',
  busy = false,
  serial = 0,
  sim = {},
  rent = {},
  checks = [],
  lastMessage = '',
  imgUrl = '',
  activeCase = null
if (location.pathname === '/senior' || location.pathname === '/standard') localStorage.xccMode = senior ? 'senior' : 'standard'
const actions = (...buttons) => '<div class="actions">' + buttons.join('') + '</div>'
const primary = (a, t, i = '') => b(a, t, 'primary', i)
const back = () => b('home', '返回首页', 'plain', 'home')
const info = t => `<p class="muted">${h(t)}</p>`
const alertBox = t => `<div class="notice">${h(t)}</div>`
const stories = [
  ['刚毕业的第一笔维修费', '租房青年', '空调', 'home', '¥800'],
  ['王阿姨的空调维修单', '长辈关怀', '空调', 'shield', '¥1,200'],
  ['相隔千里的守护', '帮爸妈看看', '冰箱', 'heart', '¥980']
]
const storyCards = () => `<div class="cases">${stories.map(([title,tag,cat,icon,price],i)=>`<button class="story c${i}" data-a="case:${i}"><span class="caseicon">${ic(icon)}</span><span><small>${tag} · ${cat}</small><strong>${title}</strong><em>${price}</em></span>${ic('arrow')}</button>`).join('')}</div>`
const sampleButtons = () => actions(...cfg.presets.map((p, i) => b('preset:' + i, p.title.split('：').pop())))

function header() {
  $('header').innerHTML = `<nav>${logo}${senior?'':b('refs','参考价','navbtn','book')+b('history','历史记录','navbtn','time')}${b('mode',senior?'标准模式':'长辈模式','mode','heart')}</nav>`
  document.body.classList.toggle('senior', senior)
}

function home() {
  const recent = sessionStorage.xccDraft ? b('resume', '继续上次填写', 'plain', 'edit') : ''
  if (senior) return `<section class="elder"><h1>您好，想查哪笔维修费？</h1>${b('help','听一听怎么使用','listen','sound')}${primary('camera','拍照看价格','camera')}${b('photo','从手机选照片','','image')}${b('voice','师傅只说了价格','','mic')}${b('family','请家人帮忙看看','','heart')}${recent}${b('case:1','试一试王阿姨的模拟单','plain')}${b('history','查看以前的报价','plain')}${b('cloud',online?'AI 识别已开启':'本地模式 · 识别设置','plain')}</section>`
  return `<section class="hero"><div><span class="eyebrow">${ic('shield')} AI 维修避坑与消费决策助手</span>
 <h1>修前查一查，<span>少花冤枉钱。</span></h1><p>拍一张维修报价单，看看有没有多花钱。</p>
 ${actions(primary('quoteSource','拍照核价','camera'),b('manual','手动录入','','edit'))}
 ${b('cloud',online?'AI 识别已开启 · 设置':'离线演示 · 上传真实单据请切换 AI 或手填','hint','scan')}</div><img src="/static/hero.svg" alt="用放大镜核对维修单"></section>
 <section class="shortcuts">${b('rent','租房维修','','home')}${b('family','帮爸妈看看','','heart')}${b('terms','维修术语','','book')}${b('history','核价记录','','time')}</section>
 <div class="row split"><h2>选个场景试一试</h2>${b('cases','全部模拟案例','plain','arrow')}</div>
 ${storyCards()}<div id="latest"></div><div class="row split foot">${b('refs','查看价格来源与计价单位','plain','book')}${recent}${b('privacy','隐私说明','plain','shield')}</div>`
}

function render(scroll = true) {
  stop();
  if (modal.open) modal.close()
  header()
  main.innerHTML = view === 'home' ? home() : view === 'form' ? editor() : result()
  if (view === 'form') read()
  if ($('latest')) {
    const box = $('latest')
    api('records?limit=3').then(rows => {
      if (rows.length) box.innerHTML = '<h3>最近核价</h3>' + actions(...rows.map(r => b('open:' + r.id, r.category + ' · ' + fmt(r.total_amount) + ' · ' + r.created_at.slice(5, 10))))
    }).catch(() => {})
  }
  if (scroll) window.scrollTo(0, 0)
}

function reset() {
  serial++;
  data = fresh();
  warning = '';
  report = null;
  chat = [];
  rent = {};
  sim = {};
  scenario = '';
  checks = [];
  step = 0;
  photo = null;
  activeCase = null;
}

function startForm(flow = '') {
  reset();
  scenario = flow;
  view = 'form';
  render()
}

function remember() {
  if (view === 'form' && !data.demo) sessionStorage.xccDraft = JSON.stringify({
    data,
    scenario,
    warning
  })
}

function goHome() {
  remember();
  reset();
  view = 'home';
  render()
}

function examples(id) {
  view = 'result'
  reset();
  activeCase = id;
  data.demo = true
  if (id === '0') {
    scenario = 'rent';
    rent = {
      income: 4000,
      ownership: '房东',
      damage: '正常使用',
      tenancy: '租住'
    }
    data.item = {
      ...data.item,
      name: '小张的出租屋空调'
    }
    data.quote_items = [line('加氟', 650), line('上门费', 100), line('检测费', 50)]
    data.total_amount = 800;
    data.raw_image_path = '/samples/student.png'
  } else if (id === '2') {
    scenario = 'family';
    data.item = {
      ...data.item,
      name: '爸妈的双门冰箱',
      category: '冰箱',
      purchase_price: 3600,
      purchase_date: today(7),
      expected_life_years: 12
    }
    data.quote_items = [line('换压缩机', 880), line('上门费', 100)]
    data.total_amount = 980;
    data.raw_image_path = '/samples/family.png'
  } else {
    const p = cfg.presets[id === '1' ? 0 : Number(id.slice(1))]
    data = {
      item: structuredClone(p.item),
      quote_items: structuredClone(p.quote.items).map(q => ({
        ...q,
        unit: '次'
      })),
      raw_image_path: p.sample_image_url,
      total_amount: p.quote.total_amount,
      save_record: false,
      demo: true
    }
    warning = p.warning || ''
  }
  return evaluate()
}
const status = () => `<div class="row split toolbar">${back()}${data.demo?'<strong class="pill">模拟数据</strong>'+b('cases','切换案例','plain')+b('reset','重置','plain'):''}</div>`

function photoPreview() {
  return data.raw_image_path ? `<details class="card"><summary>对照报价单原图</summary><img class="preview" src="${h(data.raw_image_path)}" alt="报价单原图"></details>` : ''
}

function editor() {
  const m = data.item
  const fields = [
    `<section class="card"><h2>${senior?'您家修的是什么？':'设备信息'}</h2>
 ${senior?actions(...cats.map((c,i)=>b('cat:'+i,c,c===m.category?'primary':''))):''}
 <div class="grid">${select('category','家电品类',cats,m.category)}${input('name','设备名称',m.name)}${input('brand_model','品牌及型号（选填）',m.brand_model)}${input('warranty','保修情况（选填）',m.warranty)}</div></section>`,
    `<section class="card"><div class="row split"><h2>${senior?'师傅怎么收费？':'核对收费明细'}</h2>${b('voice','口述报价','plain','mic')}</div>
 ${info('优惠可填负数，免费填 0。铜管请选“米”。只填金额也可以。')}
 ${data.quote_items.map((q,i)=>`<div class="charge ${q.confidence<.7&&!q.confirmed?'verify':''}" data-index="${i}">
 ${input('n'+i,'项目名称',q.name,'text','maxlength="100" placeholder="如 加氟"')}
 ${input('q'+i,'数量',q.quantity,'number','min=".01"')}
 ${select('u'+i,'单位',[...new Set(['未注明','次','米','件','台','个','套',q.unit].filter(Boolean))],q.unit||'未注明')}
 ${input('p'+i,'单价（元）',q.unit_price,'number','min="0"')}
 ${input('a'+i,'金额（元）',q.amount,'number','placeholder="待填写"')}
 ${b('remove:'+i,'删除','danger')}
 ${q.description?'<small>'+h(q.description)+'</small>':''}
 ${q.confidence<.7?`<label class="confirm"><input type="checkbox" id="ok${i}" ${q.confirmed?'checked':''}>已对照原单确认（识别置信度 ${Math.round(q.confidence*100)}%）</label>`:''}
 </div>`).join('')}
 ${actions(b('add','＋ 添加项目'),b('discount','＋ 优惠减免'))}
 <div class="grid">${input('total','单据总额（可留空）',data.total_amount,'number','min="0"')}<strong id="sum"></strong></div>
 </section>`,
    `<section class="card"><h2>${senior?'这台家电用了多久？':'修换估算信息'}</h2>${info('记不清可以跳过，仍可逐项核价。')}
 <div class="grid">${input('purchase_date','购买日期',m.purchase_date,'date','max="'+today()+'"')}${input('purchase_price','原购买价（元）',m.purchase_price,'number','min=".01"')}${input('expected_life_years','预期使用年限',m.expected_life_years,'number','max="30" min=".1" placeholder="品类默认 '+cfg.default_life_years[m.category]+' 年"')}${input('repair_count','历史维修次数',m.repair_count,'number','min="0"')}</div>
 ${senior?actions(b('skip','记不清了，先核价')):''}</section>`
  ]
  return status() + `<h1 class="title">${senior?'第 '+(step+1)+' 步，共 3 步':scenario==='rent'?'租房维修核价':scenario==='family'?'帮家人核价':'填写维修单'}</h1>` + (warning ? alertBox(warning) : '') + photoPreview() +
    (senior ? fields[step] : fields.join('')) + actions(senior && step ? b('prev', '上一步') : '', senior && step < 2 ? primary('next', '下一步', 'arrow') : primary('evaluate', '查看核价报告', 'scan')) + '<p id="error" role="alert"></p>'
}

function read() {
  if (view !== 'form') return
  const m = data.item
  for (const k of Object.keys(m))
    if ($(k)) m[k] = $(k).type === 'number' ? num($(k).value) : $(k).value || null
  m.name = m.name || m.category;
  m.warranty = m.warranty || '';
  m.brand_model = m.brand_model || '';
  m.repair_count = m.repair_count || 0
  if (!$('total')) return
  data.total_amount = num($('total').value)
  data.quote_items.forEach((q, i) => {
    q.name = $('n' + i).value.trim();
    q.unit = $('u' + i).value.replace('未注明', '')
    q.quantity = num($('q' + i).value);
    q.amount = num($('a' + i).value);
    q.unit_price = num($('p' + i).value)
    q.confirmed = !!$('ok' + i)?.checked
  })
  const ok = data.quote_items.every(q => q.amount != null)
  const sum = data.quote_items.reduce((s, q) => s + Math.round((/优惠|抵扣|减免|折扣|立减|满减/.test(q.name) ? -Math.abs(q.amount) : q.amount) * 100), 0)
  $('sum').textContent = ok ? '明细合计 ' + fmt(sum / 100) + (data.total_amount != null && Math.abs(sum - Math.round(data.total_amount * 100)) > 1 ? ' · 相差 ' + fmt(Math.abs(sum / 100 - data.total_amount)) : '') : '请补齐金额'
}
main.oninput = e => {
  if (view !== 'form') return
  const i = e.target.closest('.charge')?.dataset.index
  if (i !== undefined && ['q' + i, 'p' + i].includes(e.target.id) && $('p' + i).value && $('q' + i).value) $('a' + i).value = (+$('p' + i).value * +$('q' + i).value).toFixed(2)
  if (i!==undefined && $('ok'+i)){
    if(e.target.id!=='ok'+i)$('ok'+i).checked=false
    e.target.closest('.charge').classList.toggle('verify',!$('ok'+i).checked)
  }
  if (e.target.id === 'category') {
    $('name').value = e.target.value;
    data.item.expected_life_years = null;
    if ($('expected_life_years')) {
      $('expected_life_years').value = '';
      $('expected_life_years').placeholder = '品类默认 ' + cfg.default_life_years[e.target.value] + ' 年'
    }
  }
  read();
  remember()
}

function validLines() {
  if (!data.quote_items.length || data.quote_items.some(q => !q.name || !q.quantity || q.quantity <= 0)) throw Error('请填写每个项目的名称和正数数量。')
}
async function evaluate(save = false) {
  if (view === 'form') {
    read();
    remember()
  }
  validLines()
  const id = ++serial
  const original = JSON.stringify(data)
  if ($('error')) $('error').textContent='正在匹配参考价、检查收费并计算残值…'
  const result = await api('assess', {
    ...data,
    save_record: save
  })
  if (id !== serial || original !== JSON.stringify(data)) {
    if ($('error')) $('error').textContent='信息已更新，请重新核价。'
    return
  }
  report = result;
  view = 'result';
  render()
  if (save && result.record_id) {
    localStorage['xcc-check-'+result.record_id]=JSON.stringify(checks)
    sessionStorage.removeItem('xccDraft');
    tip('已保存在这台电脑')
  }
}

function loadRecord(r) {
  reset();
  report = r;
  view = 'result'
  data = {
    item: r.item,
    quote_items: r.quote_items.map(q => ({
      ...q
    })),
    total_amount: r.declared_total_amount,
    raw_image_path: r.raw_image_path,
    save_record: false
  }
  checks = JSON.parse(localStorage['xcc-check-' + r.record_id] || '[]')
  render()
}


const demoTag = () => data.demo ? '模拟数据 · ' : ''

function result() {
  const {risks, quote_items: lines, decision: d, depreciation: dep, item: m} = report
  const copy = reportText(report)
  const level = copy.pending ? '先核对信息' : copy.high ? copy.high + ' 笔偏高' : risks.length ? '先问清楚' : '没发现偏高的收费'
  const color = copy.pending ? 'grey' : copy.high ? 'red' : risks.length ? 'amber' : 'green'
  const why = risks.map((r, i) => {
    const [heading, question] = explainRisk(r, report)
    return `<article class="risk ${r.level}"><div><small>${h(r.names.join('、')||m.category)} ${r.amount!=null?' · '+fmt(r.amount):''}</small><h3>${h(heading)}</h3><p>${h(question)}</p></div>${b('ask:'+i,'问师傅','plain','chat')}</article>`
  }).join('')
  const tools = actions(primary('chat', senior ? '帮我问师傅' : '帮我砍价', 'chat'), b('sim', senior ? '看看修还是换' : '算算修还是换', '', 'bars'), b('share', senior ? '发给孩子看看' : '发给家人', '', 'share'), b('listen', '读给我听', '', 'sound'))
  const details = `<details class="card" ${senior?'':'open'}><summary>每笔钱怎么收的？共 ${lines.length} 项</summary>
 ${lines.map((q,i)=>`<article class="line"><div><strong>${h(q.name)}</strong> · ${q.quantity}${h(q.unit||'份')} ${q.unit_price!=null?' × '+fmt(q.unit_price):''}<p>${h(lineNote(q))}</p>${q.ref_range?`<details><summary>参考价 ${fmt(q.ref_range.low)} – ${fmt(q.ref_range.high)}</summary><p>${h(q.ref_range.basis)} · ${h(q.ref_range.updated_at)} · 演示数据，未独立核实</p></details>`:''}</div><div><strong>${q.amount==null?'还没填':fmt(q.amount)}</strong>${b('term:'+i,'这是什么','plain')}</div></article>`).join('')}</details>`
  const basis = `<details class="card"><summary>这些数字是怎么算的？</summary>
 ${info(copy.coverage)}${copy.high?info('只把每笔超过最高参考价的部分加起来。其他项目便宜了多少，不从这里扣。'):''}
 ${dep?`<p>买时花了 ${fmt(dep.purchase_price)}，按能用 ${dep.expected_life_years} 年来算，已经用了 ${dep.age_years} 年。${dep.remaining_years?'预计还能用 '+dep.remaining_years+' 年。':'已经达到或超过预计使用年限。'}</p>
 ${info('按使用年限平均折算，最低按原价的一成算，估计现在还值 '+fmt(dep.residual_value)+'。实际回收价要另问。')}`:''}
 ${copy.pending?'':info(d.reason)+b('sim','改个价格，再算一算','plain','bars')}</details>`
  const gap = copy.high ? `<div>${copy.high === 1 ? '这笔' : copy.high + ' 笔合计'}比参考价高<strong class="red">${fmt(d.estimated_overpay)}</strong></div>` : ''
  const core = `<section class="report"><div class="row split"><strong>${h(m.name)} · ${senior?'核价结果':'修查查核价报告'}</strong><span class="tag ${color}">${level}</span></div>
 <div class="money"><div>${copy.totalLabel}<strong>${d.total_quote_amount==null?'总价待确认':fmt(d.total_quote_amount)}</strong></div>${gap}</div>
 ${copy.charges?'<p>'+h(copy.charges)+'</p>':''}
 <h2>${h(copy.title)}</h2><p>${h(copy.text)}</p>
 ${info(copy.note+(report.legacy?'这份旧记录用现在的参考价重新比过，请核对原单。':''))}
 ${tools}</section>`
  return status() + (activeCase === '0' ? alertBox('小张每月收入 4,000 元，这次修空调要花掉月收入的 ' + ((d.total_quote_amount || 0) / 40).toFixed(1) + '%。先问房东这笔钱谁来付。') : '') + core +
    actions(b('edit', report.record_id ? '重新评估（另存）' : '修改报价', 'plain', 'edit'), data.demo || report.record_id || report.needs_manual_review ? '' : b('save', '保存记录'), b('rent', '租房维修助手', 'plain', 'home'), b('terms', '术语解释', 'plain', 'book')) +
    (why ? `<section class="card"><h2>可以这样问师傅</h2>${why}</section>` : '') + details + basis +
    photoPreview() + `<details class="card"><summary>修好后，记得检查这些地方</summary>${report.acceptance_checklist.map((t,i)=>`<label class="confirm"><input type="checkbox" data-check="${i}" ${checks[i]?'checked':''}>${h(t)}</label>`).join('')}</details>` +
    actions(b('refs', '参考价从哪来'), data.demo || report.needs_manual_review ? '' : b('feedback', '填写最后付了多少钱'), b('history', '核价记录'), b('home', '再查一单'))
}

function openSim() {
  const d = report.depreciation
  if (report.needs_manual_review || !d) {
    panel('还不能试算', alertBox(reportText(report).text) + primary('edit', '去补充资料'));
    return
  }
  const rr = report.replace_reference
  if (!sim.repair && sim.repair !== 0) sim = {
    repair: report.decision.total_quote_amount,
    years: Math.max(1, d.remaining_years),
    new: Math.round((rr.low + rr.high) / 2),
    recovery: 0,
    subsidy: 0,
    life: d.expected_life_years,
    age: d.age_years
  }
  const controls = [
    ['repair', '维修报价（元）', Math.max(2000, sim.repair * 2), 10],
    ['age', '已使用年数', 30, .1],
    ['years', '修后可用年数', 15, .5],
    ['new', '新机价格（元）', 10000, 100],
    ['recovery', '旧机回收（元）', 3000, 50],
    ['subsidy', '实际补贴（元）', 0],
    ['life', '新机寿命（年）', 0]
  ]
  panel('修还是换？', `<div id="simResult" aria-live="polite"></div><div class="grid">${controls.map(([k,t,max,step])=>`<div>${input(k,t,sim[k],'number','min="0" data-sim="'+k+'"')}${max?`<input aria-label="调整${t}" data-slider="${k}" id="slide${k}" type="range" min="${k==='years'?.5:k==='new'?100:0}" max="${max}" step="${step}" value="${sim[k]}">`:''}</div>`).join('')}</div>${b('restore','恢复原始报价')}${info('这里随便改，原来的报价不会变。新机价格先取参考价的中间值，修好后能用几年先按预计剩下的年数填，最少填 1 年作为起点。')}`)
  calculate()
}
let calcId = 0
async function calculate() {
  const id = ++calcId
  const dest = $('simResult')
  dest.textContent = "正在计算…"
  try {
    if (Object.values(sim).some(n => !Number.isFinite(n) || n < 0) || sim.age > 100) throw Error('请检查输入。')
    const res = await api('simulate', {
      ...sim,
      item: {
        ...report.item,
        purchase_date: sim.age === report.depreciation.age_years ? report.item.purchase_date : today(sim.age)
      }
    })
    if (id !== calcId) return
    const d = res.decision,
      max = Math.max(1, res.repair, res.replace)
    const cheaper = res.repair === res.replace ? '两种选择平均每年花的钱一样多' : (res.repair < res.replace ? '维修' : '换新') + '每年少花 ' + fmt(Math.abs(res.repair - res.replace))
    const difference = res.repair - res.replace
    const conflict = (difference > 0 && d.suggestion === 'repair') || (difference < 0 && d.suggestion === 'replace')
    const bar = (label, n, color) => `<div class="bar"><span>${label}</span><i style="width:${n/max*56}%;background:${color}"></i>${fmt(n)}</div>`
    const choice = advice(d, res.dep, report.item.category)
    dest.innerHTML = `<strong>${h(choice.title)}</strong><p>这台家电估计还值 ${fmt(res.dep.residual_value)}，维修费占了 ${d.repair_to_residual_percent}%。</p>
 ${bar('维修 / 年',res.repair,'#2364eb')}${bar('换新 / 年',res.replace,'#0d9488')}
 <p>${cheaper}。扣掉回收款和补贴，买新的要花 ${fmt(res.net)}。${res.balance==null?'':res.balance>0?'修好后再用约 '+res.balance+' 年，平均每年的花费就和换新差不多。':''}</p>
 ${conflict?alertBox('为什么结果不一样？上面的建议看维修费占家电现在价值的多少。按年算，还得看修好后能再用几年、买新的要花多少钱。'):''}
 <details><summary>看看怎么算的</summary><p>${h(d.reason)} 每年的花费按总支出除以预计使用年数计算。</p></details>`
  } catch (e) {
    if (id === calcId) dest.textContent = e.message
  }
}

function setChat() {
  panel(senior ? '帮我问师傅' : '师傅这样说，我该怎么回？', `<p class="pill">${online&&!data.demo?'会发送报价摘要和对话给模型，请先去掉隐私信息':'离线话术 · 根据本单生成'}</p>
 ${senior?questions(report).map((q,i)=>`<article class="say">${h(q)}${actions(b('speakQ:'+i,'读给师傅听'),b('showQ:'+i,'放大给师傅看'))}</article>`).join(''):''}
 ${select('tone','沟通语气',['礼貌询问','专业核实','坚定议价'],tone)}
 <div id="conversation">${chat.map(({text,reply,analysis,mode,next},i)=>`<article class="say"><strong>${h(text)}</strong>${info(mode+' · '+analysis)}<h3>可以这样说</h3>${h(reply)}${info(next)}${actions(b('copyQ:'+i,'复制'),b('readQ:'+i,'朗读'),b('again:'+i,'重新生成'))}</article>`).join('')}</div>
 ${input('question','师傅的原话或您的追问','','text','maxlength="600" placeholder="如 加氟必须花 800 元吗？"')}
 ${actions(primary('askNow','生成回复','chat'),b('tryAsk','试一句'),b('prices','核价依据'))}`)
 if(chat.length){$('conversation').scrollTop=$('conversation').scrollHeight;$('question').scrollIntoView({block:'nearest'})}
}
async function ask(text){
 if(!text.trim())throw Error('先写下师傅的话。')
 tone=$('tone').value
 const lines=report.quote_items.filter(q=>q.verdict!=='discount').map(q=>{
   const risk=report.risks.find(r=>r.names.includes(q.name))
   return {name:q.name,amount:q.amount,basis:q.name+' · '+lineNote(q),
     ask:risk?explainRisk(risk,report)[1].replace(/^师傅，/,''):'请确认总价、人工费和保修期。'}
 })
 $('question').disabled=true
 const response=await api('chat',{category:report.item.category,lines,text,tone,history:chat.slice(-4).flatMap(q=>[q.text,q.reply]),context:[report.item.category,report.depreciation?.age_years+'年',report.decision.reason,...report.risks.slice(0,6).map(r=>r.label)].join(' · '),online:online&&!data.demo})
 chat.push({text,...response});if(modal.open)setChat()
}
function sharing(){
 const r=report, copy=reportText(r)
 const intro=senior?'帮我看看这笔维修费好吗？':'我查了下这笔维修费，咱们一起看看。'
 const msg=[intro,demoTag()+r.item.category+'维修，'+copy.total,copy.charges+copy.gap,copy.title+'。'+copy.text,copy.note].filter(Boolean).join('\n')
 lastMessage=msg
 const refs=r.quote_items.filter(q=>q.matched).slice(0,10).map(q=>q.ref_range.matched_alias+' '+fmt(q.amount)+' ｜ 参考 '+fmt(q.ref_range.low)+'～'+fmt(q.ref_range.high))
 imgUrl=shareImage(['修查查  /  家庭核价单',demoTag()+r.item.category+'维修',
 (r.created_at||today()).slice(0,10)+'   '+copy.total,copy.charges,copy.gap,copy.title,copy.text,
 ...refs,'可以这样问师傅',...questions(r),copy.note].filter(Boolean))
 const download='<a class="btn" download="修查查-家庭核价.png" href="'+imgUrl+'">保存核价长图</a>'
 panel(senior?'发给孩子看看':'发给家人',`<p class="say">${h(msg)}</p>${actions(primary('copy','复制消息'),download,navigator.share?b('native','系统分享'):'')}${info('保存图片后可在微信中发送。分享前请先预览。')}<img class="preview" src="${imgUrl}" alt="家庭核价长图预览">`)
}
  function rental() {
    const options = [
      ['tenancy', '住房', ['租住', '自有']],
      ['ownership', '家电归属', ['不清楚', '房东', '自己']],
      ['damage', '损坏原因', ['待检测', '正常使用', '可能人为']],
      ['contract', '合同维修约定', ['不清楚', '房东承担', '租客承担', '未约定']],
      ['covered', '是否在保', ['不清楚', '在保', '过保']],
      ['notified', '联系房东', ['还没有', '已联系']],
      ['style', '沟通语气', ['礼貌沟通', '简洁直接', '正式确认']]
    ]
    panel('租房维修助手', '<div class="grid" id="rentForm">' + options.map(([k, t, opt]) => select(k, t, opt, rent[k])).join('') +
      input('budget', '维修预算（选填）', rent.budget, 'number') + input('income', '月收入（选填）', rent.income, 'number') + input('available', '可支配预算（选填）', rent.available, 'number') + '</div><div id="advice"></div>' + actions(primary('copy', '复制沟通文案'), report ? '' : b('rentEntry', '开始核价')) + info('建议仅供协商，请结合当地规定、合同与检测结果。收入和预算仅用于当前页面。'))
    updateRent()
  }

  function updateRent() {
    $('rentForm').querySelectorAll('select,input').forEach(el => rent[el.id] = el.value)
    const a = rent,
      p = report?.decision.total_quote_amount
    const conclusion = a.tenancy === '自有' ? '自有住房，先核对设备保修。' : a.ownership === '自己' ? '自有设备，可能需要自行安排维修。' : a.ownership !== '房东' || a.damage === '待检测' ? '信息不足，请先核实归属和损坏原因。' : a.damage === '可能人为' ? '可能需租客承担，建议先共同确认损坏原因。' : a.contract === '租客承担' ? '先与房东协商，核对合同适用范围。' : '正常使用损坏可能由房东承担，建议提前确认。'
    const money = p == null ? '报价还需确认' : '报价 ' + fmt(p)
    lastMessage = ({
      礼貌沟通: '房东您好，麻烦您帮忙看一下，',
      简洁直接: '您好，',
      正式确认: '您好，为便于双方留存，现确认以下维修事项。'
    })[a.style] + (report?.item.category || '家电') + '需要检修，' + money + '。请确认由谁安排、费用如何承担以及是否需要垫付，谢谢。'
    const ratio = ['budget', 'income', 'available'].map((k, i) => +a[k] > 0 && p != null ? '占' + ['维修预算', '月收入', '可支配预算'][i] + (100 * p / a[k]).toFixed(1) + '%' : '').filter(Boolean).join(' · ')
    $('advice').innerHTML = alertBox(conclusion + (a.covered === '在保' ? ' 先联系官方售后。' : '') + (a.notified === '还没有' ? ' 先通知房东。' : '')) + info(ratio + (+a.budget > 0 && p > a.budget ? ' · 超预算 ' + fmt(p - a.budget) : '')) + '<p>' + h(lastMessage) + '</p>' + info('拍照留证 → 确认承担方和垫付方式 → 核对明细 → 保存收据与保修凭证')
  }

  function voice() {
    panel('师傅只说了价格', info('可输入或口述，例如“空调加氟800元，上门费100元”。语音可能由浏览器在线处理，请勿说出个人信息。') + '<textarea id="words" rows="4" aria-label="口述报价"></textarea>' + actions(b('record', '开始说话', '', 'mic'), b('end', '停止录音'), primary('parseWords', '核对识别结果'), b('toForm', '直接手填')))
  }
  let rec
  modal.onclose = () => {
    rec?.abort();
    rec = null;
    stop();
    document.body.append($('player'), $('toast'))
  }

  function recognize() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SR) throw Error('浏览器不支持语音识别，请在文本框手填。')
    rec?.abort();
    rec = new SR();
    rec.lang = 'zh-CN'
    rec.onresult = e => {
      if ($('words')) $('words').value = e.results[0][0].transcript
    }
    rec.onerror = () => tip('语音未成功，请检查授权或手写输入。')
    rec.start();
    tip('请说出项目和金额。')
  }

  function spokenNumber(text) {
    const scales = {十:10, 百:100, 千:1000, 万:10000}
    let sum=0, current=0
    for (const ch of text.replaceAll('两','二').replaceAll('〇','零')) {
      if (scales[ch]) {
        if (ch==='万') sum=(sum+current)*10000
        else sum+=(current||1)*scales[ch]
        current=0
      } else current=current*10+'零一二三四五六七八九'.indexOf(ch)
    }
    return String(sum+current)
  }

  function parseWords() {
    const t = $('words').value.replace(/(\d),(?=\d{3}(?:\D|$))/g,'$1').replace(/[零〇一二两三四五六七八九十百千万]+(?=元|块)/g,spokenNumber)
    const cat = cats.find(x => t.includes(x))
    const names = [...Object.keys(terms), '上门费', '检测费', '清洗', '人工费', '维修费', '安装费', '铜管', '优惠']
    const items = []
    for (const s of t.split(/[，,。；;、\n]/)) {
      if (/\d\s*[-~～至]\s*\d|%/.test(s)) throw Error('价格区间或比例请改为确定的金额。')
      const n = s.match(/-?\d+(?:\.\d+)?/g),
        key = names.find(k => s.includes(k))
      if (n?.length > 1) throw Error('每项只写一个金额，各项请用逗号隔开。')
      if (key && !n) items.push({...line(key),confidence:.3,description:s})
      if (n?.length === 1) items.push({
        ...line(key || '维修项目', +n[0]),
        confidence: .5,
        description: s
      })
    }
    if (!items.length) throw Error('请用阿拉伯数字填写金额，多项用逗号隔开，或点直接手填。')
    if (view === 'home') reset()
    else if (data.quote_items.some(q => q.name) && !confirm('用口述明细替换当前收费项目？')) return
    if (cat && cat !== data.item.category) data.item={...fresh().item,category:cat,name:cat}
    data.quote_items = items;
    data.total_amount = null;
    warning = '请对照口述内容确认每个项目和金额。'
    view = 'form';
    step = senior && cat ? 1 : 0;
    render()
  }

  function receive(file) {
    if (!file) return
    if (file.size > 10485760) return tip('图片不能超过 10 MB')
    photo = file
    panel('核对照片', `<img id="pic" class="preview" alt="您的报价单">${info(online?'将把图片发送到配置的 AI 服务，可能产生费用。请先遮挡电话、住址等信息。':'当前为离线演示，仅匹配三张基础样例，其他图片请对照手填。')}${actions(primary('upload',online?'同意发送，开始识别':'匹配样例或手填'),b('photo','重新选择'),b('camera','重新拍摄'))}`)
    const url = URL.createObjectURL(file);
    $('pic').onload = () => URL.revokeObjectURL(url);
    $('pic').src = url
  }
  async function upload() {
    const f = new FormData();
    f.append('file', photo);
    f.append('demo_mode', String(!online))
    const flow = scenario;
    panel('正在读取报价单', info(online ? '正在识别项目和金额，请稍候。' : '正在匹配本地样例。'))
    const r = await api('quote/parse', f)
    if (!modal.open) return
    reset();
    scenario = flow;
    data.demo = r.mode === 'demo'
    const m = r.suggested_item || {}
    data.item = {
      ...data.item,
      ...m,
      category: cats.includes(m.category) ? m.category : '空调',
      name: m.name || m.category || '空调'
    }
    data.quote_items = r.items.length && r.mode !== 'fallback' ? r.items : [line()]
    data.raw_image_path = r.raw_image_path;
    data.total_amount = r.total_amount
    if (data.demo) activeCase = 'p' + cfg.presets.findIndex(p => p.preset_id === r.suggested_preset_id)
    warning = r.warning || (data.demo ? '已匹配预置模拟单，请核对。' : !cats.includes(m.category) ? '未识别品类，请手动选择。' : '请确认识别内容，特别是数量、计价单位和保修范围。')
    view = 'form';
    render()
  }
  async function historyPanel() {
    const rows = await api('records?limit=200')
    panel('核价记录', rows.length ? rows.map(r => `<article class="line"><div><strong>${h(r.item_name)} · ${fmt(r.total_amount)}</strong>${info(r.created_at.slice(0,10)+' · '+(r.suggestion_label))}</div>${actions(b('open:'+r.id,'查看'),b('delete:'+r.id,'删除','danger'))}</article>`).join('') : info('还没有保存记录。完成核价后可以手动保存。'))
  }
  async function refs() {
    const rows = await api('references')
    panel('参考价与来源', info('共 ' + rows.length + ' 条本地演示参考，未独立核实，未按地区或品牌调价。请以当地同型号服务范围为准。') + cats.map(c => `<details><summary>${c}</summary>${rows.filter(r=>r.category===c).map(r=>`<p><b>${h(r.item_alias.split(',')[0])}</b> · ${fmt(r.low)}～${fmt(r.high)} / ${r.unit}<br><small>${h(r.basis)} · ${r.updated_at} · ${h(r.scope)}</small></p>`).join('')}</details>`).join(''))
  }

  function glossary(name) {
    const list = Object.entries(terms)
    const match = list.find(([k]) => name?.includes(k)||name&&k.includes(name))
    panel('维修术语 · 大白话', (match ? alertBox(match.join(' · ')) : name ? info('暂时没有这个术语，可以请师傅解释收费范围和检测依据。') : '') + list.map(([k, v]) => `<details><summary>${k}</summary><p>${v}</p></details>`).join('') + info('以上只解释常见用途，实际故障要靠现场检测。'))
  }
  async function run(action) {
    const [a, i] = action.split(':')
    switch (a) {
      case 'close':
        modal.close();
        break
      case 'home':
        goHome();
        break
      case 'mode':
        read();
        senior = !senior;
        step = 0;
        localStorage.xccMode = senior ? 'senior' : 'standard'
        history.replaceState(null, '', senior ? '/senior' : '/');
        render();
        break
      case 'resume':
        reset();
        Object.assign(data, JSON.parse(sessionStorage.xccDraft).data);
        ({
          scenario,
          warning
        } = JSON.parse(sessionStorage.xccDraft));
        view = 'form';
        render();
        break
      case 'manual':
        startForm();
        break
      case 'renter':
      case 'rentEntry': {
        const prev = rent;
        startForm('rent');
        rent = prev;
        break
      }
      case 'family':
        scenario = 'family';
        panel('家人一起核价', info('选取家人发来的报价截图，核对后即可生成家庭核价长图。') + actions(primary('photo', '从相册选照片'), b('toForm', '手动填写'), b('case:2', '体验模拟案例')));
        break
      case 'toForm':
        if (view === 'form') modal.close();
        else startForm(scenario);
        break
      case 'case':
        return examples(i)
      case 'preset':
        return examples('p' + i)
      case 'cases':
        panel('选择模拟案例', storyCards() + '<h3>基础演示单</h3>' + sampleButtons());
        break
      case 'reset':
        if (activeCase !== null) return examples(activeCase);
        goHome();
        break
      case 'refs':
        return refs()
      case 'terms':
        glossary();
        break
      case 'term':
        glossary(report.quote_items[i].name);
        break
      case 'history':
        return historyPanel()
      case 'open':
        loadRecord(await api('records/' + i));
        break
      case 'delete':
        if (confirm('永久删除这条记录及未被其他记录使用的原图？')) {
          const r = await fetch('/api/records/' + i, {
            method: 'DELETE'
          });
          if (!r.ok) throw Error('删除失败')
          localStorage.removeItem('xcc-check-' + i);
          return historyPanel()
        }
        break
      case 'privacy':
        panel('隐私说明', info('数据保存在本机。云端识别会发送图片，在线议价会发送报价和对话。上传前请遮挡隐私信息。未引用原图超过 24 小时后在下次启动时清理。删除记录会移除独占图片。') + info('估值和价格均为演示参考，请核实服务内容和真实成交条件。'));
        break
      case 'cloud':
        panel('识别设置', info(cfg.ai ? '在线模式将向模型服务发送您确认的图片或对话，可能产生费用。' : '未配置密钥。可在项目 .env 文件配置 OPENAI_API_KEY 或 GEMINI_API_KEY，然后重启。') + actions(primary('offline', '使用离线演示'), cfg.ai ? b('online', '同意并开启 AI') : ''));
        break
      case 'offline':
      case 'online':
        online = a === 'online' && cfg.ai;
        render();
        break
      case 'quoteSource':
        scenario = ''
        panel('拍照核价', actions(
          primary('camera', '现场拍照', 'camera'),
          b('photo', '选择图片', '', 'image')
        ) + info('可从相册或电脑选择报价单，也可以直接拖入图片。支持 JPG、PNG、WebP，最大 10 MB。'))
        break
      case 'photo':
      case 'camera':
        $(a).value = '';
        $(a).click();
        break
      case 'upload':
        return upload()
      case 'voice':
        voice();
        break
      case 'record':
        recognize();
        break
      case 'end':
        rec?.stop();
        break
      case 'parseWords':
        parseWords();
        break
      case 'cat':
        $('category').value = cats[i];
        $('category').dispatchEvent(new Event('input', {
          bubbles: true
        }));
        render(false);
        break
      case 'next':
      case 'prev':
        read();
        if (step === 1 && a === 'next') validLines();
        step += a === 'next' ? 1 : -1;
        render();
        break
      case 'skip':
        $('purchase_price').value = '';
        $('purchase_date').value = '';
        return evaluate()
      case 'add':
      case 'discount':
      case 'remove':
        read()
        if (a === 'remove') {
          if (!confirm('删除这项收费？')) return;
          if (data.quote_items.length === 1) data.quote_items = [line()];
          else data.quote_items.splice(i, 1)
        } else data.quote_items.push(line(a === 'add' ? '' : '优惠'))
        remember();
        render(false);
        break
      case 'evaluate':
        return evaluate()
      case 'save':
        if (!report.record_id) return evaluate(true);
        break
      case 'edit':
        report = null;
        view = 'form';
        step = 0;
        chat = [];
        sim = {};
        checks = [];
        warning = '请核对单据总额与分项，重新评估后可另存。';
        render();
        break
      case 'rent':
        rental();
        break
      case 'sim':
        if (senior) panel('修还是换？', '<p>' + h(reportText(report).title + '。' + reportText(report).text) + '</p>' + actions(b('listen', '听听建议'), b('share', '请家人看看'), b('moreSim', '查看详细计算')));
        else openSim();
        break
      case 'moreSim':
        openSim();
        break
      case 'restore':
        sim = {};
        openSim();
        break
      case 'chat':
        setChat();
        break
      case 'ask':
        setChat();
        $('question').value = explainRisk(report.risks[i],report)[1];
        break
      case 'askNow':
        return ask($('question').value)
      case 'tryAsk':
        return ask('师傅说' + report.quote_items[0].name + '就得这个价，我该怎么问？')
      case 'again':
        return ask(chat[i].text)
      case 'prices':
        return refs()
      case 'share':
        sharing();
        break
      case 'native':
        return navigator.share({
          text: lastMessage
        })
      case 'copy':
      case 'copyQ':
        await navigator.clipboard.writeText(a === 'copy' ? lastMessage : chat[i].reply);
        tip('已复制');
        break
      case 'showQ':
        panel('请师傅看看', '<h1>' + h(questions(report)[i]) + '</h1>' + actions(b('speakQ:' + i, '读给师傅听'), b('showQ:' + ((+i + 1) % 3), '下一句话'), b('chat', '返回问题')));
        break
      case 'readQ':
        speak(chat[i].reply);
        break
      case 'speakQ':
        speak(questions(report)[i], true);
        break
      case 'help':
        speak('您好。有维修单请点拍照看价格，已拍好请从手机选照片。只有口头报价请点师傅只说了价格。', true);
        break
      case 'listen':
        speak(demoTag() + reportText(report).brief, senior);
        break
      case 'pause':
        speechSynthesis.paused ? speechSynthesis.resume() : speechSynthesis.pause();
        break
      case 'repeat':
      case 'speed':
        speak($('player').dataset.text, a === 'speed' ? !$('player').dataset.slow : !!$('player').dataset.slow);
        break
      case 'stop':
        stop();
        break
      case 'feedback':
        panel('反馈实际成交价', input('city', '所在城市') + input('project', '维修项目', report.quote_items.map(q => q.name).join('、')) + input('paid', '实付金额（元）', '', 'number') + input('outcome', '维修结果') + input('period', '保修时长') + info('自报数据仅存本机，不直接调整价格库。') + primary('postFeedback', '提交反馈'));
        break
      case 'postFeedback':
        if (report.decision.total_quote_amount == null) throw Error('先补齐报价。')
        await api('feedback', {
          category: report.item.category,
          city: $('city').value,
          project: $('project').value,
          quoted: report.decision.total_quote_amount,
          actual: num($('paid').value),
          result: $('outcome').value,
          warranty: $('period').value
        })
        modal.close();
        tip('已保存到本机');
        break
    }
  }
  document.addEventListener('click', async e => {
    const el = e.target.closest('[data-a]')
    if (!el || busy && !['close', 'stop'].includes(el.dataset.a)) return
    if (el.dataset.a === 'close') {
      modal.close();
      return
    }
    if (el.dataset.a === 'stop') {
      stop();
      return
    }
    try {
      busy = true;
      await run(el.dataset.a)
    } catch (err) {
      const msg = err.message === 'Failed to fetch' ? '连接失败，请检查本地服务后重试。' : err.message
      if ($('error')) $('error').textContent = msg
      if (el.dataset.a === 'upload') panel('识别未完成', info(msg) + b('toForm', '转为手填'))
      else if (modal.open) {
        $('pt').textContent = msg;
        if ($('question')) $('question').disabled = false
      } else tip(msg)
    } finally {
      busy = false
    }
  })
  modal.oninput = e => {
    if ($('rentForm')) updateRent()
    const t = e.target,
      k = t.dataset.sim || t.dataset.slider
    if (k) {
      sim[k] = num(t.value)
      if (t.dataset.slider) $(k).value = t.value
      else if ($('slide' + k)) $('slide' + k).value = t.value
      calculate()
    }
  }
  main.onchange = e => {
    const i = e.target.dataset.check
    if (i != null) {
      checks[i] = e.target.checked;
      if (report.record_id) localStorage['xcc-check-' + report.record_id] = JSON.stringify(checks)
    }
  }
  for (const k of ['photo', 'camera']) $(k).onchange = () => receive($(k).files[0])
  window.ondragover = e => e.preventDefault()
  window.ondrop = e => {
    e.preventDefault();
    if (view === 'home') receive(e.dataTransfer.files[0])
  }
  render()
