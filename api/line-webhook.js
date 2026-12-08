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
  return {
    dateStr: `${yyyy}-${mm}-${dd}`,
    display: `${Number(mm)}月${Number(dd)}日 ${weekdays[now.getUTCDay()]}`,
    year: yyyy
  };
}

function verifySignature(bodyStr, signature) {
  if (!CHANNEL_SECRET) return true;
  const hash = crypto.createHmac('sha256', CHANNEL_SECRET).update(bodyStr).digest('base64');
  return hash === signature;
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
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Supabase error: ${errText}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function replyLine(replyToken, messages) {
  await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${CHANNEL_ACCESS_TOKEN}`
    },
    body: JSON.stringify({
      replyToken,
      messages: Array.isArray(messages) ? messages : [{ type: 'text', text: messages }]
    })
  });
}

function formatMembers(m) {
  const arr = Array.isArray(m) ? m : (m ? [m] : ['全家']);
  return arr.join('・');
}

// 打造日系奶油風 Flex Message 行程卡片（含 Google Maps 按鈕）
function buildScheduleFlexCard(headerTitle, memberSubtitle, dateLabel, eventsList, todosList = []) {
  const bodyContents = [
    {
      type: 'text',
      text: headerTitle,
      weight: 'bold',
      size: 'md',
      color: '#4A4238'
    },
    {
      type: 'text',
      text: memberSubtitle,
      size: 'sm',
      color: '#8C7F70',
      margin: 'xs'
    },
    {
      type: 'separator',
      margin: 'md',
      color: '#EAE3D5'
    },
    {
      type: 'text',
      text: dateLabel,
      weight: 'bold',
      size: 'md',
      color: '#4A4238',
      margin: 'md'
    }
  ];

  // 加入當日行程項目
  if (!eventsList || eventsList.length === 0) {
    bodyContents.push({
      type: 'text',
      text: '• 目前沒有排定行程',
      size: 'sm',
      color: '#6E655B',
      margin: 'sm',
      wrap: true
    });
  } else {
    eventsList.forEach(ev => {
      const timeStr = ev.start_time || '全天';
      const memTag = eventsList.length > 1 ? `（${formatMembers(ev.member)}）` : '';
      bodyContents.push({
        type: 'text',
        text: `• ${timeStr} ${ev.title}${memTag}`,
        size: 'sm',
        color: '#4A4238',
        margin: 'sm',
        wrap: true
      });
      if (ev.location) {
        bodyContents.push({
          type: 'text',
          text: `   ${ev.location}`,
          size: 'xs',
          color: '#8C7F70',
          margin: 'xs',
          wrap: true
        });
      }
    });
  }

  // 若有當天到期代辦一併顯示
  if (todosList && todosList.length > 0) {
    bodyContents.push({
      type: 'text',
      text: '當天到期提醒',
      weight: 'bold',
      size: 'xs',
      color: '#8C7F70',
      margin: 'md'
    });
    todosList.forEach(td => {
      bodyContents.push({
        type: 'text',
        text: `• ${td.title}（${formatMembers(td.assignee)}）`,
        size: 'sm',
        color: '#4A4238',
        margin: 'xs',
        wrap: true
      });
    });
  }

  // 自動產生 Google Maps 按鈕（有地點優先用地點，否則用第一筆行程標題搜尋）
  if (eventsList && eventsList.length > 0) {
    const mapItems = eventsList.filter(ev => ev.location || ev.title);
    const targetEv = mapItems.find(ev => ev.location) || mapItems[0];
    const queryStr = targetEv.location || targetEv.title;
    const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(queryStr)}`;

    bodyContents.push({
      type: 'button',
      style: 'secondary',
      color: '#EFE9DC',
      height: 'sm',
      margin: 'lg',
      action: {
        type: 'uri',
        label: '開啟地圖',
        uri: mapUrl
      }
    });
  }

  // 底部引導文字
  bodyContents.push({
    type: 'text',
    text: '最新完整內容請至 DAY BY DAY 網站查看。',
    size: 'xs',
    color: '#8C7F70',
    margin: 'lg',
    wrap: true
  });

  return {
    type: 'flex',
    altText: `${headerTitle}｜${dateLabel}`,
    contents: {
      type: 'bubble',
      styles: {
        body: {
          backgroundColor: '#FAF7F0'
        }
      },
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '20px',
        contents: bodyContents
      }
    }
  };
}

// 解析「快速記一筆 / 刪除」輸入（無多餘 Emoji 乾淨版）
async function handleQuickAdd(text) {
  const clean = text.trim();
  const todayInfo = getTaiwanDateInfo(0);

  const memberMatches = clean.match(/@(安姊|媽媽|爸爸|弟弟|全家)/g);
  const members = memberMatches
    ? Array.from(new Set(memberMatches.map(s => s.replace('@', ''))))
    : ['安姊'];
  const withoutMembers = clean.replace(/@(安姊|媽媽|爸爸|弟弟|全家)/g, '').trim();

  // 0-1. 刪除行程
  if (withoutMembers.startsWith('刪除行程')) {
    const body = withoutMembers.replace(/^刪除行程\s*/, '');
    const m = body.match(/^(?:(?:(\d{4})[\/\-])?(\d{1,2})[\/\-](\d{1,2})\s+)?(.+)$/);
    if (!m || !m[4]) {
      return '格式小提醒：\n刪除行程 2026/12/09 測試明日提醒\n（不寫日期也可以：刪除行程 測試明日提醒）';
    }
    const keyword = m[4].trim();
    let query = `events?title=ilike.*${encodeURIComponent(keyword)}*`;
    if (m[2] && m[3]) {
      const year = m[1] || todayInfo.year;
      const dateStr = `${year}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
      query += `&event_date=eq.${dateStr}`;
    }

    const deleted = await sbFetch(query, { method: 'DELETE' });
    if (!deleted || deleted.length === 0) {
      return `找不到符合「${keyword}」的行程喔。`;
    }
    const names = deleted.map(d => `• ${d.event_date} ${d.title}`).join('\n');
    return `已刪除 ${deleted.length} 筆行程：\n${names}`;
  }

  // 0-2. 刪除待辦
  if (withoutMembers.startsWith('刪除待辦')) {
    const keyword = withoutMembers.replace(/^刪除待辦\s*/, '').trim();
    if (!keyword) {
      return '格式小提醒：\n刪除待辦 買蝴蝶酥';
    }
    const deleted = await sbFetch(`todos?title=ilike.*${encodeURIComponent(keyword)}*`, { method: 'DELETE' });
    if (!deleted || deleted.length === 0) {
      return `找不到符合「${keyword}」的待辦事項喔。`;
    }
    const names = deleted.map(d => `• ${d.title}`).join('\n');
    return `已刪除 ${deleted.length} 筆待辦：\n${names}`;
  }

  // 1. 記行程（支援用 | 加上地點，例如：行程 2027/02/03 14:30 下午茶 | 葵芳新都會廣場 @全家）
  if (withoutMembers.startsWith('行程')) {
    const body = withoutMembers.replace(/^行程\s*/, '');
    const m = body.match(/^(?:(\d{4})[\/\-])?(\d{1,2})[\/\-](\d{1,2})(?:\s+(\d{1,2}:\d{2}))?\s+(.+)$/);
    if (!m) {
      return '格式小提醒：\n行程 2027/02/03 葵芳逛街 @全家\n（加上時間與地點：行程 02/03 14:30 下午茶 | 葵芳新都會廣場 @安姊）';
    }
    const year = m[1] || todayInfo.year;
    const dateStr = `${year}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
    const startTime = m[4] || null;
    const parts = m[5].split('|').map(s => s.trim());
    const title = parts[0];
    const location = parts[1] || null;

    await sbFetch('events', {
      method: 'POST',
      body: JSON.stringify([{
        title,
        location,
        event_date: dateStr,
        start_time: startTime,
        is_all_day: !startTime,
        member: members,
        category: '家庭旅行'
      }])
    });

    return `已新增到 DAY BY DAY！可到網站查看及修改這筆行程。\n\n日期：${dateStr}${startTime ? ' ' + startTime : ''}\n項目：${title}${location ? `\n地點：${location}` : ''}\n成員：${members.join('・')}`;
  }

  // 2. 記待辦
  if (withoutMembers.startsWith('待辦')) {
    const body = withoutMembers.replace(/^待辦\s*/, '');
    const m = body.match(/^(?:(?:(\d{4})[\/\-])?(\d{1,2})[\/\-](\d{1,2})\s+)?(.+)$/);
    if (!m || !m[4]) {
      return '格式小提醒：\n待辦 01/25 預約帝苑蝴蝶酥 @安姊\n（沒期限也可以：待辦 買防曬乳 @媽媽）';
    }
    let dueDate = null;
    if (m[2] && m[3]) {
      const year = m[1] || todayInfo.year;
      dueDate = `${year}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
    }
    const title = m[4].trim();

    await sbFetch('todos', {
      method: 'POST',
      body: JSON.stringify([{
        title,
        category: '購物採買',
        is_priority: false,
        assignee: members,
        due_date: dueDate,
        is_completed: false
      }])
    });

    return `已加入家人待辦清單！\n\n項目：${title}${dueDate ? `\n期限：${dueDate}` : ''}\n成員：${members.join('・')}`;
  }

  // 3. 記旅費
  if (withoutMembers.startsWith('記帳')) {
    const body = withoutMembers.replace(/^記帳\s*/, '');
    const m = body.match(/^(?:(HKD|TWD|CNY|JPY|USD)\s+)?(\d+(?:\.\d+)?)\s+(.+)$/i);
    if (!m) {
      return '格式小提醒：\n記帳 HKD 320 帝苑蝴蝶酥 @安姊\n（未寫幣別預設為 TWD）';
    }
    const currency = (m[1] || 'TWD').toUpperCase();
    const amount = Number(m[2]);
    const item = m[3].trim();
    const payer = members[0] === '全家' ? '安姊' : members[0];

    const trips = await sbFetch('trips?select=*&order=start_date.asc');
    if (!trips || trips.length === 0) {
      return '目前網頁上還沒有建立任何旅行喔！先到網站新增一趟旅行吧。';
    }
    const targetTrip = trips.find(t => t.end_date >= todayInfo.dateStr) || trips[trips.length - 1];
    const updatedExpenses = [
      ...(Array.isArray(targetTrip.expenses) ? targetTrip.expenses : []),
      {
        date: todayInfo.dateStr,
        category: '購物伴手禮',
        item,
        currency,
        amount,
        payer,
        split_status: 'none',
        remark: '透過 LINE 快速記帳'
      }
    ];

    await sbFetch(`trips?id=eq.${targetTrip.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ expenses: updatedExpenses })
    });

    return `已記進「${targetTrip.title}」帳本！\n\n項目：${item}\n金額：${currency} ${amount.toLocaleString()}\n付款人：${payer}（${todayInfo.dateStr}）`;
  }

  return null;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).send('day by day. LINE Bot is running!');
  }

  try {
    const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    const signature = req.headers['x-line-signature'];

    if (signature && !verifySignature(rawBody, signature)) {
      return res.status(401).send('Invalid signature');
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const events = body.events || [];

    for (const ev of events) {
      const source = ev.source || {};
      const isGroup = source.type === 'group' || source.type === 'room';
      const targetId = source.groupId || source.roomId || source.userId;

      if (ev.type === 'join' && isGroup && targetId) {
        await sbFetch('line_bindings?on_conflict=target_id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates',
          body: JSON.stringify([{
            target_id: targetId,
            target_type: 'group',
            member_name: '全家群組',
            notify_enabled: true
          }])
        });
        await replyLine(ev.replyToken, '哈囉大家！我是「day by day. | 我們這一家」小管家，已自動綁定本群組，每晚 20:00 會把全家的明日提醒準時送到這裡。');
        continue;
      }

      if (ev.type === 'follow' && source.userId) {
        await replyLine(ev.replyToken, [{
          type: 'text',
          text: '歡迎來到 day by day. 請點選下方按鈕綁定你的身分，每晚 20:00 專屬行程提醒才會準時私訊給你：',
          quickReply: {
            items: [
              { type: 'action', action: { type: 'message', label: '我是安姊', text: '綁定 安姊' } },
              { type: 'action', action: { type: 'message', label: '我是媽媽', text: '綁定 媽媽' } },
              { type: 'action', action: { type: 'message', label: '我是爸爸', text: '綁定 爸爸' } },
              { type: 'action', action: { type: 'message', label: '我是弟弟', text: '綁定 弟弟' } }
            ]
          }
        }]);
        continue;
      }

      if (ev.type !== 'message' || ev.message.type !== 'text') continue;
      const text = ev.message.text.trim();

      // 身分綁定
      const bindMatch = text.match(/^綁定\s*(安姊|媽媽|爸爸|弟弟)$/);
      if (bindMatch && source.userId) {
        const memberName = bindMatch[1];
        await sbFetch('line_bindings?on_conflict=target_id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates',
          body: JSON.stringify([{
            target_id: source.userId,
            target_type: 'user',
            member_name: memberName,
            notify_enabled: true
          }])
        });
        await replyLine(ev.replyToken, `綁定成功！已將此帳號設為【${memberName}】。\n每天晚上 20:00，只要明天有你的行程或全家活動，我都會私訊提醒你。`);
        continue;
      }

      // A：今天行程（回傳奶油風 Flex 卡片 + 開啟地圖按鈕）
      if (text === '今天行程') {
        const today = getTaiwanDateInfo(0);
        const list = await sbFetch(`events?event_date=eq.${today.dateStr}&order=start_time.asc`);
        const dueTodos = await sbFetch(`todos?due_date=eq.${today.dateStr}&is_completed=eq.false`);
        const card = buildScheduleFlexCard('day by day. | 今天行程', '全家', today.display, list, dueTodos);
        await replyLine(ev.replyToken, [card]);
        continue;
      }

      // B：明天行程（回傳奶油風 Flex 卡片 + 開啟地圖按鈕）
      if (text === '明天行程') {
        const tmr = getTaiwanDateInfo(1);
        const list = await sbFetch(`events?event_date=eq.${tmr.dateStr}&order=start_time.asc`);
        const dueTodos = await sbFetch(`todos?due_date=eq.${tmr.dateStr}&is_completed=eq.false`);
        const card = buildScheduleFlexCard('day by day. | 明天行程', '全家', tmr.display, list, dueTodos);
        await replyLine(ev.replyToken, [card]);
        continue;
      }

      // C：任意指定日期查詢（例如：2027/1/30行程、01/30行程、2027/1/30）
      const dateQueryMatch = text.match(/^(?:查詢\s*)?(?:(\d{4})[\/\-])?(\d{1,2})[\/\-](\d{1,2})\s*(?:行程)?$/);
      if (dateQueryMatch) {
        const today = getTaiwanDateInfo(0);
        const year = dateQueryMatch[1] || today.year;
        const mm = String(dateQueryMatch[2]).padStart(2, '0');
        const dd = String(dateQueryMatch[3]).padStart(2, '0');
        const dateStr = `${year}-${mm}-${dd}`;
        const weekdays = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
        const dObj = new Date(`${dateStr}T00:00:00Z`);
        const displayDate = `${year}年${Number(mm)}月${Number(dd)}日 ${weekdays[dObj.getUTCDay()]}`;

        const list = await sbFetch(`events?event_date=eq.${dateStr}&order=start_time.asc`);
        const dueTodos = await sbFetch(`todos?due_date=eq.${dateStr}&is_completed=eq.false`);
        const card = buildScheduleFlexCard('day by day. | 指定日期行程', '全家', displayDate, list, dueTodos);
        await replyLine(ev.replyToken, [card]);
        continue;
      }

      // D：近期所有行程
      if (text === '近期行程' || text === '全部行程') {
        const today = getTaiwanDateInfo(0);
        const list = await sbFetch(`events?event_date=gte.${today.dateStr}&order=event_date.asc,start_time.asc&limit=15`);
        if (!list || list.length === 0) {
          await replyLine(ev.replyToken, '接下來暫時還沒有排定未來行程喔！');
        } else {
          const lines = list.map(item => `• ${item.event_date} ${item.start_time || '全天'} ${item.title}（${formatMembers(item.member)}）`).join('\n');
          await replyLine(ev.replyToken, `day by day. | 近期行程（共 ${list.length} 筆）\n\n${lines}`);
        }
        continue;
      }

      // E：待辦清單
      if (text === '待辦清單') {
        const todos = await sbFetch('todos?is_completed=eq.false&order=is_priority.desc,due_date.asc&limit=12');
        if (!todos || todos.length === 0) {
          await replyLine(ev.replyToken, '目前所有家人的待辦事項都清空囉！');
        } else {
          const lines = todos.map(td => {
            const star = td.is_priority ? '[重要] ' : '';
            const due = td.due_date ? ` [${td.due_date}]` : '';
            return `• ${star}${td.title}${due}（${formatMembers(td.assignee)}）`;
          }).join('\n');
          await replyLine(ev.replyToken, `day by day. | 未完成待辦（共 ${todos.length} 筆）\n\n${lines}`);
        }
        continue;
      }

      // F：旅行與帳本
      if (text === '旅行與帳本') {
        const today = getTaiwanDateInfo(0);
        const trips = await sbFetch('trips?select=*&order=start_date.asc');
        const nextTrip = (trips || []).find(t => t.end_date >= today.dateStr) || (trips || [])[0];
        if (!nextTrip) {
          await replyLine(ev.replyToken, '目前還沒有建立旅行計畫，快到網站新增下一趟家庭旅行吧！');
        } else {
          const expenses = Array.isArray(nextTrip.expenses) ? nextTrip.expenses : [];
          const sums = {};
          expenses.forEach(ex => {
            const c = ex.currency || 'TWD';
            sums[c] = (sums[c] || 0) + Number(ex.amount || 0);
          });
          const sumStr = Object.keys(sums).length > 0
            ? Object.entries(sums).map(([c, v]) => `${c} ${v.toLocaleString()}`).join(' / ')
            : '尚未記錄花費';

          const msg = `day by day. | 下一趟旅行\n\n名稱：${nextTrip.title}\n地點：${nextTrip.destination}\n日期：${nextTrip.start_date} ～ ${nextTrip.end_date}\n交通：${nextTrip.transport_info || '未填寫'}\n住宿：${nextTrip.accommodation_info || '未填寫'}\n目前總花費：${sumStr}`;
          await replyLine(ev.replyToken, msg);
        }
        continue;
      }

      // G：快速記一筆
      if (text === '快速記一筆') {
        await replyLine(ev.replyToken, [{
          type: 'text',
          text: '直接照格式打字傳給我就能秒存進網頁：\n\n1. 記行程（可加 | 地點）：\n行程 2027/02/03 14:30 下午茶 | 葵芳新都會廣場 @全家\n\n2. 記待辦：\n待辦 01/25 預約蝴蝶酥 @安姊\n\n3. 記旅費：\n記帳 HKD 320 帝苑蝴蝶酥 @安姊\n\n4. 查未來日期：\n2027/1/30行程（或打「近期行程」）\n\n5. 刪除指令：\n刪除行程 測試明日提醒',
          quickReply: {
            items: [
              { type: 'action', action: { type: 'message', label: '看近期行程', text: '近期行程' } },
              { type: 'action', action: { type: 'message', label: '綁定身分設定', text: '綁定身分' } }
            ]
          }
        }]);
        continue;
      }

      // H：重新呼出身份綁定選單
      if (text === '綁定身分' || text === '我是誰') {
        await replyLine(ev.replyToken, [{
          type: 'text',
          text: '請選擇你要綁定的成員身分：',
          quickReply: {
            items: [
              { type: 'action', action: { type: 'message', label: '我是安姊', text: '綁定 安姊' } },
              { type: 'action', action: { type: 'message', label: '我是媽媽', text: '綁定 媽媽' } },
              { type: 'action', action: { type: 'message', label: '我是爸爸', text: '綁定 爸爸' } },
              { type: 'action', action: { type: 'message', label: '我是弟弟', text: '綁定 弟弟' } }
            ]
          }
        }]);
        continue;
      }

      const quickReplyText = await handleQuickAdd(text);
      if (quickReplyText) {
        await replyLine(ev.replyToken, quickReplyText);
      }
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error(err);
    return res.status(200).json({ ok: false, error: err.message });
  }
};
