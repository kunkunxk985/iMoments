// iMoments · 拾光房间 — Real Cloud LLM & Vision (GLM-4-Flash / GLM-4V-Flash) Engine.
// No local card-drawing libraries or silent fake fallbacks: user-configured credentials take top priority.

function readEnv(name) {
  try {
    if (typeof Deno !== 'undefined' && Deno?.env?.get) return Deno.env.get(name) || '';
  } catch { /* ignore */ }
  try {
    if (typeof process !== 'undefined' && process?.env) return process.env[name] || '';
  } catch { /* ignore */ }
  return '';
}

function getAiConfig() {
  // User-configured OPENAI_API_KEY / AI_BASE_URL / AI_MODEL always take top priority
  const apiKey = readEnv('OPENAI_API_KEY') || readEnv('QODER_AI_API_KEY') || readEnv('DASHSCOPE_API_KEY');
  const baseUrl = readEnv('AI_BASE_URL') || readEnv('QODER_AI_BASE_URL') || 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
  const model = readEnv('AI_MODEL') || readEnv('QODER_AI_MODEL') || (baseUrl.includes('bigmodel.cn') ? 'glm-4-flash-250414' : 'qwen-plus');
  const visionModel = readEnv('AI_VISION_MODEL') || (baseUrl.includes('bigmodel.cn') ? 'glm-4v-flash' : model);
  return { apiKey, baseUrl, model, visionModel };
}

function aiError(code, status = 503) {
  const err = new Error(code);
  err.code = code;
  err.status = status;
  return err;
}

function extractJson(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try { return JSON.parse(cleaned); } catch { /* try substring */ }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(cleaned.slice(start, end + 1)); } catch { return null; }
  }
  return null;
}

async function callTextLLM(systemPrompt, userPrompt, temperature = 0.78, timeoutMs = 12000) {
  const { apiKey, baseUrl, model } = getAiConfig();
  if (!apiKey) throw aiError('ai_not_configured', 503);
  let res;
  try {
    res = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw aiError('ai_unavailable', 503);
  }
  if (!res.ok) throw aiError('ai_unavailable', 503);
  const data = await res.json().catch(() => null);
  const content = data?.choices?.[0]?.message?.content;
  const parsed = extractJson(content);
  if (!parsed) throw aiError('ai_unavailable', 503);
  return { data: parsed, model };
}

async function callVisionLLM(imageDataUrl, prompt) {
  const { apiKey, baseUrl, visionModel } = getAiConfig();
  if (!apiKey) throw aiError('ai_not_configured', 503);
  let res;
  try {
    // Keep payload minimal (no max_tokens / response_format) for Zhipu glm-4v-flash compatibility
    res = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: visionModel,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: imageDataUrl } },
              { type: 'text', text: prompt },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(14000),
    });
  } catch {
    throw aiError('ai_unavailable', 503);
  }
  if (!res.ok) throw aiError('ai_unavailable', 503);
  const data = await res.json().catch(() => null);
  const content = data?.choices?.[0]?.message?.content;
  const parsed = extractJson(content);
  if (!parsed) throw aiError('ai_unavailable', 503);
  return { data: parsed, model: visionModel };
}

export const UNSAFE_PATTERNS = [
  /赌博|博彩|六合彩|裸聊|约炮|色情|代开发票|刷单兼职|高仿|假证|引流加微|vx[:：\s]*[a-z0-9_-]{5,}/i,
];

export function hasUnsafeText(text) {
  return UNSAFE_PATTERNS.some(rx => rx.test(String(text || '')));
}

export async function generateRoomVibe(rawInput, options = {}) {
  const isSurprise = Boolean(options?.surprise) || String(rawInput || '').trim() === '__random__';
  const avoid = Array.isArray(options?.avoid) ? options.avoid.map(v => String(v || '').trim()).filter(Boolean).slice(0, 8) : [];
  const seed = String(rawInput || '').trim().slice(0, 50);
  const avoidClause = avoid.length ? `请完全避开这些已出现过的主题：${avoid.join('、')}。` : '';
  const today = new Date().toISOString().slice(0, 10);

  const { data: cloud, model } = await callTextLLM(
    '你是「iMoments 拾光房间」的独立摄影策展人与活动策划师。请输出克制、有画面感、不套话的摄影征集方案，只返回合法 JSON（不要任何解释文字或代码块）：{"title":"8到20字有画面感的摄影征集标题","tagline":"20到56字具体、让人想立刻翻相册投稿的一句话导语","theme":"amber|ginkgo|geek|neon|mint 之一","mode":"gentle|ballot|blind 之一","visibility":"public|private","tags":["子分栏1","子分栏2","子分栏3","子分栏4"],"reason":"20字内简述搭配理由"}。每个 tag 2-5 个字且互不重复。',
    isSurprise
      ? `今天是 ${today}，随机种子 ${Math.floor(Math.random() * 100000)}。请完全自由原创一个新颖、有真实生活质感与镜头感的摄影征集活动主题。${avoidClause}`
      : `用户的活动想法：「${seed}」。${avoidClause}请据此生成整套摄影征集房间配置。`,
    isSurprise ? 0.95 : 0.75
  );

  if (!cloud || typeof cloud.tagline !== 'string' || !Array.isArray(cloud.tags) || cloud.tags.length < 3) {
    throw aiError('ai_unavailable', 503);
  }
  const validThemes = ['amber', 'ginkgo', 'geek', 'neon', 'mint'];
  const validModes = ['gentle', 'ballot', 'blind'];
  const tags = [...new Set(cloud.tags.map(t => String(t).trim().slice(0, 10)).filter(Boolean))].slice(0, 4);
  if (tags.length < 3) throw aiError('ai_unavailable', 503);

  return {
    title: String(cloud.title || seed || '此刻光影').trim().slice(0, 40),
    tagline: cloud.tagline.trim().slice(0, 80),
    theme: validThemes.includes(cloud.theme) ? cloud.theme : 'amber',
    mode: validModes.includes(cloud.mode) ? cloud.mode : 'ballot',
    visibility: cloud.visibility === 'private' ? 'private' : 'public',
    tags,
    reason: String(cloud.reason || '已根据主题配齐导语、赛制与分栏。').slice(0, 80),
    engine: 'cloud-llm',
    model,
  };
}

export async function judgeMomentSubmission({ room, tag, place, story, fileName, imageDataUrl }) {
  const combinedText = `${place || ''} ${story || ''} ${fileName || ''}`;
  if (hasUnsafeText(combinedText)) {
    return {
      allowed: false,
      off_topic: false,
      score: 0,
      reason: '检测到疑似推广或不当词汇，请修改文字后重试。',
      caption: '',
      engine: 'safety',
      model: '',
    };
  }

  // Only invoke real multimodal Vision LLM when an actual image preview is supplied
  if (!imageDataUrl || !/^data:image\/(jpeg|png|webp);base64,/.test(imageDataUrl)) {
    return {
      allowed: true,
      off_topic: false,
      score: 0,
      reason: '',
      caption: '',
      engine: 'none',
      model: '',
    };
  }

  const prompt = [
    `你是摄影画廊「iMoments 拾光房间」的视觉策展人。请先仔细观察这张图片的真实画面内容，再对照当前征集房间主题做客观判断：`,
    `- 房间标题：《${room.title}》`,
    `- 征集导语：${room.tagline}`,
    `- 用户所选分栏：${tag || '未选'}`,
    `- 拍摄地点：${place || '未填'}`,
    `- 用户故事：${story || '未填'}`,
    ``,
    `判断是否偏题时只看画面内容与房间主题是否契合；用户填写的地点、故事只作参考，即使与画面对不上也不能据此判为偏题。要宽松：只要画面和主题沾边（相近的时间、色调、场景或情绪）就算契合，只有完全无关（例如主题是落日，照片却是一份文件截图）才判为偏题。`,
    ``,
    `请严格只返回一段 JSON（不要输出其他文字）：`,
    `{"matches":true或false,"reason":"若画面内容与房间主题明显无关，请用25字以内如实说明你看到的画面是什么、为什么偏题；若契合则填空字符串","caption":"20到38字之间，严格基于你真实看到的画面细节写一句克制、有质感的摄影注脚，禁止空洞套话，不要加引号"}`,
  ].join('\n');

  const { data: cloud, model } = await callVisionLLM(imageDataUrl, prompt);
  const matches = cloud?.matches !== false;
  const caption = typeof cloud?.caption === 'string' ? cloud.caption.trim().replace(/^[「“"]|[」”"]$/g, '').slice(0, 60) : '';
  const reason = typeof cloud?.reason === 'string' ? cloud.reason.trim().slice(0, 90) : '';

  return {
    allowed: true,
    off_topic: !matches,
    score: matches ? 92 : 35,
    reason: !matches ? (reason || `画面内容与《${room.title}》主题存在一定偏差。`) : '',
    caption,
    engine: 'cloud-vision',
    model,
  };
}

export async function generateRoomAward({ room, moments, topComments }) {
  if (!moments || moments.length === 0) {
    return '展厅刚刚亮灯，等待第一张瞬间入驻后由 AI 策展人撰写手记。';
  }
  const ranked = [...moments].sort((a, b) =>
    room.mode === 'gentle'
      ? (b.likes - a.likes) || (b.comment_count - a.comment_count)
      : ((b.votes || 0) - (a.votes || 0)) || (b.likes - a.likes)
  );
  const top3 = ranked.slice(0, 3);
  const totalLikes = moments.reduce((s, m) => s + (Number(m.likes) || 0), 0);
  const totalVotes = moments.reduce((s, m) => s + (Number(m.votes) || 0), 0);

  const modeName = { gentle: '温柔共赏', ballot: '稀缺选票冲榜', blind: '盲盒开奖' }[room.mode] || '共创';
  const { data: cloud } = await callTextLLM(
    '你是「iMoments 拾光画廊」的首席策展人。请根据当前房间排名前三的作品与评论氛围，只返回 JSON（不要输出其他文字）：{"award":"100到160字之间、克制有温度的本场高光策展小记与前三名点名点评"}。不要出现英文或系统字段名；还没有人投票时不要提选票，改从画面和地点去点评。作品没有标题，用「拍摄者 + 地点」来指代，不要把房间标题当作作品名。',
    `房间：《${room.title}》（赛制：${modeName}，共${moments.length}件作品，${totalLikes}次喜欢，${totalVotes}张选票）\n前三名：${top3.map((m, i) => `第${i + 1}名 ${m.author_name}(${m.place || m.tag}, ${m.votes || 0}票/${m.likes}赞): ${m.story || m.ai_caption || '无文字'}`).join('；')}\n精选短评：${(topComments || []).slice(0, 4).map(c => c.body).join(' / ')}`,
    0.78
  );
  if (!cloud || typeof cloud.award !== 'string' || cloud.award.trim().length < 15) {
    throw aiError('ai_unavailable', 503);
  }
  return tidyText(cloud.award, 170);
}

// ---------------------------------------------------------------------------
// v4 · Live AI photo challenges & one-click film storyboard
// Every AI call has an explicit, labelled offline path (engine: 'preset' / 'rules')
// so a live demo never stalls when the model is unreachable or unconfigured.
// ---------------------------------------------------------------------------

const PRESET_CHALLENGES = [
  { prompt: '找一个圆形的红色物体', hint: '杯盖、路牌、灯笼、一颗番茄都可以，让红色成为画面主角。', criteria: ['画面里有明确的圆形红色主体', '主体足够突出', '构图干净'] },
  { prompt: '拍一张让人感觉温暖的影子', hint: '低角度的光会拉长影子，试试窗边、路灯下或阳光斜照的墙面。', criteria: ['影子是画面重点', '光线带来温暖感', '影子形状有趣'] },
  { prompt: '用三种颜色讲一个故事', hint: '找一个只包含三种主色的角落，让颜色本身形成对比或呼应。', criteria: ['画面主色清晰可数', '色彩之间有关系', '画面有叙事感'] },
  { prompt: '此刻离你最近的一束光', hint: '屏幕、台灯、窗外、手机闪光，把光源和它照亮的东西一起拍进来。', criteria: ['光源或光线明显', '明暗层次', '有现场的真实感'] },
  { prompt: '找到一个在等待的东西', hint: '一把空椅子、一杯没喝完的咖啡、一辆停着的单车，让它看起来在等谁。', criteria: ['主体有等待的情绪', '留白或氛围感', '构图稳定'] },
  { prompt: '拍一个重复的图案', hint: '楼梯、窗格、地砖、键盘按键，用规律感制造节奏。', criteria: ['画面有明显重复元素', '规律中有一个变化点更佳', '线条清晰'] },
  { prompt: '一张只拍局部的人像', hint: '手、侧脸的轮廓、被风吹起的一缕头发，不要拍全脸。', criteria: ['拍的是人的局部', '细节有表现力', '光线自然'] },
  { prompt: '把天空放进画面的一半', hint: '让天空和地面或建筑各占一半，找一条干净的分界线。', criteria: ['天空占比接近一半', '分界线清楚', '色彩或云层有看点'] },
];

// Each round leans on a different angle so consecutive briefs don't collapse into the same idea.
const CHALLENGE_ANGLES = [
  '某种具体颜色', '某种几何形状', '带文字或数字的东西', '人的手或手势', '影子', '物体的纹理和质感',
  '成对或重复出现的东西', '强烈的对比（大小、明暗、新旧）', '一个表情或情绪', '从一个不寻常的角度看日常物件',
];

export async function generateChallenge({ room, avoid = [] }) {
  const avoidList = avoid.map(v => String(v || '').slice(0, 30)).filter(Boolean).slice(0, 8);
  const angle = CHALLENGE_ANGLES[Math.floor(Math.random() * CHALLENGE_ANGLES.length)];
  try {
    const { data, model } = await callTextLLM(
      '你是线下摄影快闪活动的出题人。参与者此刻在一个室内会场（教室、展厅、会议室）里，只有手机，限时 3 到 10 分钟。题目必须保证在会场里马上就能拍到：围绕身边的物件、颜色、形状、光影、人和动作出题，可以借用活动主题的情绪，但绝不能要求特定时间、天气、户外风景、窗外自然光或需要“模拟”的场景，优先出“找到某种物件或颜色”这类在任何会场都一定存在的题目。题目要具体、可判定、有一点好玩，例如「找一个圆形的红色物体」「拍下一张写着数字的东西」「让两只手讲一个故事」。只返回 JSON：{"prompt":"6到14字的拍摄任务","hint":"16到36字的拍摄提示，告诉大家去会场哪里找","criteria":["评分要点1","评分要点2","评分要点3"]}，每个要点 4 到 12 字。',
      `活动主题：《${room.title}》——${room.tagline}。这一轮请围绕「${angle}」出题。${avoidList.length ? `不要和这些题目重复：${avoidList.join('、')}。` : ''}随机种子 ${Math.floor(Math.random() * 100000)}。`,
      0.92,
    );
    const criteria = Array.isArray(data?.criteria) ? data.criteria.map(c => String(c).trim().slice(0, 20)).filter(Boolean).slice(0, 3) : [];
    if (typeof data?.prompt === 'string' && data.prompt.trim().length >= 4 && criteria.length >= 2) {
      return { prompt: data.prompt.trim().slice(0, 30), hint: String(data.hint || '').trim().slice(0, 80), criteria, engine: 'cloud-llm', model };
    }
  } catch { /* fall through to the preset bank */ }
  const pool = PRESET_CHALLENGES.filter(item => !avoidList.includes(item.prompt));
  const bank = pool.length ? pool : PRESET_CHALLENGES;
  return { ...bank[Math.floor(Math.random() * bank.length)], engine: 'preset', model: '' };
}

/** Removes stock openers and trims to the last full sentence/clause that fits, so text never ends mid-word. */
export function tidyText(raw, max) {
  let text = String(raw || '').trim().replace(/\s*[（(]?#[0-9a-fA-F]{6}[)）]?/g, '').replace(/^[「“"]|[」”"]$/g, '')
    .replace(/^(这张照片|这幅作品|画面中的?|图片中的?|照片中的?|在这张照片中，?)/, '').trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const stop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'));
  if (stop >= max * 0.35) return cut.slice(0, stop + 1);
  const comma = Math.max(cut.lastIndexOf('，'), cut.lastIndexOf('；'), cut.lastIndexOf('、'));
  return (comma >= max * 0.5 ? cut.slice(0, comma) : cut.slice(0, max - 1)) + '。';
}

/** Rough Chinese name for a #rrggbb colour, so prompts (and AI output) never contain raw hex codes. */
export function colorName(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''));
  if (!m) return '未知';
  const [r, g, b] = [1, 2, 3].map(i => parseInt(m[i], 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  const tone = l < 0.2 ? '深' : l > 0.72 ? '浅' : '';
  if (d < 0.08) return l < 0.2 ? '近黑' : l > 0.8 ? '近白' : '灰调';
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const name = h < 15 ? '红' : h < 40 ? '橙' : h < 65 ? '黄' : h < 160 ? '绿' : h < 200 ? '青' : h < 255 ? '蓝' : h < 300 ? '紫' : h < 340 ? '粉' : '红';
  const warmth = ['红', '橙', '黄', '粉'].includes(name) ? '暖' : '冷';
  return `${tone || warmth}${name}`;
}

function clampScore(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null;
}

/** Offline rule-based score from the photo's measured brightness / saturation (0-100 each). */
export function ruleChallengeScore({ brightness = 50, saturation = 35 } = {}) {
  const exposure = 100 - Math.min(100, Math.abs(brightness - 52) * 2.2);
  const colour = Math.min(100, saturation * 1.6);
  const score = Math.max(40, Math.min(95, Math.round(52 + exposure * 0.22 + colour * 0.2)));
  const comment = brightness < 22 ? '画面偏暗。AI 未接入，按曝光与色彩临时估分。'
    : saturation > 55 ? '色彩饱满抢眼。AI 未接入，按曝光与色彩临时估分。'
      : '曝光均衡。AI 未接入，按曝光与色彩临时估分。';
  return { score, comment, matches: true, engine: 'rules', model: '' };
}

export async function judgeChallengeShot({ challenge, imageDataUrl, fallback }) {
  const prompt = [
    '你是摄影快闪挑战的现场裁判，先认真看图，再严格按题目打分。',
    `题目：「${challenge.prompt}」`,
    `评分要点：${(Array.isArray(challenge.criteria) ? challenge.criteria : []).join('；')}`,
    '切题是前提：明显不切题的作品总分不超过 40。分数要拉开差距：勉强切题 55-70，完成得好 75-88，构图或创意让人眼前一亮才给 90 以上。',
    '点评像现场主持人对着大屏说话：先点出画面里一个具体的东西，再给一句有温度或俏皮的评价。不要以「画面中」「图片中」「这张照片」开头，不要套话。不切题时直接、友好地说出还差什么（例如「可爱的小猫，可惜画面里没有红色圆形」），不要说「勉强符合」。',
    '只返回 JSON：{"matches":true或false,"score":0到100的整数,"comment":"16到30字的现场点评"}',
  ].join('\n');
  if (imageDataUrl) {
    try {
      const { data, model } = await callVisionLLM(imageDataUrl, prompt);
      const score = clampScore(data?.score);
      const comment = typeof data?.comment === 'string' ? tidyText(data.comment, 34) : '';
      if (score !== null && comment) {
        return { score: data?.matches === false ? Math.min(score, 40) : score, comment, matches: data?.matches !== false, engine: 'cloud-vision', model };
      }
    } catch { /* fall back to rules */ }
  }
  return ruleChallengeScore(fallback);
}

function hueOf(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''));
  if (!m) return 999;
  const [r, g, b] = [1, 2, 3].map(i => parseInt(m[i], 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d < 0.06) return 500 + (1 - max) * 100; // greys and near-blacks last, light to dark
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60; if (h < 0) h += 360;
  return (h + 30) % 360; // magenta-reds first, then oranges, yellows, greens, ending at cool blues
}

/** Offline storyboard: a warm-to-cool colour journey, captions from existing AI notes and stories. */
export function ruleFilmScript({ room, moments }) {
  const ordered = [...moments].sort((a, b) => hueOf(a.color) - hueOf(b.color));
  return {
    title: room.title.slice(0, 24),
    opening: room.tagline.slice(0, 40),
    shots: ordered.map(m => ({ id: m.id, line: String(m.ai_caption || m.story || `${m.author_name} · ${m.place || m.tag}`).slice(0, 34) })),
    closing: `${new Set(moments.map(m => m.author_name)).size} 位拍摄者，${moments.length} 个瞬间，一起留住了这一刻。`,
    engine: 'rules',
    model: '',
  };
}

// ---------------------------------------------------------------------------
// v5 · Personal "拾光报告": a short persona of how one participant sees the world
// ---------------------------------------------------------------------------

function colourProfile(moments) {
  const rgbs = moments.map(m => /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(m.color || ''))).filter(Boolean)
    .map(m => [1, 2, 3].map(i => parseInt(m[i], 16)));
  if (!rgbs.length) return { warm: 0.5, bright: 0.5 };
  const avg = [0, 1, 2].map(i => rgbs.reduce((s, c) => s + c[i], 0) / rgbs.length);
  return { warm: (avg[0] - avg[2] + 255) / 510, bright: (avg[0] * 0.2126 + avg[1] * 0.7152 + avg[2] * 0.0722) / 255 };
}

/** Offline persona from colour temperature and brightness of the participant's photos. */
export function rulePersona({ moments }) {
  const { warm, bright } = colourProfile(moments);
  const places = new Set(moments.map(m => m.place).filter(Boolean)).size;
  const pick = warm > 0.56
    ? (bright < 0.32 ? { title: '暮色收藏家', keywords: ['暖调', '低光', '余晖'], text: '你偏爱太阳落下之后的那几分钟，画面里总留着一点不肯熄灭的暖。' }
      : { title: '暖光捕手', keywords: ['暖调', '逆光', '温度'], text: '你的镜头总朝着有温度的地方，橙色和金色是你最常用的语言。' })
    : warm < 0.46
      ? { title: '冷调观察者', keywords: ['冷调', '安静', '留白'], text: '你喜欢偏蓝的、克制的画面，用安静的颜色记录热闹的城市。' }
      : (bright < 0.32 ? { title: '夜色漫游者', keywords: ['夜景', '灯光', '城市'], text: '你更愿意在天黑之后出门，灯光和影子是你画面里的主角。' }
        : { title: '日常诗人', keywords: ['日常', '平衡', '细节'], text: '你的照片色彩均衡、不刻意，最普通的角落也被你拍出了耐看的细节。' });
  return {
    ...pick,
    text: `${pick.text}${places > 1 ? `这一次你走过了 ${places} 个地方。` : ''}`,
    engine: 'rules',
    model: '',
  };
}

export async function generatePersona({ room, moments }) {
  const list = moments.slice(0, 12).map((m, i) => `${i + 1}. 地点=${m.place || '未填'} 主色调=${colorName(m.color)} 分栏=${m.tag} 故事=${(m.story || '').slice(0, 40)} AI画面注脚=${(m.ai_caption || '').slice(0, 50)}`).join('\n');
  try {
    const { data, model } = await callTextLLM(
      '你是一位温柔又敏锐的摄影老师。根据一位参与者在这次活动里拍的全部照片，总结他的观看方式。要具体、有画面感，像朋友一样说话，用「你」称呼，不要空泛夸奖。只返回 JSON：{"title":"4到8字的摄影人格称号，例如「低处的光捕手」，要概括他的观看方式，不要直接罗列颜色名","text":"40到70字，说出他反复被什么吸引、画面有什么共同点；提到具体照片时用地点或画面内容来指代，不要说「第几张」","keywords":["2到4字关键词","关键词","关键词"]}',
      `活动：《${room.title}》——${room.tagline}\n他拍的照片（共 ${moments.length} 张）：\n${list}`,
      0.85,
      20000,
    );
    const keywords = Array.isArray(data?.keywords) ? data.keywords.map(k => String(k).trim().slice(0, 6)).filter(Boolean).slice(0, 3) : [];
    if (typeof data?.title === 'string' && data.title.trim() && typeof data?.text === 'string' && data.text.trim().length >= 20) {
      return {
        title: data.title.trim().replace(/^[「“"]|[」”"]$/g, '').slice(0, 12),
        text: tidyText(data.text, 88),
        keywords: keywords.length ? keywords : rulePersona({ moments }).keywords,
        engine: 'cloud-llm',
        model,
      };
    }
  } catch { /* fall back to rules */ }
  return rulePersona({ moments });
}

// ---------------------------------------------------------------------------
// v6 · "一句话找照片": natural-language photo search over AI captions, stories and places
// ---------------------------------------------------------------------------

const describe = m => [m.ai_caption && `画面：${m.ai_caption}`, m.story && `故事：${m.story}`, m.place && `地点：${m.place}`, m.tag && `分栏：${m.tag}`]
  .filter(Boolean).join('｜');

/** Offline search: overlap of query bigrams with each photo's text. */
export function ruleSearch({ query, moments }) {
  const q = String(query || '').replace(/[\s，。,.!?！？的了有找张照片图]/g, '');
  const grams = new Set();
  for (let i = 0; i < q.length; i++) { grams.add(q[i]); if (i + 1 < q.length) grams.add(q.slice(i, i + 2)); }
  const scored = moments.map(m => {
    const text = describe(m);
    let score = 0; const hits = [];
    for (const g of grams) if (text.includes(g)) { score += g.length; if (g.length > 1 || hits.length < 2) hits.push(g); }
    return { m, score, hits };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 12);
  return {
    matches: scored.map(x => ({ id: x.m.id, why: `文字里提到「${x.hits.slice(0, 2).join('、')}」` })),
    summary: scored.length ? `按文字找到 ${scored.length} 张` : '',
    engine: 'rules',
  };
}

export async function searchMoments({ room, query, moments }) {
  const list = moments.slice(0, 120);
  const lines = list.map((m, i) => `${i + 1}. ${describe(m) || '（无描述）'}`).join('\n');
  try {
    const { data } = await callTextLLM(
      '你是摄影相册的智能检索助手。根据用户的一句话需求，从照片清单里挑出明确符合的照片（看画面描述为主，故事和地点为辅），按符合程度从高到低排序，最多 8 张。判断标准：需求的主要意思对得上就算符合；画面描述写得简短时，可以结合故事和地点合理推断（例如「雨后路面映着霓虹」可算夜晚的街道，「湖面把落日拉成金线」可算水边日落）；明显不符的不要硬凑，一张都不符合就返回空数组。why 用一个短语描述这张照片里与需求对应的具体内容，例如「巷口眯眼的橘猫」「退潮沙滩倒映晚霞」，不要写「符合要求」「画面有」这类话，只用中文。只返回 JSON：{"matches":[{"n":照片序号,"why":"6到14字的短语"}],"summary":"10到20字，概括找到了什么"}',
      `相册：《${room.title}》\n用户想找：「${query}」\n照片清单：\n${lines}`,
      0.2,
      20000,
    );
    const seen = new Set();
    const matches = [];
    for (const item of Array.isArray(data?.matches) ? data.matches : []) {
      const m = list[Number(item?.n) - 1];
      if (!m || seen.has(m.id)) continue;
      seen.add(m.id);
      matches.push({ id: m.id, why: tidyText(String(item?.why || '').replace(/[A-Za-z]+/g, '').replace(/[。.]$/, '').trim(), 18).replace(/[。.]$/, '') });
    }
    return { matches: matches.slice(0, 8), summary: tidyText(data?.summary || '', 24), engine: 'cloud-llm' };
  } catch { /* fall back to rules */ }
  return ruleSearch({ query, moments: list });
}

export async function generateFilmScript({ room, moments }) {
  const list = moments.slice(0, 24).map((m, i) => `${i + 1}. id=${m.id.slice(0, 8)} 作者=${m.author_name} 地点=${m.place || '未填'} 主色调=${colorName(m.color)} 分栏=${m.tag} 故事=${(m.story || '').slice(0, 40)} AI注脚=${(m.ai_caption || '').slice(0, 40)}`).join('\n');
  try {
    const { data, model } = await callTextLLM(
      '你是一位短片导演，要把一组摄影作品剪成 30 到 60 秒的光影短片。请决定出场顺序（让色彩或情绪有连贯的流动，开头抓人、结尾有余韵），并为每张写一句字幕。字幕 8 到 22 字，具体、有画面感、口语化，前后能连成一段叙事，不要反复使用「光」「瞬间」这类词。只返回 JSON：{"title":"6到14字片名","opening":"10到24字开场字幕","shots":[{"id":"作品id的前8位","line":"字幕"}],"closing":"12到30字结尾字幕"}，shots 要包含全部作品且每张只出现一次。开场和结尾要用自己的话，不要照抄房间导语或用户的原话。',
      `房间：《${room.title}》——${room.tagline}\n作品：\n${list}`,
      0.82,
      20000,
    );
    const byPrefix = new Map(moments.map(m => [m.id.slice(0, 8), m]));
    const seen = new Set();
    const shots = [];
    for (const s of Array.isArray(data?.shots) ? data.shots : []) {
      const m = byPrefix.get(String(s?.id || '').slice(0, 8));
      const line = String(s?.line || '').trim().slice(0, 34);
      if (m && line && !seen.has(m.id)) { seen.add(m.id); shots.push({ id: m.id, line }); }
    }
    for (const m of moments) if (!seen.has(m.id)) shots.push({ id: m.id, line: String(m.ai_caption || m.story || m.place || m.tag).slice(0, 34) });
    if (shots.length && typeof data?.title === 'string' && data.title.trim()) {
      return {
        title: data.title.trim().slice(0, 24),
        opening: String(data.opening || room.tagline).trim().slice(0, 40),
        shots,
        closing: String(data.closing || '').trim().slice(0, 48) || ruleFilmScript({ room, moments }).closing,
        engine: 'cloud-llm',
        model,
      };
    }
  } catch { /* fall back to rules */ }
  return ruleFilmScript({ room, moments });
}
