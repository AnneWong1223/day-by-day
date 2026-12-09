const SUPABASE_URL = 'https://fdyfyzhqswkfuyupygkc.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_HBkTzh6y7WPWfDxIijGA2Q_FITqVknZ';
const CHANNEL_ACCESS_TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN;

function getTomorrowTaiwanInfo() {
  const now = new Date(Date.now() + 8 * 3600 * 1000 + 24 * 3600 * 1000);
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const weekdays = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
  return {
    dateStr: `${yyyy}-${mm}-${dd}`,
    display: `${Number(mm)}月${Number(dd)}日 ${weekdays[now.getUTCDay()]}`
  };
}

async function sbFetch(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` }
  });
  return res.ok ? await res.json() : [];
}

function normalizeMembers(m) {
  if (Array.isArray(m)) return m;
  if (typeof m === 'string' && m.length > 0) return [m];
  return ['全家'];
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

function buildRemindCard(recipientLabel, displayDate, myEvents, myTodos) {
  const contents = [
    { type: 'text', text: 'day by day. | 明日提醒', weight: 'bold', size: 'md', color: '#3D3127' },
    { type: 'text', text: recipientLabel, size: 'xs', color: '#7A6B5D', margin: 'xs' },
    { type: 'separator', margin: 'md', color: '#E6DDD0' },
    { type: 'text', text: displayDate, weight: 'bold', size: 'md', color: '#3D3127', margin: 'md' }
  ];

  myEvents.forEach(ev => {
    const members = normalizeMembers(ev.member);
    const showMemberTag = myEvents.length > 1 || members.length > 1;
    const memberSuffix = showMemberTag ? `（${members.join('・')}）` : '';
    const lockPrefix = ev.is_private ? '🔒 ' : '';
    contents.push({
      type: 'text',
      text: `• ${lockPrefix}${ev.start_time || '全天'} ${ev.title}${memberSuffix}`,
      size: 'sm',
      color: '#4A4238',
      margin: 'sm',
      wrap: true
    });
  });

  if (myTodos.length > 0) {
    contents.push({ type: 'text', text: '— 明天到期代辦 —', size: 'xs', color: '#7A6B5D', margin: 'md' });
    myTodos.forEach(td => {
      const lockPrefix = td.is_private ? '🔒 ' : '';
      contents.push({
        type: 'text',
        text: `• ${lockPrefix}${td.title}（${normalizeMembers(td.assignee).join('・')}）`,
        size: 'sm',
        color: '#4A4238',
        margin: 'xs',
        wrap: true
      });
    });
  }

  if (myEvents.length > 0) {
    const mapTarget = resolveMapTarget(myEvents);
    contents.push({
      type: 'button',
      style: 'secondary',
      color: '#EFE9DC',
      height: 'sm',
      margin: 'lg',
      action: {
        type: 'uri',
        label: mapTarget.label,
        uri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapTarget.query)}`
      }
    });
  }

  contents.push({
    type: 'text',
    text: '最新完整內容請至 DAY BY DAY 網站查看。',
    size: 'xs',
    color: '#8C7F70',
    margin: 'lg',
    wrap: true
  });

  return {
    type: 'flex',
    altText: `day by day.｜${displayDate} 明日行程提醒`,
    contents: {
      type: 'bubble',
      body: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#FAF7F0',
        paddingAll: '20px',
        contents
      }
    }
  };
}

async function pushLineFlex(to, flexMessage) {
  await fetch('https://api.line.me/v2/bot/message/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${CHANNEL_ACCESS_TOKEN}` },
    body: JSON.stringify({ to, messages: [flexMessage] })
  });
}

module.exports = async function handler(req, res) {
  try {
    const tmr = getTomorrowTaiwanInfo();
    const events = await sbFetch(`events?event_date=eq.${tmr.dateStr}&order=start_time.asc`);
    const todos = await sbFetch(`todos?due_date=eq.${tmr.dateStr}&is_completed=eq.false`);
    const bindings = await sbFetch('line_bindings?notify_enabled=eq.true');

    if ((!events.length && !todos.length) || !bindings.length) {
      return res.status(200).json({ ok: true, message: 'Tomorrow has no events or no bindings', date: tmr.dateStr });
    }

    let sentCount = 0;
    for (const b of bindings) {
      const isGroup = b.target_type === 'group';
      // 家庭群組推播：嚴格排除所有 is_private = true 的秘密事項
      // 個人私訊推播：包含公開事項 + 只有包含該成員的私密事項
      const myEvents = isGroup
        ? events.filter(ev => !ev.is_private)
        : events.filter(ev => {
            const members = normalizeMembers(ev.member);
            const isTarget = members.includes(b.member_name) || members.includes('全家');
            if (!isTarget) return false;
            return true;
          });

      const myTodos = isGroup
        ? todos.filter(td => !td.is_private)
        : todos.filter(td => {
            const assignees = normalizeMembers(td.assignee);
            return assignees.includes(b.member_name) || assignees.includes('全家');
          });

      if (!myEvents.length && !myTodos.length) continue;

      const label = isGroup ? '全家' : b.member_name;
      const card = buildRemindCard(label, tmr.display, myEvents, myTodos);
      await pushLineFlex(b.target_id, card);
      sentCount++;
    }

    return res.status(200).json({ ok: true, date: tmr.dateStr, sentCount });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ ok: false, error: err.message });
  }
};
