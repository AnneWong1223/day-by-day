const SUPABASE_URL = 'https://fdyfyzhqswkfuyupygkc.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_HBkTzh6y7WPWfDxIijGA2Q_FITqVknZ';
const CHANNEL_ACCESS_TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN;

function getTaiwanTomorrow() {
  const now = new Date(Date.now() + 8 * 3600 * 1000 + 86400 * 1000);
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const weekdays = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
  return {
    dateStr: `${yyyy}-${mm}-${dd}`,
    display: `${Number(mm)}月${Number(dd)}日 ${weekdays[now.getUTCDay()]}`
  };
}

async function sbGet(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`
    }
  });
  return res.json();
}

async function pushLineMessage(to, messageObj) {
  await fetch('https://api.line.me/v2/bot/message/push', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${CHANNEL_ACCESS_TOKEN}`
    },
    body: JSON.stringify({
      to,
      messages: [messageObj]
    })
  });
}

function normalizeArr(val) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string' && val) return [val];
  return ['全家'];
}

function buildRemindFlexCard(headerTitle, memberSubtitle, dateLabel, eventsList, todosList = []) {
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

  eventsList.forEach(ev => {
    const tag = normalizeArr(ev.member).includes('全家') ? ' [全家]' : '';
    bodyContents.push({
      type: 'text',
      text: `• ${ev.start_time || '全天'} ${ev.title}${tag}`,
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

  if (todosList.length > 0) {
    bodyContents.push({
      type: 'text',
      text: '明天到期代辦',
      weight: 'bold',
      size: 'xs',
      color: '#8C7F70',
      margin: 'md'
    });
    todosList.forEach(td => {
      bodyContents.push({
        type: 'text',
        text: `• ${td.title}`,
        size: 'sm',
        color: '#4A4238',
        margin: 'xs',
        wrap: true
      });
    });
  }

  if (eventsList.length > 0) {
    const targetEv = eventsList.find(ev => ev.location) || eventsList[0];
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

module.exports = async function handler(req, res) {
  try {
    const tmr = getTaiwanTomorrow();
    const events = await sbGet(`events?event_date=eq.${tmr.dateStr}&order=start_time.asc`);
    const todos = await sbGet(`todos?due_date=eq.${tmr.dateStr}&is_completed=eq.false`);
    const bindings = await sbGet('line_bindings?notify_enabled=eq.true');

    if (!Array.isArray(bindings) || bindings.length === 0) {
      return res.status(200).json({ message: 'No bindings yet' });
    }

    const familyMembers = ['安姊', '媽媽', '爸爸', '弟弟'];
    const safeEvents = Array.isArray(events) ? events : [];
    const safeTodos = Array.isArray(todos) ? todos : [];

    for (const member of familyMembers) {
      const userBindings = bindings.filter(b => b.target_type === 'user' && b.member_name === member);
      if (userBindings.length === 0) continue;

      const myEvents = safeEvents.filter(ev => {
        const m = normalizeArr(ev.member);
        return m.includes(member) || m.includes('全家');
      });
      const myTodos = safeTodos.filter(td => {
        const a = normalizeArr(td.assignee);
        return a.includes(member) || a.includes('全家');
      });

      if (myEvents.length === 0 && myTodos.length === 0) continue;

      const card = buildRemindFlexCard('day by day. | 明日提醒', `給 ${member}`, tmr.display, myEvents, myTodos);
      for (const b of userBindings) {
        await pushLineMessage(b.target_id, card);
      }
    }

    const groupBindings = bindings.filter(b => b.target_type === 'group');
    if (groupBindings.length > 0) {
      const familyEvents = safeEvents.filter(ev => {
        const m = normalizeArr(ev.member);
        return m.includes('全家') || m.length > 1;
      });
      const familyTodos = safeTodos.filter(td => {
        const a = normalizeArr(td.assignee);
        return a.includes('全家') || a.length > 1;
      });

      if (familyEvents.length > 0 || familyTodos.length > 0) {
        const gCard = buildRemindFlexCard('day by day. | 家庭明日提醒', '全家', tmr.display, familyEvents, familyTodos);
        for (const gb of groupBindings) {
          await pushLineMessage(gb.target_id, gCard);
        }
      }
    }

    return res.status(200).json({ ok: true, date: tmr.dateStr });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ ok: false, error: err.message });
  }
};
