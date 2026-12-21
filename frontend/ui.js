export const $ = id => document.getElementById(id)
export const h = x => String(x ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", "&#39;")
export const fmt = x => x == null ? '待补齐' : '¥' + Number(x).toLocaleString('zh-CN', {
  maximumFractionDigits: 2
})
export const num = x => x == null || x === '' ? null : Number(x)
const paths = {
  camera: 'M3 8h4l2-4h6l2 4h4v12H3z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  image: 'M3 3h18v18H3z M3 17l5-5 4 4 4-5 5 6 M10 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  edit: 'M13 5H4v15h15v-9 M9 15l1-4 9-9 3 3-9 9z',
  time: 'M3 11a9 9 0 1 1 1 6 M3 5v6h5 M12 7v5l3 2',
  book: 'M4 19V4h16v16H6a2 2 0 0 1 0-4h14 M8 9h8',
  heart: 'M12 21 3 12C-2 4 8 0 12 7c4-7 14-3 9 5z',
  home: 'M2 11 12 3l10 8 M5 9v12h14V9 M10 21v-7h4v7',
  mic: 'M9 6a3 3 0 1 1 6 0v6a3 3 0 0 1-6 0z M5 11a7 7 0 1 0 14 0 M12 18v4',
  sound: 'M3 9h4l6-5v16l-6-5H3z M17 8q4 4 0 8 M20 5q7 7 0 14',
  chat: 'M3 4h18v13H9l-6 4z M8 9h8 M8 13h5',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  shield: 'M12 2 3 6v6q1 7 9 10 8-3 9-10V6z M8 12l3 3 5-6',
  share: 'M9 8l3-4 3 4 M12 4v11 M5 10H3v11h18V10h-2',
  scan: 'M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5 M2 12h20',
  snow: 'M12 2v20M3 7l18 10M3 17 21 7M9 4l3 3 3-3M9 20l3-3 3 3',
  close: 'M6 6l12 12M6 18 18 6',
  bars: 'M4 20V10h4v10z M10 20V4h4v16z M16 20v-7h4v7z',
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4 21a8 7 0 0 1 16 0',
}
export const ic = k => paths[k] ? `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[k]}"/></svg>` : ''
export const b = (a, t, c = '', i = '') => `<button type="button" class="${c}" data-a="${h(a)}">${ic(i)}${h(t)}</button>`
export const input = (id, label, val = '', type = 'text', atts = '') => `<label>${h(label)}<input id="${id}" type="${type}" value="${h(val)}" ${type==='number'?'step="any" inputmode="decimal"':''} ${atts}></label>`
export const select = (id, label, options, v) => `<label>${label}<select id="${id}">${options.map(o=>`<option ${o===v?'selected':''}>${h(o)}</option>`).join('')}</select></label>`
export const logo = `<button class="logo" data-a="home"><img src="/static/logo.svg" alt="">修查查</button>`
export const panel = (title, html) => {
  document.body.append($('player'), $('toast'))
  $('panel').innerHTML = `<div class="row split top"><h2 id="pt">${h(title)}</h2>${b('close','关闭','plain','close')}</div>${html}`
  if (!$('panel').open) $('panel').showModal()
  $('panel').scrollTop = 0
}
let timer
export function tip(t) {
  clearTimeout(timer);
  ($('panel').open ? $('panel') : document.body).append($('toast'));
  $('toast').textContent = t;
  $('toast').hidden = false;
  timer = setTimeout(() => $('toast').hidden = true, 3800)
}
export async function api(path, data, signal) {
  const form = data instanceof FormData
  const r = await fetch('/api/' + path, {
    method: data ? 'POST' : 'GET',
    signal,
    headers: data && !form ? {
      'Content-Type': 'application/json'
    } : {},
    body: data ? (form ? data : JSON.stringify(data)) : undefined
  })
  const x = await r.json()
  if (!r.ok) throw Error(typeof x.detail === 'string' ? x.detail : '请检查必填字段、金额和数量。')
  return x
}
export function stop() {
  window.speechSynthesis?.cancel();
  $('player').hidden = true
}
export function speak(t, slow = false) {
  stop()
  if (!window.speechSynthesis) return tip('浏览器不支持朗读，请查看大字文字。')
  const u = new SpeechSynthesisUtterance(t.replaceAll('¥', '人民币'))
  u.lang = 'zh-CN';
  u.rate = slow ? .73 : .96
  const player = $('player')
  if ($('panel').open) $('panel').append(player)
  player.innerHTML = b('pause', '暂停 / 继续') + b('repeat', '重听') + b('speed', slow ? '正常速度' : '慢速') + b('stop', '停止')
  player.hidden = false
  player.dataset.text = t;
  player.dataset.slow = slow ? '1' : ''
  u.onend = () => {
    if (!speechSynthesis.speaking) player.hidden = true
  }
  u.onerror = e => {
    if (!['interrupted', 'canceled'].includes(e.error)) {
      tip('未找到可用语音，请阅读页面文字。');
      player.hidden = true
    }
  }
  speechSynthesis.speak(u)
}
export function shareImage(lines) {
  const c = document.createElement('canvas'),
    ctx = c.getContext('2d'),
    w = 960
  const font = ' "Microsoft YaHei",sans-serif'
  c.width = w
  const rows = []
  for (const [i, line] of lines.entries()) {
    const size = i === 0 ? 52 : i === 1 ? 44 : 34
    ctx.font = 'bold ' + size + 'px' + font
    let text = ''
    // Keep prices, units and trailing punctuation together on the family card.
    const tokens = line.match(/(?:\d{4}-\d{2}-\d{2}|¥?[\d,]+(?:\.\d+)?(?: ?[元年笔项%])?|.)[。，、？！：]*/gu) || []
    for (const s of tokens) {
      if (text && ctx.measureText(text + s).width > w - 152) {
        rows.push({
          text,
          size
        });
        text = ''
      }
      text += text ? s : s.trimStart()
    }
    rows.push({
      text,
      size,
      last: true
    })
  }
  c.height = rows.reduce((y, r) => y + r.size + 19 + (r.last ? 20 : 0), 134)
  ctx.fillStyle = '#eff5ff';
  ctx.fillRect(0, 0, w, c.height)
  ctx.fillStyle = 'white';
  ctx.fillRect(30, 30, w - 60, c.height - 60)
  let y = 75
  for (const r of rows) {
    ctx.fillStyle = r.size > 34 ? '#174eca' : '#192e48';
    ctx.font = (r.size > 34 ? 'bold ' : '') + r.size + 'px' + font
    ctx.fillText(r.text, 76, y + r.size);
    y += r.size + 19 + (r.last ? 20 : 0)
  }
  return c.toDataURL('image/png')
}
export const terms = {
  '加氟': '补充搬运热量的制冷剂。制冷变差有多种原因，先问检漏结果、型号和用量。',
  '制冷剂': '输送热量的介质。制冷变差时，先问是否泄漏、需补多少。',
  '压缩机': '推动制冷剂循环的核心部件。不开机不一定是它损坏，请看启动和电流检测结果。',
  '电容': '帮助电机启动或运转的小零件。启动困难时，可请师傅展示容量检测值。',
  '主控板': '控制各部件运行的电路板。程序异常时应先排除供电和接线问题，请核对板号。',
  '排水泵': '把积水抽走的小泵。不排水也可能是堵塞，请先确认排水管是否畅通。',
  '打压检漏': '用压力变化检查管路是否泄漏。请问漏点在哪里、保压多久、补漏是否另算。',
  '高空作业费': '室外危险位置作业的附加费用。请核实楼层、实际作业位置和收费标准。',
  '传感器': '测量温度或水位的小部件。读数异常时请先检查线束，再核对检测值。',
  '蒸发器': '吸收热量的换热部件。制冷弱或结霜时，请确认清洗能否解决。',
  '冷凝器': '排出热量的换热部件。散热差时先确认积灰或通风情况，询问更换依据。',
  '排水阀': '控制排水通道开关的零件。漏水或排不出水时，请确认有无异物堵塞。'
}
