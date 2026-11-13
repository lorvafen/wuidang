// 가자! 위당관으로! — 날씨 서버 함수 (확장 기능 E1~E3)
// 브라우저는 이 함수(/api/weather)만 부른다. 기상청 인증키는 Vercel 환경변수 KMA_KEY에만 있고,
// 화면 코드와 응답에는 들어가지 않는다.
// 자료: 기상청 단기예보 조회서비스(공공데이터포털), 연세대 신촌캠퍼스 격자 nx=59, ny=127

const BASE = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0';
const NX = 59, NY = 127;
const CACHE_MS = 10 * 60 * 1000;          // 10분 동안 같은 결과를 다시 쓴다 (호출 한도 아끼기)
const FCST_CATS = new Set(['PTY', 'TMP', 'SKY']);
const NCST_CATS = new Set(['T1H', 'PTY', 'RN1']);

let cache = null;                          // {at, data} — 같은 서버 인스턴스 안에서만 유지

const pad2 = n => String(n).padStart(2, '0');

// 서버 시계는 UTC이므로, 9시간을 더한 뒤 UTC 값으로 읽어 한국 시각으로 쓴다.
function kst(ms){ return new Date(ms + 9 * 3600 * 1000); }
const ymd = d => `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}`;

// 초단기실황: 매시 정시 자료. 45분 전이면 한 시간 전 자료를 부른다.
function ncstBase(nowMs){
  const d = kst(nowMs);
  if (d.getUTCMinutes() < 45) d.setUTCHours(d.getUTCHours() - 1);
  return {date: ymd(d), time: pad2(d.getUTCHours()) + '00'};
}
// 단기예보: 02·05·08·11·14·17·20·23시 발표, 발표 10분 뒤부터 제공
function vilageBase(nowMs){
  const d = kst(nowMs), cur = d.getUTCHours() * 60 + d.getUTCMinutes();
  let h = [2, 5, 8, 11, 14, 17, 20, 23].filter(x => x * 60 + 10 <= cur).pop();
  if (h === undefined){ d.setUTCDate(d.getUTCDate() - 1); h = 23; }
  return {date: ymd(d), time: pad2(h) + '00'};
}

async function call(op, base, key){
  const k = key.includes('%') ? key : encodeURIComponent(key);
  const url = `${BASE}/${op}?serviceKey=${k}&pageNo=1&numOfRows=1000&dataType=JSON` +
              `&base_date=${base.date}&base_time=${base.time}&nx=${NX}&ny=${NY}`;
  const res = await fetch(url, {signal: AbortSignal.timeout(8000)});
  const text = await res.text();
  let j;
  try { j = JSON.parse(text); } catch (e) { throw new Error('기상청 응답이 JSON이 아님'); }
  const h = j.response && j.response.header;
  if (!h || h.resultCode !== '00') throw new Error('기상청 오류 ' + (h ? `${h.resultCode} ${h.resultMsg}` : ''));
  return j.response.body.items.item;
}

module.exports = async (req, res) => {
  const key = process.env.KMA_KEY;
  if (!key) return res.status(500).json({ok: false, reason: 'nokey'});

  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS){
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=60');
    return res.status(200).json(cache.data);
  }
  try {
    const [ncst, fcst] = await Promise.all([
      call('getUltraSrtNcst', ncstBase(now), key),
      call('getVilageFcst', vilageBase(now), key),
    ]);
    // 화면에 필요한 값만 돌려준다.
    const data = {
      ok: true,
      fetchedAt: new Date(now).toISOString(),
      ncst: ncst.filter(i => NCST_CATS.has(i.category)).map(i => ({category: i.category, obsrValue: String(i.obsrValue)})),
      fcst: fcst.filter(i => FCST_CATS.has(i.category)).map(i => ({fcstDate: i.fcstDate, fcstTime: i.fcstTime, category: i.category, fcstValue: String(i.fcstValue)})),
    };
    cache = {at: now, data};
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=60');
    return res.status(200).json(data);
  } catch (e) {
    return res.status(502).json({ok: false, reason: 'upstream', message: String(e.message || e)});
  }
};

// 시험용
module.exports._test = {ncstBase, vilageBase, resetCache: () => { cache = null; }};
