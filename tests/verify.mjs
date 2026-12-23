// 앱 HTML 안의 CORE 로직을 그대로 꺼내 샘플 데이터로 실행하고, 별도 계산값·정답과 대조한다.
// 실행: node tests/verify.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = p => readFileSync(join(root, p), 'utf8');
function core(app, exportNames) {
  const html = read(`apps/${app}`);
  const m = html.match(/\/\* ===== CORE-START[\s\S]*?\*\/([\s\S]*?)\/\* ===== CORE-END/);
  const ctx = {};
  vm.runInNewContext(m[1] + `\n;globalThis.__x={${exportNames.join(',')}}`, ctx);
  return ctx.__x;
}
let fail = 0;
const rows = [];
function eq(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  rows.push(`${ok ? '✔' : '✖'} ${name}: ${JSON.stringify(got)}${ok ? '' : `  (기대값 ${JSON.stringify(want)})`}`);
}

// ---------- APP 1. 영업실적 대시보드 ----------
{
  const { parseCSV, clean, sumBy } = core('sales_dashboard.html', ['parseCSV', 'clean', 'sumBy']);
  const csv = read('sample-data/01_sales/2026_영업실적_raw.csv');
  const raw = parseCSV(csv);
  const { rows: data, diag } = clean(raw);
  const total = data.reduce((a, b) => a + b.sales, 0);
  const ret = data.filter(x => x.qty < 0);
  const byRegion = sumBy(data, 'region');
  const top = Object.entries(byRegion).sort((a, b) => b[1] - a[1])[0];

  // 별도 계산 (앱 로직과 독립적으로 원문 줄 기준)
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).slice(1);
  const stripContact = l => l.replace(/,010-[\d-]+,/, ',,'); // 연락처 열 제외 비교
  const uniq = new Set(lines.map(stripContact));

  rows.push('\n[APP 1] 영업실적 대시보드');
  eq('개인정보 열 제거', Object.keys(raw[0]).some(k => /연락처/.test(k)), false);
  eq('원본 행 수', diag.원본, 798);
  eq('원본 행 수 (별도 계산)', lines.length, 798);
  eq('완전 중복 제거 수', diag.중복제거, 5);
  eq('정제 후 행 수', diag.정제후, 793);
  eq('정제 후 행 수 (별도 계산)', uniq.size, 793);
  eq('총매출(반품 차감)', total, 1516536000);
  eq('반품 건수', ret.length, 6);
  eq('반품 금액', ret.reduce((a, b) => a + b.sales, 0), -1883000);
  eq('지역명 불일치', diag.지역명통일, 14);
  eq('담당자 빈칸', diag.담당자빈칸, 4);
  eq('매출 1위 지역', top, ['서울', 500699000]);
  eq('모든 날짜 YYYY-MM-DD', data.every(x => /^\d{4}-\d{2}-\d{2}$/.test(x.date)), true);
}

// ---------- APP 2. 문서 작성 ----------
{
  const x = core('doc_writer.html', ['DEFAULT_PROFILE', 'EX', 'buildText', 'bannedOf', 'fixBanned', 'check', 'signOf']);
  rows.push('\n[APP 2] 문서 작성');
  const me = { ...x.DEFAULT_PROFILE, name: '홍길동', title: '연구원', dept: '데이터팀', phone: '010-0000-0000', email: 'me@example.com' };
  const mail = x.buildText('협조요청메일', { 보내는부서: me.dept, 보내는사람: me.name }, me);
  eq('서명에 내 정보 반영', mail.includes('홍길동 연구원 | 데이터팀\n☎ 010-0000-0000 | me@example.com'), true);
  eq('인사말에 내 이름 반영', mail.includes('안녕하세요, 데이터팀 홍길동입니다.'), true);
  eq('빈 항목 → [확인 필요]', x.check(mail, x.bannedOf(me)).need, 6);
  const b = x.bannedOf({ banned: '케바케=경우에 따라' });
  eq('금지어 바꾸기', x.fixBanned('결과 컨펌 받고 팔로업 진행, 케바케 대응', b), '결과 확인 받고 후속 조치 진행, 경우에 따라 대응');
  eq('금지어 탐지', x.check('일단 대충 마무리', b).bad, 2);
  eq('"완전히"는 금지어 아님', x.check('완전히 끝남', b).bad, 0);
  const week = x.buildText('주간업무보고', { ...x.EX['주간업무보고'], 부서: '교육사업팀', 작성자: '김종오' }, x.DEFAULT_PROFILE);
  const c = x.check(week, x.bannedOf(x.DEFAULT_PROFILE));
  eq('예시 주간업무보고: 금지어 0개', c.bad, 0);
  eq('예시 주간업무보고: [확인 필요] 1개(교재 부수)', c.need, 1);
  eq('예시 주간업무보고: 60자 초과 0개', c.long, 0);
}

// ---------- APP 3. 회의 준비 ----------
{
  const x = core('meeting_prep.html', ['parseCSV', 'parseMinutes', 'parseAgenda', 'analyze', 'conflictPairs', 'openActions', 'icsText']);
  rows.push('\n[APP 3] 회의 준비');
  const ev = x.analyze(x.parseCSV(read('sample-data/03_meetings/2026_12월_일정.csv')));
  const mins = [x.parseMinutes(read('sample-data/03_meetings/회의록_2026-11-18_주간전략회의.txt'))];
  const agenda = x.parseAgenda(read('sample-data/03_meetings/회의_안건후보.txt'));
  eq('회의 건수', ev.length, 14);
  eq('시간 겹침', x.conflictPairs(ev), ['M03 ↔ M04', 'M11 ↔ M12']);
  eq('시간 오류', ev.filter(e => e.err).map(e => e['회의ID']), ['M08']);
  const m01 = x.openActions(ev.find(e => e['회의ID'] === 'M01'), mins);
  eq('12/7 주간 전략회의 미완료 액션아이템', m01.open.length, 5);
  eq('12/7 기한 지남', m01.overdue, 3);
  eq('기한 지남이 맨 위', m01.open.slice(0, 3).every(a => a.overdue), true);
  eq('관련 없는 회의(M03)엔 액션아이템 없음', x.openActions(ev.find(e => e['회의ID'] === 'M03'), mins), null);
  const over = id => { const e = ev.find(e => e['회의ID'] === id); return agenda.filter(a => a.id === id).reduce((s, a) => s + a.min, 0) > e.e - e.s; };
  eq('안건 시간 초과 회의 (M11은 90분/90분으로 딱 맞음)', ev.filter(e => !e.err && over(e['회의ID'])).map(e => e['회의ID']), []);
  const ics = x.icsText(ev, new Date('2026-12-01T00:00:00Z'));
  eq('.ics 일정 수(오류 제외)', (ics.match(/BEGIN:VEVENT/g) || []).length, 13);
  eq('.ics 시간대', ics.includes('DTSTART;TZID=Asia/Seoul:20261207T090000'), true);
  eq('.ics 쉼표 이스케이프', ics.includes('주간업무보고\\, 교육 KPI 현황'), true);
}

console.log(rows.join('\n'));
console.log(`\n${fail ? `✖ 실패 ${fail}건` : '✔ 모든 검증 통과'}`);
process.exit(fail ? 1 : 0);
