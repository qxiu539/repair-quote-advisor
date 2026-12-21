// Turn the assessment into everyday language without recalculating its verdict.
const yuan = n => n.toLocaleString('zh-CN', {maximumFractionDigits: 2}) + ' 元'

function reviewMessage(warning, report) {
  if (warning.startsWith('单据总额') && report.line_items_total_amount != null)
    return `单子上写的是 ${yuan(report.decision.total_quote_amount)}，一笔笔加起来是 ${yuan(report.line_items_total_amount)}。请让师傅确认到底收多少。`
  if (warning.includes('单价乘以')) return '有的项目按单价和数量算出来，跟单子上的钱对不上。请核对下面的明细。'
  if (warning.includes('补齐项目')) return '请先补上漏掉的项目和金额。免费的就填 0。'
  if (warning.includes('置信度')) return '有些字没看清，请对照原单确认项目和金额。'
  if (warning.includes('合计行')) return '单子上有几个合计数，对不上。请删掉小计，只在总价栏填最后要付的钱。'
  if (warning.includes('购买日期')) return '请补充或核对购买日期和当时的价格。'
  if (warning.includes('购买价格')) return '请核对一下当初买这台家电花了多少钱。'
  if (warning.includes('减免') || warning.includes('优惠')) return '请核对收费和优惠，看看有没有漏填收费，或把优惠多减了一次。'
  return warning
}

export function advice(d, dep, category) {
  const age = dep.age_years ? `用了 ${dep.age_years} 年` : '刚买不久'
  const value = `这台${category}${age}，估计还值 ${yuan(dep.residual_value)}。`
  const short = dep.remaining_years < 2
  if (d.suggestion === 'replace') {
    const reason = d.rule_id === 'R2' ? '按一般使用年限估算，可能用不了两年了。' : `这次修就要 ${yuan(d.total_quote_amount)}。`
    return {title: '先看看换一台要多少钱', text: value + reason + '先问问修好能保多久，再决定要不要换新。'}
  }
  if (d.suggestion === 'negotiate') {
    const next = short ? '可能用不了两年了，问问有没有更省钱的修法。' : `可以试着跟师傅商量，${yuan(d.target_negotiate_price)}左右能不能修好。`
    return {title: '先谈谈价格，再决定要不要修', text: value + next}
  }
  return {title: '从总价看，可以考虑修', text: value + '按一般使用年限算，预计还能用 ' + dep.remaining_years + ' 年。修之前先确认总价和保修期。'}
}

export function lineNote(q) {
  if (q.amount == null) return '这笔还没填多少钱，免费的话请填 0。'
  if (q.amount_mismatch) return '单价乘以数量，跟这笔金额对不上。'
  if (q.needs_review) return '这行没看清，请对照原单确认。'
  if (q.verdict === 'discount') return '这笔优惠从总价里扣，单项比价时不扣。'
  if (!q.ref_range) return '没找到能直接比较的价格，请问清楚这笔钱怎么算。'
  if (q.verdict === 'suspicious') return `参考价最高 ${yuan(q.ref_range.high)}，这笔高了 ${yuan(q.overpay)}。`
  if (q.amount === 0) return '这项写的是免费，问问有没有附加条件。'
  if (q.amount < q.ref_range.low) return '这笔比参考价低，先确认配件质量和有没有另外收费。'
  return '这笔在参考价范围内。'
}

// Keep questions safe for family sharing. Never interpolate free-form receipt text.
const checks = {
  '请补录金额': ['这笔没写多少钱', '师傅，这一项收多少钱？能帮我写上吗？'],
  '单价乘以数量与金额不符': ['按单价和数量算，金额对不上', '师傅，能帮我再算一遍这笔钱吗？'],
  '识别置信度低，请确认': ['这行没看清', '师傅，能把这项的名称和金额再写清楚些吗？'],
  '同名收费重复出现': ['同一项写了两次', '师傅，这两笔分别做了什么？'],
  '组合收费待拆分': ['几项费用算在了一起', '师傅，能分开写一下每项多少钱、哪些一定要做吗？'],
  '可能另有费用': ['可能还要另外付钱', '师傅，算上材料和人工，最后一共要付多少钱？'],
  '计价单位缺失': ['没写清楚按什么收费', '师傅，这笔按什么算？能当面量一下，把单价和用量写上吗？'],
  '配件型号待确认': ['先问清换的是什么配件', '师傅，换的是原厂件还是通用件？能写下型号和保修期吗？'],
  '已接近同类新机参考低价': ['修这一回花费不低，值得和同类新机比比价', '师傅，如果今天先不修，要付多少钱？'],
  '请核对保修范围': ['这次维修可能还在保修期内', '师傅，这个问题能免费保修吗？'],
  '已有多次维修记录': ['这台家电已经修过好几次了', '师傅，这次和上次是同一个问题吗？能免费返修吗？']
}

export function explainRisk(r, report) {
  if (r.level === 'high') {
    const price = yuan(r.amount)
    const name = r.names[0]
    let question = `师傅，这 ${price}都包括什么？能把材料费和人工费分开写吗？`
    if (/加氟|加氨|制冷剂|冷媒/.test(name)) question = `师傅，这 ${price}能加多少制冷剂？查漏和人工还要另收费吗？`
    if (/高空/.test(name)) question = `师傅，我家这个位置为什么要收高空作业费？这 ${price}是怎么算的？`
    // The engine emits one high-price alert per flagged line, in receipt order.
    const index = report.risks.filter(risk => risk.level === 'high').indexOf(r)
    const q = report.quote_items.filter(line => line.verdict === 'suspicious')[index]
    return [q ? lineNote(q) : '这笔比参考价高', question]
  }
  if (r.label.endsWith('收费可能重叠')) {
    const pair = r.label.replace('收费可能重叠', '').replace('与', '和')
    return [pair + '可能有重复收费', `师傅，${pair}分别包括哪些服务？这两笔能抵扣吗？`]
  }
  if (r.level === 'unknown' && !checks[r.label])
    return ['没找到能直接比较的价格', '师傅，这项具体做些什么？是按次、按件，还是按用量收费？']
  return checks[r.label] || [r.label, r.ask]
}

export function questions(report) {
  const prompts = report.risks.map(r => explainRisk(r, report)[1])
  const d = report.decision
  if (d.suggestion === 'replace') prompts.push('师傅，如果今天先不修，要付多少钱？')
  if (d.suggestion === 'negotiate' && d.target_negotiate_price < d.total_quote_amount)
    prompts.push(`师傅，如果只修必要的部分，${yuan(d.target_negotiate_price)}左右能修好吗？`)
  return [...new Set([...prompts, '修好后能保多久？', '除了这些，还要另外付钱吗？', '能把材料费和人工费分开写吗？'])].slice(0, 3)
}

export function reportText(report) {
  const {decision: d, depreciation: dep, coverage: c, item, quote_items: lines} = report
  const high = lines.filter(q => q.verdict === 'suspicious')
  const discount = lines.some(q => q.verdict === 'discount')
  const count = c.count - c.matched
  const pending = report.needs_manual_review || !dep || d.suggestion === 'pending'
  const totalLabel = d.total_quote_amount == null ? '师傅的报价' : !report.totals_match ? '单子上写的总价' : '师傅一共报了'
  const total = d.total_quote_amount == null ? '还不知道一共要付多少钱。' : `${totalLabel} ${yuan(d.total_quote_amount)}。`
  const {title, text} = pending
    ? {title: '还不能判断修不修划算', text: [...new Set(report.warnings.map(w => reviewMessage(w, report)))].join('') || '请先核对报价和购买信息。'}
    : advice(d, dep, item.category)
  const charges = high.slice(0, 2).map(q => `${q.ref_range.matched_alias}要 ${yuan(q.amount)}，比参考价高 ${yuan(q.overpay)}。`)
  if (high.length > 2) charges.push(`另外还有 ${high.length - 2} 笔偏高。`)
  if (c.matched && !high.length) charges.push(c.matched === 1 ? '能查到参考价的这笔收费没有偏高。' : `查到参考价的 ${c.matched} 笔收费都没有偏高。`)
  if (count) charges.push(`${c.matched ? '还有' : '有'} ${count} 笔暂时没法比价。`)
  const extra = report.risks.find(r => r.level === 'check')
  if (extra && extra.label !== '已接近同类新机参考低价') charges.push(explainRisk(extra, report)[0] + '。')
  const note = (discount ? '比价时还没扣整单优惠。' : '') + (high.length
    ? '参考价来自演示数据，实际能省多少要看具体服务。' : '参考价来自演示数据，当地收费可能不同。')
  const gap = high.length > 1 ? `这 ${high.length} 笔加起来高了 ${yuan(d.estimated_overpay)}。` : ''
  const coverage = `共 ${c.count} 笔收费，${c.matched} 笔能比价。` +
    (c.money == null || !c.matched ? '' : `这些项目占收费金额的 ${c.money}%。`) +
    (count && c.unknown != null ? `没法比价的项目合计 ${yuan(c.unknown)}。` : '')
  const brief = [total, charges.join(''), gap, title + '。', text, note].join('')
  return {title, text, charges: charges.join(''), totalLabel, total, gap, coverage, note, brief, high: high.length, pending}
}
