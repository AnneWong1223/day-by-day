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

async function pushLine(to, text) {
  await fetch('https://api.line.me/v2/bot/message/push', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${CHANNEL_ACCESS_TOKEN}`
    },
    body: JSON.stringify({
      to,
      messages: [{ type: 'text', text }]
    })
  });
}

function normalizeArr(val) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string' && val) return [val];
  return ['全家'];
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

    // 1. 派發給每位已綁定的個人（包含該成員專屬行程 + 全家行程）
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

      let msg = `day by day. | 明日提醒 🌙\n📅 ${tmr.display}（給 ${member}）\n`;
      if (myEvents.length > 0) {
        msg += '\n📌 明日行程：\n' + myEvents.map(ev => {
          const tag = normalizeArr(ev.member).includes('全家') ? ' [全家]' : '';
          return `• ${ev.start_time || '全天'} ${ev.title}${tag}`;
        }).join('\n');
      }
      if (myTodos.length > 0) {
        msg += '\n\n⏰ 明天到期代辦：\n' + myTodos.map(td => `• ${td.title}`).join('\n');
      }

      for (const b of userBindings) {
        await pushLine(b.target_id, msg.trim());
      }
    }

    // 2. 派發給家庭群組（僅發送標記「全家」或多位成員共同的行程與待辦）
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
        let gMsg = `day by day. | 家庭明日提醒 🏡\n📅 ${tmr.display}\n`;
        if (familyEvents.length > 0) {
          gMsg += '\n📌 全家行程：\n' + familyEvents.map(ev => `• ${ev.start_time || '全天'} ${ev.title}（${normalizeArr(ev.member).join('・')}）`).join('\n');
        }
        if (familyTodos.length > 0) {
          gMsg += '\n\n⏰ 明天到期事項：\n' + familyTodos.map(td => `• ${td.title}（${normalizeArr(td.assignee).join('・')}）`).join('\n');
        }

        for (const gb of groupBindings) {
          await pushLine(gb.target_id, gMsg.trim());
        }
      }
    }

    return res.status(200).json({ ok: true, date: tmr.dateStr });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ ok: false, error: err.message });
  }
};
