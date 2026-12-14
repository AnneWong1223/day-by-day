const SUPABASE_URL = 'https://fdyfyzhqswkfuyupygkc.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_HBkTzh6y7WPWfDxIijGA2Q_FITqVknZ';
const ACCESS_TOKEN = process.env.CRON_SECRET || 'TEFA70629804';

function getTaiwanTodayInfo() {
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const weekdays = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
  return {
    dateStr: `${yyyy}-${mm}-${dd}`,
    display: `${Number(mm)}/${Number(dd)} ${weekdays[now.getUTCDay()]}`
  };
}

async function sbFetch(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    cache: 'no-store',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json'
    }
  });
  if (!res.ok) throw new Error(`Supabase error: ${await res.text()}`);
  return await res.json();
}

function canMemberSee(item, targetMembers, memberName) {
  if (!item.is_private) return true;
  if (!targetMembers) return true;
  const list = Array.isArray(targetMembers)
    ? targetMembers
    : String(targetMembers).split(/[,，、\s]+/).map(s => s.trim()).filter(Boolean);
  return list.includes(memberName) || list.includes('全家');
}

module.exports = async function handler(req, res) {
  // 強制禁止 Vercel 與 iOS 捷徑快取舊資料，確保勾選狀態變更或新增行程即時生效
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  try {
    const token = req.query.token || '';
    if (token !== ACCESS_TOKEN) {
      return res.status(401).send('通關密碼錯誤');
    }

    const member = (req.query.member || '安姊').trim();
    const today = getTaiwanTodayInfo();

    const rawEvents = await sbFetch(`events?event_date=eq.${today.dateStr}&order=start_time.asc.nullsfirst`) || [];
    const rawTodos = await sbFetch(`todos?due_date=eq.${today.dateStr}&is_completed=eq.false`) || [];

    const events = rawEvents.filter(ev => canMemberSee(ev, ev.member, member));
    const todos = rawTodos.filter(td => canMemberSee(td, td.assignee, member));

    const lines = [];
    if (events.length > 0) {
      events.forEach(ev => {
        lines.push(`• ${ev.is_private ? '🔒' : ''}${ev.start_time || '全天'} ${ev.title}`);
      });
    } else {
      lines.push('• 今天沒有排定行程');
    }

    if (todos.length > 0) {
      lines.push('📌 今日到期代辦：');
      todos.forEach(td => {
        lines.push(`• ${td.is_private ? '🔒' : ''}${td.title}`);
      });
    }

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.status(200).send(lines.join('\n'));
  } catch (err) {
    return res.status(500).send(`讀取失敗：${err.message}`);
  }
};
