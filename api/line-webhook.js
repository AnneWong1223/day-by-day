const crypto = require('crypto');

const SUPABASE_URL = 'https://fdyfyzhqswkfuyupygkc.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_HBkTzh6y7WPWfDxIijGA2Q_FITqVknZ';
const CHANNEL_SECRET = process.env.LINE_CHANNEL_SECRET;
const CHANNEL_ACCESS_TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

// 暫存每位成員最近一筆透過圖片建立的紀錄（方便傳圖後補傳 @私密 或 @成員）
const recentImageCreated = new Map();

function getTaiwanDateInfo(offsetDays = 0) {
  const now = new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * 86400 * 1000);
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const weekdays = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
  return { dateStr: `${yyyy}-${mm}-${dd}`, display: `${Number(mm)}月${Number(dd)}日 ${weekdays[now.getUTCDay()]}`, year: yyyy };
}

// 智慧跨年年份判斷：沒寫年份時，若該月日今年已過（早於今天），自動推算為明年
function resolveSmartYear(explicitYear, monthStr, dayStr, todayInfo) {
  if (explicitYear) return Number(explicitYear);
  const mm = String(monthStr).padStart(2, '0');
  const dd = String(dayStr).padStart(2, '0');
  const candidateThisYear = `${todayInfo.year}-${mm}-${dd}`;
  return candidateThisYear < todayInfo.dateStr ? todayInfo.year + 1 : todayInfo.year;
}

// 展開連續日期陣列（例如 2027-01-30 到 2027-02-04）
function expandDateRange(startStr, endStr) {
  const dates = [];
  let curr = new Date(`${startStr}T00:00:00Z`);
  const end = new Date(`${endStr}T00:00:00Z`);
  if (isNaN(curr.getTime()) || isNaN(end.getTime()) || curr > end) return [startStr];
  // 最多限制 31 天避免誤輸入超長區間
  let guard = 0;
  while (curr <= end && guard < 31) {
    dates.push(curr.toISOString().split('T')[0]);
    curr.setUTCDate(curr.getUTCDate() + 1);
    guard++;
  }
  return dates;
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

// ==================== 智慧文字解析小幫手（英文 am/pm、中文時間、區間、地點與分類） ====================
function chineseNumToInt(str) {
  const map = { '零': 0, '一': 1, '二': 2, '兩': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10, '十一': 11, '十二': 12 };
  if (map[str] !== undefined) return map[str];
  const n = parseInt(str, 10);
  return isNaN(n) ? null : n;
}

function parseSingleEnglishTime(raw) {
  const m = raw.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i);
  if (!m) return null;
  let hour = parseInt(m[1], 10);
  const minute = m[2] ? m[2].padStart(2, '0') : '00';
  const meridiem = m[3].toLowerCase();
  if (hour < 1 || hour > 12) return null;
  if (meridiem === 'pm' && hour < 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  return `${String(hour).padStart(2, '0')}:${minute}`;
}

function extractTimeAndCleanTitle(rawTitle) {
  let text = rawTitle.trim();
  let extractedTime = null;

  // 1. 抓英文 am/pm 區間或單一時間：例如 9am~10am、7pm-9:30pm、7pm、8:30 AM
  const enMatch = text.match(/(?:^|\s)(\d{1,2}(?::\d{2})?\s*(?:am|pm)(?:\s*[-~～至]\s*\d{1,2}(?::\d{2})?\s*(?:am|pm))?)(?=\s|$|[\u4e00-\u9fa5])/i);
  if (enMatch) {
    const rawEn = enMatch[1];
    const parts = rawEn.split(/\s*[-~～至]\s*/);
    if (parts.length === 2) {
      const start24 = parseSingleEnglishTime(parts[0]);
      const end24 = parseSingleEnglishTime(parts[1]);
      if (start24 && end24) extractedTime = `${start24}-${end24}`;
    } else {
      extractedTime = parseSingleEnglishTime(parts[0]);
    }
    if (extractedTime) {
      text = text.replace(enMatch[0], ' ').replace(/\s+/g, ' ').trim();
      return { title: text, startTime: extractedTime };
    }
  }

  // 2. 抓 24 小時制數字時間區間或單一時間：例如 19:00-21:00、19:00~21:00、19:00
  const rangeMatch = text.match(/(?:^|\s)(\d{1,2}:\d{2}(?:\s*[-~～至]\s*\d{1,2}:\d{2})?)(?:\s|$)/);
  if (rangeMatch) {
    extractedTime = rangeMatch[1].replace(/\s+/g, '');
    text = text.replace(rangeMatch[0], ' ').replace(/\s+/g, ' ').trim();
    return { title: text, startTime: extractedTime };
  }

  // 3. 抓中文口語時間：例如 晚上七點、下午3點半、早上9點30分
  const zhTimeMatch = text.match(/(凌晨|早上|上午|中午|下午|傍晚|晚上)\s*([一二兩三四五六七八九十\d]{1,2})\s*[點時](?:\s*(半|[一二三四五\d]{1,2}分?))?/);
  if (zhTimeMatch) {
    const period = zhTimeMatch[1];
    let hour = chineseNumToInt(zhTimeMatch[2]);
    const minPart = zhTimeMatch[3];
    let minute = '00';
    if (minPart === '半') minute = '30';
    else if (minPart) {
      const mVal = chineseNumToInt(minPart.replace('分', ''));
      if (mVal !== null) minute = String(mVal).padStart(2, '0');
    }

    if (hour !== null) {
      if ((period === '下午' || period === '傍晚' || period === '晚上') && hour < 12) hour += 12;
      if (period === '中午' && hour < 11) hour += 12;
      if (period === '凌晨' && hour === 12) hour = 0;
      extractedTime = `${String(hour).padStart(2, '0')}:${minute}`;
      text = text.replace(zhTimeMatch[0], ' ').replace(/\s+/g, ' ').trim();
    }
  }

  return { title: text, startTime: extractedTime };
}

function inferEventCategory(title, location = '') {
  const s = `${title} ${location || ''}`;
  if (/重訓|教練|健身|皮克球|慢跑|跑步|瑜伽|瑜珈|皮拉提斯|運動|減脂|游泳|爬山|登山/.test(s)) return '運動減脂';
  if (/醫生|看診|牙醫|中醫|醫院|診所|健檢|體檢|疫苗|復健|掛號|領藥/.test(s)) return '醫療';
  if (/旅行|旅遊|出國|航班|機票|機場|飯店|民宿|迪士尼|環球影城|回港|回台|去珠海|在港|去香港|自由行/.test(s)) return '家庭旅行';
  if (/餐廳|吃飯|聚餐|晚餐|午餐|早午餐|下午茶|咖啡|火鍋|燒肉|居酒屋|喝酒|聚會|約會|同學會|尾牙/.test(s)) return '聚會';
  if (/開會|會議|客戶|盤點|出差|加班|面試|報告|世平|大聯大|廠商/.test(s)) return '工作';
  if (/多益|TOEIC|英文|單字|上課|課程|講座|讀書|考試/.test(s)) return '學習';
  if (/生日|週年|紀念日|畢業|婚禮|母親節|父親節|過年|除夕/.test(s)) return '紀念日';
  return '其他';
}

function inferTodoCategory(title) {
  if (/買|採買|蝴蝶酥|曲奇|伴手禮|網購|補貨|Costco|好市多|無印|藥妝/.test(title)) return '購物採買';
  if (/訂位|預約|搶票|機票|車票|高鐵|門票|住宿|飯店/.test(title)) return '票券訂位';
  if (/護照|簽證|台胞證|網卡|保險|行李|換匯|港幣|日幣/.test(title)) return '證件行李';
  if (/掛號|看診|體檢|領藥|保健/.test(title)) return '醫療健康';
  if (/多益|英文|單字|報告|客戶/.test(title)) return '工作學習';
  return '生活瑣事';
}

function extractLocationFromTitle(title) {
  const placeMatch = title.match(/([\u4e00-\u9fa5A-Za-z0-9]+(?:餐廳|咖啡|咖啡廳|火鍋|燒肉|居酒屋|餐酒館|飯店|酒店|醫院|診所|機場|車站|廣場|百貨|公園|樂園|健身房|運動中心))/);
  return placeMatch ? placeMatch[1] : null;
}

// ==================== 圖片 AI 辨識核心（含白名單驗證） ====================
async function downloadLineImageAsBase64(messageId) {
  const res = await fetch(`https://api-data.line.me/v2/bot/message/${messageId}/content`, {
    headers: { Authorization: `Bearer ${CHANNEL_ACCESS_TOKEN}` }
  });
  if (!res.ok) throw new Error('無法下載 LINE 圖片');
  const mimeType = res.headers.get('content-type') || 'image/jpeg';
  const arrayBuf = await res.arrayBuffer();
  const base64Data = Buffer.from(arrayBuf).toString('base64');
  return { mimeType, base64Data };
}

async function analyzeImageWithGemini(base64Data, mimeType, todayStr) {
  const apiKey = (GEMINI_API_KEY || '').trim();
  if (!apiKey) throw new Error('尚未設定 GEMINI_API_KEY');

  const prompt = `你是台灣家庭生活助手「day by day.」的智慧解析小幫手。今天日期是 ${todayStr}。
請閱讀這張截圖內容，判斷最適合建立「行程 (event)」或「待辦 (todo)」：
- 如果是促銷開賣提醒、搶票時間、訂位期限、報名截止、繳費單、待辦清單，請設為 "todo"（日期抓開賣日或截止日）。
- 如果是具體的聚餐約會、看診時間、航班車票、演唱會/展覽/活動日，請設為 "event"。
- 若圖片中沒有明確年份，請依據今天日期 (${todayStr}) 合理推斷年份（若該月日已過則推為明年）。
- category 若為 event 只能選：家庭旅行、運動減脂、工作、學習、醫療、聚會、紀念日、其他。
- category 若為 todo 只能選：購物採買、票券訂位、證件行李、醫療健康、生活瑣事、工作學習、其他。

請只回傳純 JSON 格式（不要加 markdown 標記或任何多餘文字）：
{
  "type": "event 或 todo",
  "title": "精簡好懂的台灣繁體中文標題（20字內）",
  "date": "YYYY-MM-DD（若完全無日期則填 null）",
  "time": "HH:MM（24小時制，若無具體時間則填 null）",
  "location": "地點名稱（若無則填 null）",
  "category": "上述允許的分類之一",
  "notes": "補充重點摘要，例如活動期間、適用日期、優惠內容或注意事項（40字內，若無則填 null）"
}`;

  const models = ['gemini-3.5-flash-lite', 'gemini-3-flash-preview', 'gemini-2.5-flash-lite'];
  let lastMsg = '未知錯誤';

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          parts: [
            { text: prompt },
            { inline_data: { mime_type: mimeType, data: base64Data } }
          ]
        }],
        generationConfig: {
          temperature: 0.1,
          response_mime_type: 'application/json'
        }
      })
    });

    if (res.ok) {
      const data = await res.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
      const cleaned = rawText.replace(/```json|```/g, '').trim();
      return JSON.parse(cleaned);
    }

    try {
      const errJson = await res.json();
      lastMsg = errJson?.error?.message || JSON.stringify(errJson);
    } catch (_) {
      lastMsg = await res.text();
    }
  }

  throw new Error(lastMsg);
}

async function handleImageMessage(messageId, viewerContext, sourceId) {
  const allowedMembers = ['安姊', '媽媽', '爸爸', '弟弟'];
  if (!viewerContext || !viewerContext.memberName || !allowedMembers.includes(viewerContext.memberName)) {
    return null;
  }

  if (!GEMINI_API_KEY) {
    return buildCuteCard({
      title: 'day by day. | 尚未啟用讀圖功能',
      lines: ['請先在 Vercel 環境變數填入 GEMINI_API_KEY 即可開啟傳圖自動登記喔！'],
      bg: '#FAF7F0'
    });
  }

  const todayInfo = getTaiwanDateInfo(0);
  const { mimeType, base64Data } = await downloadLineImageAsBase64(messageId);
  const parsed = await analyzeImageWithGemini(base64Data, mimeType, todayInfo.dateStr);

  if (!parsed || !parsed.title) {
    return buildCuteCard({
      title: 'day by day. | 圖片看不太清楚',
      lines: ['這張圖片裡沒有辨識到明確的活動或日期資訊，你可以直接用文字輸入喔！'],
      bg: '#FAF7F0'
    });
  }

  const owner = viewerContext.memberName;
  const isEvent = parsed.type === 'event' && parsed.date;

  if (isEvent) {
    const inserted = await sbFetch('events', {
      method: 'POST',
      body: JSON.stringify([{
        title: parsed.title,
        location: parsed.location || null,
        event_date: parsed.date,
        start_time: parsed.time || null,
        is_all_day: !parsed.time,
        is_private: false,
        member: [owner],
        category: parsed.category || '其他',
        notes: parsed.notes || null
      }])
    });

    if (inserted && inserted[0]) {
      recentImageCreated.set(sourceId, { table: 'events', id: inserted[0].id, owner, timestamp: Date.now() });
    }

    const lines = [
      `日期：${parsed.date}${parsed.time ? ' ' + parsed.time : ''}`,
      `項目：${parsed.title}`,
      `分類：${parsed.category || '其他'}（歸屬：${owner}）`
    ];
    if (parsed.location) lines.push(`地點：${parsed.location}`);
    if (parsed.notes) lines.push(`備註：${parsed.notes}`);
    lines.push('▸ 若要轉私密或改成員，請在 1 分鐘內補傳：@私密 或 @全家');

    return buildCuteCard({
      title: 'day by day. | 圖片辨識新增行程',
      subtitle: '已自動同步至家庭月曆',
      lines,
      bg: '#F2F6F0'
    });
  } else {
    const inserted = await sbFetch('todos', {
      method: 'POST',
      body: JSON.stringify([{
        title: parsed.title,
        category: parsed.category || '生活瑣事',
        is_priority: false,
        is_private: false,
        assignee: [owner],
        due_date: parsed.date || null,
        notes: parsed.notes || null,
        is_completed: false
      }])
    });

    if (inserted && inserted[0]) {
      recentImageCreated.set(sourceId, { table: 'todos', id: inserted[0].id, owner, timestamp: Date.now() });
    }

    const lines = [
      `項目：${parsed.title}`,
      `分類：${parsed.category || '生活瑣事'}（負責：${owner}）`
    ];
    if (parsed.date) lines.splice(1, 0, `期限：${parsed.date}`);
    if (parsed.notes) lines.push(`備註：${parsed.notes}`);
    lines.push('▸ 若要轉私密或改成員，請在 1 分鐘內補傳：@私密 或 @全家');

    return buildCuteCard({
      title: 'day by day. | 圖片辨識新增待辦',
      subtitle: '已自動同步至家人待辦清單',
      lines,
      bg: '#FDF4F3'
    });
  }
}

async function handleQuickAdd(text, viewerContext, sourceId) {
  const clean = text.trim();
  const todayInfo = getTaiwanDateInfo(0);
  const isPrivate = /@私密/.test(clean);

  // 1. 解析成員標籤
  const memberMatches = clean.match(/@(安姊|媽媽|爸爸|弟弟|全家)/g);
  const defaultMember = (viewerContext && viewerContext.memberName) ? viewerContext.memberName : '安姊';
  const rawMembers = memberMatches ? memberMatches.map(s => s.replace('@', '')) : [defaultMember];
  if (isPrivate && viewerContext && viewerContext.memberName) {
    rawMembers.push(viewerContext.memberName);
  }
  const members = Array.from(new Set(rawMembers));

  // 2. 解析手動指定分類標籤（支援 @聚會 或 #聚會 等寫法）
  const catTagMatch = clean.match(/[@#](家庭旅行|運動減脂|工作|學習|醫療|聚會|紀念日|其他|購物採買|票券訂位|證件行李|醫療健康|生活瑣事|工作學習)/);
  const explicitCategory = catTagMatch ? catTagMatch[1] : null;

  // 3. 移除所有 @ / # 標籤
  const withoutTags = clean
    .replace(/[@#](安姊|媽媽|爸爸|弟弟|全家|私密|家庭旅行|運動減脂|工作|學習|醫療|聚會|紀念日|其他|購物採買|票券訂位|證件行李|醫療健康|生活瑣事|工作學習)/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // 若使用者在傳完圖片後 60 秒內只傳了 @私密 或 @成員 標籤，自動更新剛才圖片建出的項目
  if (withoutTags === '' && (isPrivate || memberMatches) && recentImageCreated.has(sourceId)) {
    const lastItem = recentImageCreated.get(sourceId);
    if (Date.now() - lastItem.timestamp < 60 * 1000) {
      const patchPayload = lastItem.table === 'events'
        ? { is_private: isPrivate, member: members }
        : { is_private: isPrivate, assignee: members };
      await sbFetch(`${lastItem.table}?id=eq.${lastItem.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patchPayload)
      });
      recentImageCreated.delete(sourceId);
      return buildCuteCard({
        title: 'day by day. | 已更新圖片項目權限',
        lines: [
          `可見成員：${members.join('・')}`,
          `隱私狀態：${isPrivate ? '[私密] 已設為隱藏' : '公開可見'}`
        ],
        bg: '#F2F6F0'
      });
    }
  }

  // ==================== 智慧刪除（免背行程/待辦，且同名多筆會防誤刪提醒） ====================
  if (/^刪除(?:行程|待辦)?\s*/.test(withoutTags)) {
    const deleteMode = withoutTags.startsWith('刪除行程') ? 'event' : (withoutTags.startsWith('刪除待辦') ? 'todo' : 'auto');
    const body = withoutTags.replace(/^刪除(?:行程|待辦)?\s*/, '').trim();
    if (!body) {
      return buildCuteCard({
        title: 'day by day. | 刪除指令說明',
        lines: ['直接打：刪除 慵懶餐廳', '若有同名多筆，可加日期精準刪除：刪除 12/14 慵懶餐廳'],
        bg: '#F2F6F0'
      });
    }

    const m = body.match(/^(?:(?:(\d{4})[\/\-])?(\d{1,2})[\/\-](\d{1,2})\s+)?(.+)$/);
    const hasDate = !!(m && m[2] && m[3]);
    const keyword = (m && m[4]) ? m[4].trim() : body;
    const targetDateStr = hasDate
      ? `${resolveSmartYear(m[1], m[2], m[3], todayInfo)}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`
      : null;

    // 先查詢符合的行程與待辦（不直接 DELETE，先做防呆檢查）
    let matchedEvents = [];
    let matchedTodos = [];

    if (deleteMode === 'event' || deleteMode === 'auto') {
      let evQuery = `events?title=ilike.*${encodeURIComponent(keyword)}*`;
      if (targetDateStr) evQuery += `&event_date=eq.${targetDateStr}`;
      matchedEvents = await sbFetch(evQuery) || [];
    }

    if (deleteMode === 'todo' || deleteMode === 'auto') {
      let tdQuery = `todos?title=ilike.*${encodeURIComponent(keyword)}*`;
      if (targetDateStr) tdQuery += `&due_date=eq.${targetDateStr}`;
      matchedTodos = await sbFetch(tdQuery) || [];
    }

    const totalFound = matchedEvents.length + matchedTodos.length;

    if (totalFound === 0) {
      return buildCuteCard({
        title: 'day by day. | 找不到項目',
        lines: [`沒有找到包含「${keyword}」的行程或待辦，請確認名稱或日期喔！`],
        bg: '#F2F6F0'
      });
    }

    // 防誤刪保護：若沒指定日期，且找到 2 筆以上（例如 1 月跟 2 月都有「慵懶餐廳」），不直接全刪，先列出讓使用者指定日期
    if (!hasDate && totalFound > 1) {
      const hintLines = [
        `找到 ${totalFound} 筆包含「${keyword}」的項目，為避免一次全刪，請加上日期再刪：`
      ];
      matchedEvents.forEach(ev => {
        const shortDate = ev.event_date.slice(5).replace('-', '/');
        hintLines.push(`• [行程] ${ev.event_date} ${ev.title} ➔ 請打：刪除 ${shortDate} ${keyword}`);
      });
      matchedTodos.forEach(td => {
        const shortDate = td.due_date ? td.due_date.slice(5).replace('-', '/') : '';
        hintLines.push(`• [待辦] ${td.due_date || '無期限'} ${td.title}${shortDate ? ` ➔ 請打：刪除 ${shortDate} ${keyword}` : ''}`);
      });
      return buildCuteCard({
        title: 'day by day. | 發現多筆同名項目',
        subtitle: '防誤刪保護已啟動',
        lines: hintLines,
        bg: '#FDF4F3'
      });
    }

    // 只有 1 筆、或使用者已經明確指定日期 ➔ 執行精準刪除
    const deletedLines = [];
    for (const ev of matchedEvents) {
      await sbFetch(`events?id=eq.${ev.id}`, { method: 'DELETE' });
      deletedLines.push(`• [行程] ${ev.event_date} ${ev.title}`);
    }
    for (const td of matchedTodos) {
      await sbFetch(`todos?id=eq.${td.id}`, { method: 'DELETE' });
      deletedLines.push(`• [待辦] ${td.due_date ? td.due_date + ' ' : ''}${td.title}`);
    }

    return buildCuteCard({
      title: 'day by day. | 已完成刪除',
      subtitle: `共移除 ${deletedLines.length} 筆`,
      lines: deletedLines,
      bg: '#F2F6F0'
    });
  }

  // ==================== 新增行程（支援單日與 01/30~2/4 多日區間） ====================
  if (withoutTags.startsWith('行程')) {
    const body = withoutTags.replace(/^行程\s*/, '');
    // 支援格式：行程 01/30~2/4 去香港 或 行程 12/14 慵懶餐廳 7pm|永和慵懶餐廳
    const m = body.match(/^(?:(\d{4})[\/\-])?(\d{1,2})[\/\-](\d{1,2})(?:\s*[-~～至]\s*(?:(\d{4})[\/\-])?(\d{1,2})[\/\-](\d{1,2}))?(?:\s+(\d{1,2}:\d{2}(?:\s*[-~～至]\s*\d{1,2}:\d{2})?))?\s+(.+)$/);
    if (!m) {
      return buildCuteCard({
        title: 'day by day. | 行程格式提醒',
        lines: [
          '單日：行程 12/14 慵懶餐廳 7pm|永和慵懶餐廳',
          '多日：行程 01/30~2/4 去香港 @全家'
        ],
        bg: '#F2F6F0'
      });
    }

    const startYear = resolveSmartYear(m[1], m[2], m[3], todayInfo);
    const startDateStr = `${startYear}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;

    let endDateStr = startDateStr;
    if (m[5] && m[6]) {
      // 若結束日期沒寫年份，先依智慧跨年算，若算出來比開始日早（例如 12/30~1/2），自動加一年
      let endYear = resolveSmartYear(m[4], m[5], m[6], todayInfo);
      endDateStr = `${endYear}-${String(m[5]).padStart(2, '0')}-${String(m[6]).padStart(2, '0')}`;
      if (endDateStr < startDateStr) {
        endYear += 1;
        endDateStr = `${endYear}-${String(m[5]).padStart(2, '0')}-${String(m[6]).padStart(2, '0')}`;
      }
    }

    const dateList = expandDateRange(startDateStr, endDateStr);
    let startTime = m[7] ? m[7].replace(/\s+/g, '') : null;
    const parts = m[8].split('|').map(s => s.trim());
    let title = parts[0];
    let location = parts[1] || null;

    if (!startTime) {
      const parsedTime = extractTimeAndCleanTitle(title);
      title = parsedTime.title || title;
      startTime = parsedTime.startTime;
    }

    if (!location) {
      location = extractLocationFromTitle(title);
    }

    const finalCategory = explicitCategory || inferEventCategory(title, location);

    const rowsToInsert = dateList.map(dStr => ({
      title,
      location,
      event_date: dStr,
      start_time: startTime,
      is_all_day: !startTime,
      is_private: isPrivate,
      member: members,
      category: finalCategory
    }));

    await sbFetch('events', {
      method: 'POST',
      body: JSON.stringify(rowsToInsert)
    });

    const dateDisplay = dateList.length > 1
      ? `${startDateStr} ～ ${endDateStr}（共 ${dateList.length} 天）`
      : `${startDateStr}${startTime ? ' ' + startTime : '（全天）'}`;

    const lines = [
      `日期：${dateDisplay}`,
      `項目：${isPrivate ? '[私密] ' : ''}${title}`,
      `分類：${finalCategory}`,
      `成員：${members.join('・')}${isPrivate ? '（僅限勾選成員可見）' : ''}`
    ];
    if (location) lines.splice(2, 0, `地點：${location}`);

    return buildCuteCard({
      title: isPrivate ? 'day by day. | 已新增私密行程' : 'day by day. | 已新增行程',
      subtitle: '同步寫入家庭月曆',
      lines,
      bg: '#F2F6F0'
    });
  }

  // ==================== 新增待辦 ====================
  if (withoutTags.startsWith('待辦')) {
    const body = withoutTags.replace(/^待辦\s*/, '');
    const m = body.match(/^(?:(?:(\d{4})[\/\-])?(\d{1,2})[\/\-](\d{1,2})\s+)?(.+)$/);
    if (!m || !m[4]) return buildCuteCard({ title: 'day by day. | 待辦格式提醒', lines: ['有期限：待辦 01/25 預約帝苑蝴蝶酥 @安姊', '無期限：待辦 買牙膏 @全家'], bg: '#FDF4F3' });
    const dueDate = (m[2] && m[3])
      ? `${resolveSmartYear(m[1], m[2], m[3], todayInfo)}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`
      : null;
    const title = m[4].trim();
    const finalTodoCat = explicitCategory || inferTodoCategory(title);

    await sbFetch('todos', {
      method: 'POST',
      body: JSON.stringify([{
        title,
        category: finalTodoCat,
        is_priority: false,
        is_private: isPrivate,
        assignee: members,
        due_date: dueDate,
        is_completed: false
      }])
    });
    const lines = [
      `項目：${isPrivate ? '[私密] ' : ''}${title}`,
      `分類：${finalTodoCat}`,
      `成員：${members.join('・')}${isPrivate ? '（僅限勾選成員可見）' : ''}`
    ];
    if (dueDate) lines.splice(1, 0, `期限：${dueDate}`);
    return buildCuteCard({ title: isPrivate ? 'day by day. | 已新增私密待辦' : 'day by day. | 已新增待辦', subtitle: '同步寫入家人待辦清單', lines, bg: '#F2F6F0' });
  }

  // ==================== 快速記帳 ====================
  if (withoutTags.startsWith('記帳')) {
    const body = withoutTags.replace(/^記帳\s*/, '');
    const m = body.match(/^(?:(HKD|TWD|CNY|JPY|USD)\s+)?(\d+(?:\.\d+)?)\s+(.+)$/i);
    if (!m) return buildCuteCard({ title: 'day by day. | 記帳格式提醒', lines: ['範例：記帳 HKD 320 帝苑蝴蝶酥 @安姊', '台幣可省略幣別：記帳 450 晚餐 @爸爸'], bg: '#F0F6F8' });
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

      if (ev.type === 'message' && ev.message.type === 'image') {
        try {
          const imgCard = await handleImageMessage(ev.message.id, viewerContext, targetId);
          if (imgCard) await replyLine(ev.replyToken, imgCard);
        } catch (imgErr) {
          console.error('Image OCR Error:', imgErr);
          await replyLine(ev.replyToken, buildCuteCard({
            title: 'day by day. | 圖片辨識失敗',
            lines: ['剛剛讀取圖片時發生一點小狀況，請稍後再試一次，或改用文字輸入喔！'],
            bg: '#FDF4F3'
          }));
        }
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

        const lines = list.length ? list.map(i => `• ${i.is_private ? '[私密] ' : ''}${i.start_time || '全天'} ${i.title}${list.length > 1 ? `（${formatMembers(i.member)}）` : ''}`) : ['• 目前沒有排定行程'];
        if (dueTodos.length) {
          lines.push('— 當天到期代辦 —');
          dueTodos.forEach(td => lines.push(`• ${td.is_private ? '[私密] ' : ''}${td.title}（${formatMembers(td.assignee)}）`));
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
        const year = resolveSmartYear(dateQueryMatch[1], dateQueryMatch[2], dateQueryMatch[3], today);
        const mm = String(dateQueryMatch[2]).padStart(2, '0');
        const dd = String(dateQueryMatch[3]).padStart(2, '0');
        const dateStr = `${year}-${mm}-${dd}`;
        const weekdays = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
        const displayDate = `${year}年${Number(mm)}月${Number(dd)}日 ${weekdays[new Date(`${dateStr}T00:00:00Z`).getUTCDay()]}`;

        const rawList = await sbFetch(`events?event_date=eq.${dateStr}&order=start_time.asc`) || [];
        const rawTodos = await sbFetch(`todos?due_date=eq.${dateStr}&is_completed=eq.false`) || [];
        const list = rawList.filter(i => canLineSeeItem(i, i.member, viewerContext));
        const dueTodos = rawTodos.filter(td => canLineSeeItem(td, td.assignee, viewerContext));

        const lines = list.length ? list.map(i => `• ${i.is_private ? '[私密] ' : ''}${i.start_time || '全天'} ${i.title}${list.length > 1 ? `（${formatMembers(i.member)}）` : ''}`) : ['• 這天目前沒有排定行程'];
        if (dueTodos.length) {
          lines.push('— 當天到期代辦 —');
          dueTodos.forEach(td => lines.push(`• ${td.is_private ? '[私密] ' : ''}${td.title}（${formatMembers(td.assignee)}）`));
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
        const lines = list.length ? list.map(i => `• ${i.is_private ? '[私密] ' : ''}${i.event_date} ${i.start_time || '全天'} ${i.title}（${formatMembers(i.member)}）`) : ['• 接下來暫時還沒有排定未來行程喔'];
        await replyLine(ev.replyToken, buildCuteCard({ title: 'day by day. | 近期行程總覽', subtitle: `共 ${list.length} 筆未來活動`, lines, bg: '#FAF7F0' }));
        continue;
      }

      if (text === '待辦清單') {
        const rawTodos = await sbFetch('todos?is_completed=eq.false&order=is_priority.desc,due_date.asc&limit=20') || [];
        const todos = rawTodos.filter(td => canLineSeeItem(td, td.assignee, viewerContext)).slice(0, 12);
        const lines = todos.length
          ? todos.map(td => `• ${td.is_private ? '[私密] ' : ''}${td.is_priority ? '[優先] ' : ''}${td.title}${td.due_date ? ` (${td.due_date})` : ''} — ${formatMembers(td.assignee)}`)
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
          title: 'day by day. | 家人快速輸入指南',
          subtitle: '免記複雜格式，照下面範例打字或傳圖就會自動分類',
          lines: [
            '◎ 傳截圖自動記：直接傳活動/訂位截圖，1分鐘內補傳 @私密 可隱藏',
            '◎ 記單日行程：行程 12/14 慵懶餐廳 7pm|永和慵懶餐廳',
            '   ▸ 時間可打 7pm、7pm~9pm 或 晚上七點；地點可不寫',
            '◎ 記多日行程：行程 01/30~2/4 去香港 @全家',
            '◎ 誰看得到：句尾加 @全家 或 @媽媽；加 @私密 只有自己看得到',
            '◎ 記待辦事項：待辦 01/25 預約蝴蝶酥（沒寫日期＝隨時可做）',
            '◎ 記旅行花費：記帳 HKD 320 帝苑蝴蝶酥 @安姊（台幣免寫幣別）',
            '◎ 刪錯重來：直接打「刪除 慵懶餐廳」或「刪除 12/14 慵懶餐廳」',
            '▹ 小撇步：日期免打年份，已過月份會自動算成明年喔！'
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

      const quickCard = await handleQuickAdd(text, viewerContext, targetId);
      if (quickCard) await replyLine(ev.replyToken, quickCard);
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error(err);
    return res.status(200).json({ ok: false, error: err.message });
  }
};
