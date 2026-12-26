import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { parseGiftCardProduct, giftCardStatusLabel } from './shop-gift-cards';
import { SHOP_STATUS_LABEL, type ShopRequestStatus, SUGGESTION_REPLY_MAX } from './types';

type Row = Record<string, any>;
type Input = {
  op: string; name?: string; names?: string[]; delta?: number; id?: string;
  gift?: boolean; brand?: string; amount?: number; status?: string;
  from?: string; until?: string; className?: string; externalId?: number; grade?: string;
  reply?: string; days?: number | null; all?: boolean;
};
export type Command = {
  branch: string; requestId: string; owner: string; input: Input;
  confirmed?: boolean; revision?: string; at: number;
};
type Snapshot = { students?: Row[]; row?: Row | null; rows?: Row[] };
type Plan = { title: string; lines: string[]; snapshot: Snapshot; args: Row };
export class ReviewError extends Error {}
// Supabase JSONB can reorder keys between preview and confirmation.
function stable(_key: string, value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0));
}
const stale = '대상이나 상태가 달라졌어요. 목록을 다시 확인해 주세요.';
const verifyError = '저장 결과를 다시 확인하지 못했어요. 목록에서 상태를 확인하고 같은 카드로 다시 확인해 주세요.';
const short = (row: Row) => '#' + String(row.id).replace(/-/g, '').slice(0, 8);
const byId = (r: Row, id?: string) => !id || String(r.id).replace(/-/g, '').startsWith(id);
const clean = (s: string) => s.replace(/[\r\n\t]+/g, ' ').trim();
const studentColumns = 'id,name,class_name,external_student_id,is_active,total_points,apples_harvested';
const person = (s: Row) => s.name + (s.class_name ? ' · ' + s.class_name : '') + ' ' + short(s);

function only(rows: Row[], label: string) {
  if (rows.length !== 1) throw new ReviewError(rows.length ? label + '이 여러 건이에요. 목록에서 #번호를 지정해 주세요.' : label + '을 찾지 못했어요. 지점과 현재 상태를 확인해 주세요.');
  return rows[0];
}

async function many(query: PromiseLike<{ data: any; error: any }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error || !Array.isArray(data)) throw new ReviewError('마을 기록을 읽지 못했어요. 잠시 뒤 다시 확인해 주세요.');
  return data;
}

function list(title: string, lines: string[]) {
  return { reply: title + (lines.length ? '\n' + lines.slice(0, 40).join('\n') + (lines.length > 40 ? '\n먼저 40건을 표시했어요.' : '') : ' · 해당 기록이 없어요.') };
}

function review(title: string, lines: string[], snapshot: Snapshot, args: Row = {}): Plan {
  return { title, lines, snapshot, args };
}

const shopColumns = 'id,student_id,student_name_snapshot,product_url,point_cost,status,point_log_id,updated_at,options';
function product(row: Row) {
  const gift = parseGiftCardProduct(row.product_url);
  if (!gift && row.product_url.startsWith('gift-card:')) throw new ReviewError('상품권 종류와 금액을 다시 확인해 주세요.');
  return { gift, cost: gift?.pointCost ?? row.point_cost, label: gift?.label ?? clean(row.product_url).split(/[?#]/)[0].slice(0, 120) };
}

function shopLine(row: Row) {
  const { gift, cost, label } = product(row);
  const status = row.status as ShopRequestStatus;
  return [short(row), row.student_name_snapshot, label, row.options && clean(row.options).slice(0, 100), cost + 'P',
    gift ? giftCardStatusLabel(status) : SHOP_STATUS_LABEL[status]].filter(Boolean).join(' · ');
}

async function planShop(db: SupabaseClient, branch: string, x: Input) {
  if (['shop.settings','shop.window','shop.always','shop.closed'].includes(x.op)) {
    const row = (await many(db.from('shop_settings').select('mode,open_from,open_until,updated_at').eq('branch_id', branch)))[0] || null;
    const description = row?.mode === 'closed' ? '마감' : row?.mode === 'window'
      ? '기간제 ' + [row.open_from, row.open_until].map(v => v && new Date(v).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })).join(' ~ ') : '상시 오픈';
    if (x.op === 'shop.settings') return { reply: '마을 상점 · ' + description };
    const args: Row = {};
    if (x.op === 'shop.window') {
      for (const key of ['from','until'] as const) {
        const value = x[key];
        if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ||
          !Number.isFinite(Date.parse(value + 'Z')) || new Date(value + 'Z').toISOString().slice(0,16) !== value) throw new ReviewError('상점 오픈 기간을 확인해 주세요.');
        args[key] = new Date(value + ':00+09:00').toISOString();
      }
      if (args.from >= args.until) throw new ReviewError('상점 마감 시각이 시작 시각보다 빨라요.');
    }
    const next = x.op === 'shop.window' ? x.from + ' ~ ' + x.until + ' (한국 시간)' : x.op === 'shop.closed' ? '마감' : '상시 오픈';
    return review('상점 신청 기간 변경', [description + ' → ' + next], { row }, args);
  }

  let query = db.from('shop_requests').select(shopColumns).eq('branch_id', branch);
  if (x.name) query = query.eq('student_name_snapshot', x.name);
  if (x.status && x.op === 'shop.list') query = query.eq('status', x.status);
  if (x.op === 'shop.approve') query = query.eq('status', 'requested');
  if (x.op === 'shop.ship') query = query.eq('status', 'purchased');
  if (x.op === 'shop.deliver') query = query.in('status', ['purchased', 'shipping']);
  if (x.op === 'shop.cancel') query = query.in('status', ['requested','purchased','shipping']);
  const orders = await many(query.order('requested_at', { ascending: false }).limit(501));
  const filtered = orders.filter(r => {
    if (!byId(r, x.id)) return false;
    const gift = parseGiftCardProduct(r.product_url);
    return (!x.gift || gift) && (!x.brand || gift?.brand.id === x.brand) && (!x.amount || gift?.amount === x.amount);
  });
  if (x.op === 'shop.list') return list('상점 신청', filtered.map(shopLine));
  if (orders.length > 500 || (!x.name && !x.id)) throw new ReviewError('학생 이름을 지정해 신청을 다시 확인해 주세요.');
  const row = only(filtered, '상점 신청');
  const student = only(await many(db.from('garden_students').select(studentColumns).eq('branch_id', branch).eq('id', row.student_id)), '학생');
  const { gift, cost, label } = product(row);
  if (student.name !== row.student_name_snapshot || !Number.isInteger(cost) || cost <= 0) throw new ReviewError(stale);
  const snapshot = { row, students: [student] };
  const line = shopLine(row);
  if (x.op === 'shop.approve') {
    if (!student.is_active || student.total_points < cost) throw new ReviewError('학생의 활성 상태와 포인트 잔액을 확인해 주세요.');
    return review('상점 신청 승인', [line, '포인트 ' + student.total_points + ' → ' + (student.total_points - cost) + 'P', '상품은 원장님이 별도로 구매해 주세요.'], snapshot, { cost, product: label });
  }
  if (x.op === 'shop.cancel') return review('상점 신청 취소', [line, row.point_log_id ? row.point_cost + 'P 복구' : '차감 전 취소'], snapshot);
  if (x.op === 'shop.ship' && !gift) return review('배송 중으로 변경', [line], snapshot);
  if (x.op === 'shop.deliver' && (row.status === 'shipping' || gift)) {
    return review(gift ? '상품권 직접 지급 완료 기록' : '상품 전달 완료 기록', [line, '실제로 전달했을 때만 확인해 주세요.'], snapshot);
  }
  throw new ReviewError('상품 종류와 현재 상태를 확인해 주세요.');
}

async function plan(db: SupabaseClient, cmd: Command): Promise<Plan | { reply: string }> {
  const { branch, input: x } = cmd;
  if (x.id && !/^[0-9a-f]{8,32}$/.test(x.id)) throw new ReviewError('목록의 #번호를 확인해 주세요.');
  if (x.op.startsWith('shop.')) return planShop(db, branch, x);
  if (x.op === 'alerts.list' || x.op === 'alerts.read') {
    const all = await many(db.from('garden_admin_alerts').select('id,threshold,created_at').eq('branch_id', branch)
      .eq('status', 'unread').order('created_at', { ascending: false }).limit(101));
    const rows = all.filter(r => byId(r,x.id));
    const lines = rows.map(r => short(r) + ' · 도감 ' + r.threshold + '종 달성 · ' + r.created_at.slice(0,10));
    if (x.op === 'alerts.list' || !rows.length) return list('도감 알림', lines);
    if (rows.length > 100 || (!x.all && !x.id) || (x.id && rows.length !== 1)) throw new ReviewError('읽음 표시할 알림의 #번호를 지정해 주세요.');
    return review('도감 알림 읽음 처리', lines, { rows });
  }

  if (x.op.startsWith('suggest.') && !['suggest.block','suggest.unblock'].includes(x.op)) {
    const rows = (await many(db.from('garden_suggestions').select('id,title,status,updated_at').eq('branch_id', branch)
      .order('created_at', { ascending: false }).limit(500))).filter(r => byId(r, x.id));
    const statuses: Record<string, string> = { received: '접수', reviewing: '검토 중', done: '완료' };
    const lines = rows.map(r => short(r) + ' · ' + clean(r.title).slice(0,120) + ' · ' + statuses[r.status]);
    if (x.op === 'suggest.list') return list('마을 건의함', lines);
    if (!x.id) throw new ReviewError('건의함의 #글번호를 지정해 주세요.');
    const row = only(rows, '건의글');
    if (x.op === 'suggest.reply') {
      const reply = x.reply?.trim();
      if (!reply || reply.length > SUGGESTION_REPLY_MAX) throw new ReviewError('건의 답변 길이를 확인해 주세요.');
      return review('건의글 답변 등록', [...lines, reply], { row }, { reply });
    }
    if (x.op === 'suggest.delete') return review('건의글 영구 삭제', lines, { row });
    if (Object.hasOwn(statuses, x.op.slice(8))) return review('건의글 상태 변경', [...lines, statuses[x.op.slice(8)]], { row });
    throw new ReviewError(stale);
  }

  let studentsQuery = db.from('garden_students').select(studentColumns).eq('branch_id',branch);
  if (x.name) studentsQuery = studentsQuery.eq('name',x.name);
  if (x.names?.length) studentsQuery = studentsQuery.in('name',x.names);
  const people = await many(studentsQuery.order('id').limit(501));
  if (people.length > 500 && x.op !== 'student.list') throw new ReviewError('지점과 학생을 더 구체적으로 지정해 주세요.');
  const matches = people.filter(r => byId(r, x.id));
  if (x.op === 'student.list') return list('마을 학생', matches.map(r => person(r) + ' · ' + r.total_points + 'P' + (r.is_active ? '' : ' · 비활성')));
  if (x.op === 'student.add') {
    if (people.length || !x.name || !Number.isSafeInteger(x.externalId) || !x.externalId) throw new ReviewError('이미 등록된 학생이거나 학원 명단의 학생 번호를 확인할 수 없어요.');
    return review('마을 학생 등록', [x.name, x.grade || '학년 미지정'], {}, { name:x.name, externalId:x.externalId, grade:x.grade || null });
  }
  if (x.op === 'points.add') {
    if (!x.names?.length || x.names.length > 100 || !x.delta || !Number.isInteger(x.delta) || Math.abs(x.delta)>10000) throw new ReviewError('학생과 적립할 포인트 수를 확인해 주세요.');
    const students = x.names.map(name => only(people.filter(s => s.name === name && s.is_active), name + ' 학생'));
    if (new Set(students.map(s => s.id)).size !== students.length) throw new ReviewError(stale);
    return review('마을 포인트 대기 등록', students.map(s => person(s) + ' · ' + x.delta + 'P'), { students }, { delta:x.delta });
  }
  if (['points.list','points.cancel','points.undo'].includes(x.op)) {
    if (!people.length) throw new ReviewError('학생을 확인해 주세요.');
    const undo = x.op === 'points.undo';
    const table = undo ? 'garden_point_logs' : 'garden_pending_points';
    const rows = (await many(db.from(table).select('id,student_id,points,reason').in('student_id',people.map(r=>r.id))
      .order(undo ? 'logged_at' : 'created_at', { ascending:false }).limit(500))).filter(r => byId(r,x.id));
    const lines = rows.map(r => short(r) + ' · ' + people.find(s => s.id === r.student_id)?.name + ' · ' + r.points + 'P · ' + clean(r.reason || '').slice(0,100));
    if (x.op === 'points.list' || !x.id) return list(undo ? '되돌릴 포인트의 #번호를 지정해 주세요.' : '수령 대기 포인트', lines);
    const row = only(rows,'포인트 기록');
    if (undo && /^(상점 구매|되돌리기):/.test(row.reason)) throw new ReviewError('상점 신청 취소에서 환불 여부를 확인해 주세요.');
    return review(undo ? '포인트 적립 되돌리기' : '수령 대기 취소', lines, { row, students: people.filter(s=>s.id===row.student_id) });
  }

  if (!x.name && !x.id) throw new ReviewError('마을 학생 이름이나 #번호를 알려 주세요.');
  const s = only(matches, '마을 학생');
  const snapshot = { students:[s] };
  const lines = [person(s)];
  if (x.op === 'student.enable' || x.op === 'student.disable') return review(x.op === 'student.enable' ? '마을 학생 활성화' : '마을 학생 비활성화', lines, snapshot);
  if (x.op === 'student.class' && x.className && x.className.length <= 50) return review('마을 학생 반 변경',[...lines,x.className],snapshot,{className:x.className});
  if (x.op === 'student.harvest' && s.total_points >= 380) return review('사과 수확', [...lines,s.total_points+'P → 130P · 사과 6개'], snapshot);
  if (x.op === 'student.harvest') throw new ReviewError('380P에 도달해야 수확할 수 있어요.');
  if (x.op === 'suggest.block' || x.op === 'suggest.unblock') {
    const blocks = await many(db.from('garden_suggestion_blocks').select('id,student_id,blocked_at,blocked_until').eq('branch_id',branch).eq('student_id',s.id));
    if (x.op === 'suggest.unblock') return review('건의함 제한 해제',lines,{...snapshot,row:only(blocks,'건의함 제한')});
    if (blocks.length) throw new ReviewError('기존 건의함 제한을 해제한 뒤 다시 요청해 주세요.');
    if (x.days !== null && (!x.days || !Number.isInteger(x.days) || x.days<1 || x.days>365)) throw new ReviewError('제한 기간을 1~365일 사이로 지정해 주세요.');
    return review('건의함 이용 제한',[...lines,x.days === null ? '영구 제한' : x.days + '일 제한'],snapshot,{days:x.days});
  }
  throw new ReviewError('해당 마을 업무의 대상을 확인해 주세요.');
}

function verify(condition: boolean): asserts condition {
  if (!condition) throw new ReviewError(verifyError);
}

// The mutation receipt is not enough to report success. Read the target rows
// through fresh no-store requests, also on a retry after a lost HTTP response.
async function readBack(db: SupabaseClient, cmd: Command, expected: Row) {
  const { input: x, branch } = cmd;
  const agree = (a: Row, b: Row) => Object.keys(b).every(k => a?.[k] === b[k]);
  const scoped = (table: string, cols: string) => db.from(table).select(cols).eq('branch_id',branch);
  const getStudent = async (id: string) => only(await many(scoped('garden_students',studentColumns).eq('id',id)), '학생');
  if (x.op === 'points.add') {
    const targets: Row[] = expected.pending;
    verify(targets.length === x.names?.length && targets.length > 0);
    const pending = await many(db.from('garden_pending_points').select('id,student_id,points').in('id',targets.map(t=>t.id)));
    const people = await many(scoped('garden_students','id,name').in('id',targets.map(t=>t.student_id)));
    verify(targets.every(t => t.points === x.delta && pending.some(r => agree(r,t)) && people.some(p=>p.id === t.student_id && x.names?.includes(p.name))));
    return people.map(s=>s.name).join(', ') + ' · 각 ' + x.delta + 'P 수령 대기 등록을 확인했어요.';
  }
  if (x.op === 'points.cancel') {
    verify(!(await many(db.from('garden_pending_points').select('id').eq('id',expected.id))).length);
    return '수령 대기 내역에서 취소된 것을 확인했어요.';
  }
  if (x.op.startsWith('student.') || x.op === 'points.undo') {
    const s = await getStudent(expected.id);
    verify(agree(s,expected));
    if (x.op === 'student.class') verify(s.class_name === x.className);
    if (x.op === 'student.add') verify(s.name === x.name && s.external_student_id === x.externalId);
    if (x.op === 'student.disable' || x.op === 'student.enable') verify(s.is_active === (x.op === 'student.enable'));
    if (x.op === 'student.harvest') return s.name + ' · 수확 후 사과 ' + s.apples_harvested + '개, ' + s.total_points + 'P를 확인했어요.';
    if (x.op === 'points.undo') return s.name + ' · 되돌린 뒤 ' + s.total_points + 'P를 확인했어요.';
    return person(s) + ' · 마을 학생 정보 저장을 확인했어요. (' + (s.is_active ? '활성' : '비활성') + ')';
  }
  if (x.op === 'alerts.read') {
    const rows = await many(scoped('garden_admin_alerts','id,status').in('id',expected.ids));
    verify(rows.length === expected.ids.length && rows.every(r=>r.status === 'read'));
    return '도감 알림 ' + rows.length + '건을 읽음으로 저장했어요.';
  }
  if (x.op === 'suggest.block' || x.op === 'suggest.unblock') {
    const rows = await many(scoped('garden_suggestion_blocks','id,student_id,blocked_at,blocked_until').eq('id',expected.id));
    if (x.op === 'suggest.unblock') { verify(!rows.length); return '건의함 제한 해제를 확인했어요.'; }
    const block = only(rows,'학생 제한');
    verify(agree(block,expected) && (x.days == null ? block.blocked_until == null :
      Date.parse(block.blocked_until) - Date.parse(block.blocked_at) === x.days * 86400000));
    return '건의함 이용 제한 등록을 확인했어요.';
  }
  if (x.op.startsWith('suggest.')) {
    const rows = await many(scoped('garden_suggestions','id,reply,status').eq('id',expected.id));
    if (x.op === 'suggest.delete') { verify(!rows.length); return '건의함에서 글이 삭제된 것을 확인했어요.'; }
    verify(agree(rows[0],expected) && (x.op !== 'suggest.reply' || rows[0].reply === x.reply?.trim()));
    return '건의글 ' + short(expected) + ' 변경 내용을 다시 확인했어요.';
  }
  if (['shop.always','shop.closed','shop.window'].includes(x.op)) {
    const setting = only(await many(scoped('shop_settings','mode,open_from,open_until')), '상점 설정');
    verify(agree(setting,expected) && setting.mode === x.op.slice(5));
    return '마을 상점 신청 기간 설정을 저장하고 확인했어요.';
  }
  const row = only(await many(scoped('shop_requests',shopColumns).eq('id',expected.id)), '상점 신청');
  const { balance, ...saved } = expected;
  const statuses: Record<string,string> = { 'shop.approve':'purchased', 'shop.cancel':'canceled', 'shop.ship':'shipping', 'shop.deliver':'delivered' };
  verify(agree(row,saved) && row.status === statuses[x.op]);
  if (x.op === 'shop.approve') {
    const logs = await many(db.from('garden_point_logs').select('points').eq('id',row.point_log_id).eq('student_id',row.student_id));
    verify(logs[0]?.points === -row.point_cost);
  }
  if (balance != null) verify((await getStudent(row.student_id)).total_points === balance);
  return shopLine(row) + (balance != null ? ' · 잔액 ' + balance + 'P' : '') + ' 저장을 확인했어요.';
}

export async function runSecretary(db: SupabaseClient, cmd: Command) {
  const { branch, requestId, input, owner } = cmd;
  if (cmd.confirmed) {
    if (!cmd.revision || !/^[a-f0-9]{64}$/.test(cmd.revision)) throw new ReviewError('확인 카드를 다시 열어 주세요.');
    const prior = await many(db.from('garden_secretary_receipts').select('revision,result').eq('request_id',requestId).eq('branch_id',branch));
    if (prior.length) {
      if (prior[0].revision !== cmd.revision || !prior[0].result) throw new ReviewError(stale);
      return { reply: await readBack(db,cmd,prior[0].result), verified:true };
    }
  }
  const next = await plan(db,cmd);
  if ('reply' in next) {
    if (cmd.confirmed) throw new ReviewError(stale);
    return next;
  }
  const { snapshot, args, title, lines } = next;
  const revision = createHash('sha256').update(JSON.stringify({branch,requestId,owner,input,snapshot,args},stable)).digest('hex');
  if (!cmd.confirmed) return { reply:'지점과 대상, 변경할 내용을 확인해 주세요.', review:{ title,lines,revision } };
  if (revision !== cmd.revision) throw new ReviewError(stale);
  const { data, error } = await db.rpc('garden_secretary_apply',{
    p_id:requestId, p_branch:branch, p_revision:revision, p_op:input.op, p_snapshot:snapshot, p_args:args,
  });
  if (error || !data) throw new ReviewError(error?.message === 'stale' ? stale : verifyError);
  return { reply:await readBack(db,cmd,data), verified:true };
}
