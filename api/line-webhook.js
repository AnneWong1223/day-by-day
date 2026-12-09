const crypto = require('crypto');

const SUPABASE_URL = 'https://fdyfyzhqswkfuyupygkc.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_HBkTzh6y7WPWfDxIijGA2Q_FITqVknZ';
const CHANNEL_SECRET = process.env.LINE_CHANNEL_SECRET;
const CHANNEL_ACCESS_TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN;

function getTaiwanDateInfo(offsetDays = 0) {
  const now = new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * 86400 * 1000);
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const weekdays = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
  return { dateStr: `${yyyy}-${mm}-${dd}`, display: `${Number(mm)}月${Number(dd)}日 ${weekdays[now.getUTCDay()]}`, year: yyyy };
}

function verifySignature(bodyStr, signature) {
  if (!CHANNEL_SECRET) return true;
  return crypto.createHmac('sha256', CHANNEL_SECRET).update(bodyStr).digest('base64') === signature;
}

async function sbFetch(path, options = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
      Prefer: options.prefer || 'return=representation',
      ...(options.headers || {})
    }
  });
  if (!res.ok) throw new Error(`Supabase error: ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function replyLine(replyToken, messages) {
  const payloadMessages = Array.isArray(messages)
    ? messages
    : (typeof messages === 'object' ? [messages] : [{ type: 'text', text: String(messages) }]);

  const res = await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${CHANNEL_ACCESS_TOKEN}` },
    body: JSON.stringify({ replyToken, messages: payloadMessages })
  });
  if (!res.ok) {
    console.error('LINE Reply Error:', await res.text());
  }
}

function formatMembers(m) {
  return (Array.isArray(m) ? m : (m ? [m] : ['全家'])).join('・');
}

function canLineSeeItem(item, targetMembers, viewerContext) {
  if (!item.is_private) return true;
  if (!viewerContext || viewerContext.type === 'group' || !viewerContext.memberName) return false;
  const list = Array.isArray(targetMembers) ? targetMembers : (targetMembers ? [targetMembers] : ['全家']);
  return list.includes(viewerContext.memberName) || list.includes('全家');
}

function resolveMapTarget(eventsList) {
  const targetEv = eventsList.find(ev => ev.location && ev.location !== '香港') || eventsList[0];
  const rawText = `${targetEv.title || ''} ${targetEv.location || ''}`;
  if (/回港|出發|去香港|HX253|桃園機場/i.test(rawText)) {
    return { label: '導航至桃園機場', query: '臺灣桃園國際機場第一航廈' };
  }
  if (/回台|返台|BR868|香港機場|離港/i.test(rawText)) {
    return { label: '導航至香港機場', query: '香港國際機場' };
  }
  const q = (targetEv.location && targetEv.location !== '香港') ? targetEv.location : (targetEv.title || '香港國際機場');
  return { label: '開啟地圖', query: q };
}

function buildCuteCard({ title, subtitle, mainHeading, lines = [], bg = '#FAF7F0', btnBg = '#EFE9DC', button = null, quickReply = null }) {
  const contents = [
    { type: 'text', text: title, weight: 'bold', size: 'md', color: '#3D3127', wrap: true }
  ];
  if (subtitle) contents.push({ type: 'text', text: subtitle, size: 'xs', color: '#7A6B5D', margin: 'xs', wrap: true });
  contents.push({ type: 'separator', margin: 'md', color: '#E6DDD0' });
  if (mainHeading) contents.push({ type: 'text', text: mainHeading, weight: 'bold', size: 'md', color: '#3D3127', margin: 'md', wrap: true });

  lines.forEach(line => {
    contents.push({ type: 'text', text: line, size: 'sm', color: '#4A4238', margin: 'sm', wrap: true });
  });

  if (button) {
    contents.push({
      type: 'button',
      style: 'secondary',
      color: btnBg,
      height: 'sm',
      margin: 'lg',
      action: { type: 'uri', label: button.label, uri: button.uri }
    });
  }

  contents.push({ type: 'text', text: '最新完整內容請至 DAY BY DAY 網站查看。', size: 'xs', color: '#8C7F70', margin: 'lg', wrap: true });

  const msg = {
    type: 'flex',
    altText: `${title}${mainHeading ? '｜' + mainHeading : ''}`,
    contents: {
      type: 'bubble',
      body: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: bg,
        paddingAll: '20px',
        contents
      }
    }
  };
  if (quickReply) msg.quickReply = quickReply;
  return msg;
}

async function handleQuickAdd(text, viewerContext) {
  const clean = text.trim();
  const todayInfo = getTaiwanDateInfo(0);
  const isPrivate = /@私密/.test(clean);
  const memberMatches = clean.match(/@(安姊|媽媽|爸爸|弟弟|全家)/g);
  const defaultMember = (viewerContext && viewerContext.memberName) ? viewerContext.memberName : '安姊';
  const rawMembers = memberMatches ? memberMatches.map(s => s.replace('@', '')) : [defaultMember];
  if (isPrivate && viewerContext && viewerContext.memberName) {
    rawMembers.push(viewerContext.memberName);
  }
  const members = Array.from(new Set(rawMembers));
  const withoutTags = clean.replace(/@(安姊|媽媽|爸爸|弟弟|全家|私密)/g, '').trim();

  if (withoutTags.startsWith('刪除行程')) {
    const body = withoutTags.replace(/^刪除行程\s*/, '');
    const m = body.match(/^(?:(?:(\d{4})[\/\-])?(\d{1,2})[\/\-](\d{1,2})\s+)?(.+)$/);
    if (!m || !m[4]) return buildCuteCard({ title: '格式小提醒', mainHeading: '請輸入正確刪除格式', lines: ['刪除行程 2026/12/09 測試明日提醒', '或直接打：刪除行程 測試明日提醒'], bg: '#F2F6F0' });
    const keyword = m[4].trim();
    let query = `events?title=ilike.*${encodeURIComponent(keyword)}*`;
    if (m[2] && m[3]) {
      const year = m[1] || todayInfo.year;
      query += `&event_date=eq.${year}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
    }
    const deleted = await sbFetch(query, { method: 'DELETE' });
    if (!deleted || deleted.length === 0) return buildCuteCard({ title: '查詢結果', mainHeading: `找不到「${keyword}」`, lines: ['請確認日期或關鍵字是否正確。'], bg: '#F2F6F0' });
    return buildCuteCard({ title: 'day by day. | 行程已刪除', subtitle: `共移除 ${deleted.length} 筆`, lines: deleted.map(d => `• ${d.event_date} ${d.title}`), bg: '#F2F6F0' });
  }

  if (withoutTags.startsWith('刪除待辦')) {
    const keyword = withoutTags.replace(/^刪除待辦\s*/, '').trim();
    if (!keyword) return buildCuteCard({ title: '格式小提醒', lines: ['請輸入：刪除待辦 買蝴蝶酥'], bg: '#FDF4F3' });
    const deleted = await sbFetch(`todos?title=ilike.*${encodeURIComponent(keyword)}*`, { method: 'DELETE' });
    if (!deleted || deleted.length === 0) return buildCuteCard({ title: '查詢結果', lines: [`找不到符合「${keyword}」的待辦事項。`], bg: '#FDF4F3' });
    return buildCuteCard({ title: 'day by day. | 待辦已刪除', subtitle: `共移除 ${deleted.length} 筆`, lines: deleted.map(d => `• ${d.title}`), bg: '#F2F6F0' });
  }

  if (withoutTags.startsWith('行程')) {
    const body = withoutTags.replace(/^行程\s*/, '');
    const m = body.match(/^(?:(\d{4})[\/\-])?(\d{1,2})[\/\-](\d{1,2})(?:\s+(\d{1,2}:\d{2}))?\s+(.+)$/);
    if (!m) return buildCuteCard({ title: '格式小提醒', lines: ['行程 2027/02/03 葵芳逛街 @全家', '私密行程：行程 05/10 訂媽媽禮物 @安姊 @私密'], bg: '#F2F6F0' });
    const year = m[1] || todayInfo.year;
    const dateStr = `${year}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
    const startTime = m[4] || null;
    const parts = m[5].split('|').map(s => s.trim());
    const title = parts[0];
    const location = parts[1] || null;

    await sbFetch('events', {
      method: 'POST',
      body: JSON.stringify([{ title, location, event_date: dateStr, start_time: startTime, is_all_day: !startTime, is_private: isPrivate, member: members, category: '家庭旅行' }])
    });
    const lines = [
      `日期：${dateStr}${startTime ? ' ' + startTime : ''}`,
      `項目：${isPrivate ? '🔒 ' : ''}${title}`,
      `成員：${members.join('・')}${isPrivate ? '（僅限勾選成員可見）' : ''}`
    ];
    if (location) lines.splice(2, 0, `地點：${location}`);
    return buildCuteCard({ title: isPrivate ? 'day by day. | 已新增私密行程' : 'day by day. | 已新增行程', subtitle: '同步寫入家庭月曆', lines, bg: '#F2F6F0' });
  }

  if (withoutTags.startsWith('待辦')) {
    const body = withoutTags.replace(/^待辦\s*/, '');
    const m = body.match(/^(?:(?:(\d{4})[\/\-])?(\d{1,2})[\/\-](\d{1,2})\s+)?(.+)$/);
    if (!m || !m[4]) return buildCuteCard({ title: '格式小提醒', lines: ['待辦 01/25 預約帝苑蝴蝶酥 @安姊', '私密待辦：待辦 05/08 拿生日禮物 @安姊 @弟弟 @私密'], bg: '#FDF4F3' });
    const dueDate = (m[2] && m[3]) ? `${m[1] || todayInfo.year}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}` : null;
    const title = m[4].trim();

    await sbFetch('todos', {
      method: 'POST',
      body: JSON.stringify([{ title, category: '購物採買', is_priority: false, is_private: isPrivate, assignee: members, due_date: dueDate, is_completed: false }])
    });
    const lines = [
      `項目：${isPrivate ? '🔒 ' : ''}${title}`,
      `成員：${members.join('・')}${isPrivate ? '（僅限勾選成員可見）' : ''}`
    ];
    if (dueDate) lines.splice(1, 0, `期限：${dueDate}`);
    return buildCuteCard({ title: isPrivate ? 'day by day. | 已新增私密待辦' : 'day by day. | 已新增待辦', subtitle: '同步寫入家人待辦清單', lines, bg: '#F2F6F0' });
  }

  if (withoutTags.startsWith('記帳')) {
    const body = withoutTags.replace(/^記帳\s*/, '');
    const m = body.match(/^(?:(HKD|TWD|CNY|JPY|USD)\s+)?(\d+(?:\.\d+)?)\s+(.+)$/i);
    if (!m) return buildCuteCard({ title: '格式小提醒', lines: ['記帳 HKD 320 帝苑蝴蝶酥 @安姊', '未寫幣別預設為 TWD'], bg: '#F0F6F8' });
    const currency = (m[1] || 'TWD').toUpperCase();
    const amount = Number(m[2]);
    const item = m[3].trim();
    const payer = members[0] === '全家' ? defaultMember : members[0];

    const trips = await sbFetch('trips?select=*&order=start_date.asc');
    if (!trips || trips.length === 0) return buildCuteCard({ title: '尚未建立旅行', lines: ['請先到網站新增一趟家庭旅行喔。'], bg: '#F0F6F8' });
    const targetTrip = trips.find(t => t.end_date >= todayInfo.dateStr) || trips[trips.length - 1];
    const updatedExpenses = [...(Array.isArray(targetTrip.expenses) ? targetTrip.expenses : []), { date: todayInfo.dateStr, category: '購物伴手禮', item, currency, amount, payer, split_status: 'none', remark: '透過 LINE 快速記帳' }];

    await sbFetch(`trips?id=eq.${targetTrip.id}`, { method: 'PATCH', body: JSON.stringify({ expenses: updatedExpenses }) });
    return buildCuteCard({ title: 'day by day. | 已記錄花費', subtitle: targetTrip.title, lines: [`項目：${item}`, `金額：${currency} ${amount.toLocaleString()}`, `付款人：${payer}（${todayInfo.dateStr}）`], bg: '#F2F6F0' });
  }

  return null;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(200).send('day by day. LINE Bot is running!');
  try {
    const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    if (req.headers['x-line-signature'] && !verifySignature(rawBody, req.headers['x-line-signature'])) return res.status(401).send('Invalid signature');
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;

    const bindings = await sbFetch('line_bindings?select=*') || [];

    for (const ev of (body.events || [])) {
      const source = ev.source || {};
      const targetId = source.groupId || source.roomId || source.userId;
      const isGroup = source.type === 'group' || source.type === 'room';
      const boundRecord = bindings.find(b => b.target_id === targetId);
      const viewerContext = {
        type: isGroup ? 'group' : 'user',
        memberName: (!isGroup && boundRecord) ? boundRecord.member_name : null
      };

      if (ev.type === 'join' && isGroup && targetId) {
        await sbFetch('line_bindings?on_conflict=target_id', {
          method: 'POST', prefer: 'resolution=merge-duplicates',
          body: JSON.stringify([{ target_id: targetId, target_type: 'group', member_name: '全家群組', notify_enabled: true }])
        });
        await replyLine(ev.replyToken, buildCuteCard({ title: 'day by day. | 我們這一家', subtitle: '家庭群組綁定成功', lines: ['每晚 20:00 我會把全家的明日提醒準時送到這裡（私密行程會自動隱藏喔）。'], bg: '#FAF7F0' }));
        continue;
      }

      if (ev.type === 'follow' && source.userId) {
        await replyLine(ev.replyToken, buildCuteCard({
          title: '歡迎來到 day by day.', subtitle: '請點選下方按鈕綁定你的成員身分',
          lines: ['綁定後，每天晚上 20:00 專屬行程提醒才會準時私訊給你喔。'], bg: '#FAF7F0',
          quickReply: { items: ['安姊', '媽媽', '爸爸', '弟弟'].map(n => ({ type: 'action', action: { type: 'message', label: `我是${n}`, text: `綁定 ${n}` } })) }
        }));
        continue;
      }

      if (ev.type !== 'message' || ev.message.type !== 'text') continue;
      const text = ev.message.text.trim();

      const bindMatch = text.match(/^綁定\s*(安姊|媽媽|爸爸|弟弟)$/);
      if (bindMatch && source.userId) {
        const memberName = bindMatch[1];
        await sbFetch('line_bindings?on_conflict=target_id', {
          method: 'POST', prefer: 'resolution=merge-duplicates',
          body: JSON.stringify([{ target_id: source.userId, target_type: 'user', member_name: memberName, notify_enabled: true }])
        });
        await replyLine(ev.replyToken, buildCuteCard({ title: 'day by day. | 身分綁定成功', subtitle: `目前設定：【${memberName}】`, lines: ['每天晚上 20:00，只要明天有你的行程或專屬私密事項，我都會私訊提醒你。'], bg: '#F2F6F0' }));
        continue;
      }

      if (text === '今天行程' || text === '明天行程') {
        const isTmr = text === '明天行程';
        const info = getTaiwanDateInfo(isTmr ? 1 : 0);
        const rawList = await sbFetch(`events?event_date=eq.${info.dateStr}&order=start_time.asc`) || [];
        const rawTodos = await sbFetch(`todos?due_date=eq.${info.dateStr}&is_completed=eq.false`) || [];

        const list = rawList.filter(i => canLineSeeItem(i, i.member, viewerContext));
        const dueTodos = rawTodos.filter(td => canLineSeeItem(td, td.assignee, viewerContext));

        const lines = list.length ? list.map(i => `• ${i.is_private ? '🔒 ' : ''}${i.start_time || '全天'} ${i.title}${list.length > 1 ? `（${formatMembers(i.member)}）` : ''}`) : ['• 目前沒有排定行程'];
        if (dueTodos.length) {
          lines.push('— 當天到期代辦 —');
          dueTodos.forEach(td => lines.push(`• ${td.is_private ? '🔒 ' : ''}${td.title}（${formatMembers(td.assignee)}）`));
        }
        let btn = null;
        if (list.length) {
          const mapTarget = resolveMapTarget(list);
          btn = { label: mapTarget.label, uri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapTarget.query)}` };
        }
        await replyLine(ev.replyToken, buildCuteCard({ title: `day by day. | ${text}`, subtitle: viewerContext.memberName || '全家', mainHeading: info.display, lines, bg: '#FAF7F0', btnBg: '#EFE9DC', button: btn }));
        continue;
      }

      const dateQueryMatch = text.match(/^(?:查詢\s*)?(?:(\d{4})[\/\-])?(\d{1,2})[\/\-](\d{1,2})\s*(?:行程)?$/);
      if (dateQueryMatch) {
        const today = getTaiwanDateInfo(0);
        const year = dateQueryMatch[1] || today.year;
        const mm = String(dateQueryMatch[2]).padStart(2, '0');
        const dd = String(dateQueryMatch[3]).padStart(2, '0');
        const dateStr = `${year}-${mm}-${dd}`;
        const weekdays = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
        const displayDate = `${year}年${Number(mm)}月${Number(dd)}日 ${weekdays[new Date(`${dateStr}T00:00:00Z`).getUTCDay()]}`;

        const rawList = await sbFetch(`events?event_date=eq.${dateStr}&order=start_time.asc`) || [];
        const rawTodos = await sbFetch(`todos?due_date=eq.${dateStr}&is_completed=eq.false`) || [];
        const list = rawList.filter(i => canLineSeeItem(i, i.member, viewerContext));
        const dueTodos = rawTodos.filter(td => canLineSeeItem(td, td.assignee, viewerContext));

        const lines = list.length ? list.map(i => `• ${i.is_private ? '🔒 ' : ''}${i.start_time || '全天'} ${i.title}${list.length > 1 ? `（${formatMembers(i.member)}）` : ''}`) : ['• 這天目前沒有排定行程'];
        if (dueTodos.length) {
          lines.push('— 當天到期代辦 —');
          dueTodos.forEach(td => lines.push(`• ${td.is_private ? '🔒 ' : ''}${td.title}（${formatMembers(td.assignee)}）`));
        }
        let btn = null;
        if (list.length) {
          const mapTarget = resolveMapTarget(list);
          btn = { label: mapTarget.label, uri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapTarget.query)}` };
        }
        await replyLine(ev.replyToken, buildCuteCard({ title: 'day by day. | 指定日期行程', subtitle: viewerContext.memberName || '全家', mainHeading: displayDate, lines, bg: '#FAF7F0', btnBg: '#EFE9DC', button: btn }));
        continue;
      }

      if (text === '近期行程' || text === '全部行程') {
        const today = getTaiwanDateInfo(0);
        const rawList = await sbFetch(`events?event_date=gte.${today.dateStr}&order=event_date.asc,start_time.asc&limit=20`) || [];
        const list = rawList.filter(i => canLineSeeItem(i, i.member, viewerContext)).slice(0, 12);
        const lines = list.length ? list.map(i => `• ${i.is_private ? '🔒 ' : ''}${i.event_date} ${i.start_time || '全天'} ${i.title}（${formatMembers(i.member)}）`) : ['• 接下來暫時還沒有排定未來行程喔'];
        await replyLine(ev.replyToken, buildCuteCard({ title: 'day by day. | 近期行程總覽', subtitle: `共 ${list.length} 筆未來活動`, lines, bg: '#FAF7F0' }));
        continue;
      }

      if (text === '待辦清單') {
        const rawTodos = await sbFetch('todos?is_completed=eq.false&order=is_priority.desc,due_date.asc&limit=20') || [];
        const todos = rawTodos.filter(td => canLineSeeItem(td, td.assignee, viewerContext)).slice(0, 12);
        const lines = todos.length
          ? todos.map(td => `• ${td.is_private ? '🔒 ' : ''}${td.is_priority ? '[優先] ' : ''}${td.title}${td.due_date ? ` (${td.due_date})` : ''} — ${formatMembers(td.assignee)}`)
          : ['• 目前所有家人的待辦事項都清空囉'];
        await replyLine(ev.replyToken, buildCuteCard({ title: 'day by day. | 未完成待辦', subtitle: `共 ${todos.length} 筆待處理`, lines, bg: '#FDF4F3' }));
        continue;
      }

      if (text === '旅行與帳本') {
        const today = getTaiwanDateInfo(0);
        const trips = await sbFetch('trips?select=*&order=start_date.asc');
        const nextTrip = (trips || []).find(t => t.end_date >= today.dateStr) || (trips || [])[0];
        if (!nextTrip) {
          await replyLine(ev.replyToken, buildCuteCard({ title: 'day by day. | 旅行與帳本', lines: ['目前還沒有建立旅行計畫，快到網站新增吧！'], bg: '#F0F6F8' }));
        } else {
          const expenses = Array.isArray(nextTrip.expenses) ? nextTrip.expenses : [];
          const sums = {};
          expenses.forEach(ex => { sums[ex.currency || 'TWD'] = (sums[ex.currency || 'TWD'] || 0) + Number(ex.amount || 0); });
          const sumStr = Object.keys(sums).length ? Object.entries(sums).map(([c, v]) => `${c} ${v.toLocaleString()}`).join(' / ') : '尚未記錄花費';
          const lines = [
            `地點：${nextTrip.destination}`,
            `日期：${nextTrip.start_date} ～ ${nextTrip.end_date}`,
            `交通：${nextTrip.transport_info || '未填寫'}`,
            `住宿：${nextTrip.accommodation_info || '未填寫'}`,
            `目前總花費：${sumStr}`
          ];
          await replyLine(ev.replyToken, buildCuteCard({
            title: 'day by day. | 下一趟旅行', subtitle: '旅行計畫與帳本統計', mainHeading: nextTrip.title, lines, bg: '#F0F6F8', btnBg: '#DCE9EE',
            button: { label: '導航至香港國際機場', uri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('香港國際機場')}` }
          }));
        }
        continue;
      }

      if (text === '快速記一筆') {
        await replyLine(ev.replyToken, buildCuteCard({
          title: 'day by day. | 指令小幫手', subtitle: '直接輸入文字即可同步至網頁',
          lines: [
            '1. 記行程：行程 2027/02/03 葵芳逛街 @全家',
            '2. 私密事：行程 05/10 訂媽媽蛋糕 @安姊 @私密',
            '3. 記待辦：待辦 01/25 預約蝴蝶酥 @安姊',
            '4. 記旅費：記帳 HKD 320 帝苑蝴蝶酥 @安姊',
            '5. 查日期：2027/1/30行程（或打「近期行程」）'
          ],
          bg: '#FAF7F0',
          quickReply: { items: [{ type: 'action', action: { type: 'message', label: '看近期行程', text: '近期行程' } }, { type: 'action', action: { type: 'message', label: '綁定身分設定', text: '綁定身分' } }] }
        }));
        continue;
      }

      if (text === '綁定身分' || text === '我是誰') {
        await replyLine(ev.replyToken, buildCuteCard({
          title: 'day by day. | 成員身分設定', subtitle: '請點擊下方按鈕綁定',
          lines: ['選擇你的名字後，每晚 20:00 就會收到專屬行程提醒。'], bg: '#FAF7F0',
          quickReply: { items: ['安姊', '媽媽', '爸爸', '弟弟'].map(n => ({ type: 'action', action: { type: 'message', label: `我是${n}`, text: `綁定 ${n}` } })) }
        }));
        continue;
      }

      const quickCard = await handleQuickAdd(text, viewerContext);
      if (quickCard) await replyLine(ev.replyToken, quickCard);
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error(err);
    return res.status(200).json({ ok: false, error: err.message });
  }
};
