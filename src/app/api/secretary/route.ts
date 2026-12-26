import { createHmac, timingSafeEqual } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { isAdminAuthenticated } from '@/app/admin/auth';
import { getAdminBranchId } from '@/lib/branch';
import { createSupabaseServiceClient } from '@/lib/supabase/server';
import { runSecretary, ReviewError, type Command } from '@/lib/secretary-operations';

export const runtime = 'nodejs';
const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control':'private, no-store' } });

export async function POST(req: Request) {
  const key = process.env.JWT_SECRET;
  const signature = req.headers.get('x-tree-signature') || '';
  const deny = () => answer({reply:'몬스터마을 관리자에 로그인하고 같은 지점을 선택해 주세요.'},403);
  if (!key || !process.env.SUPABASE_SERVICE_ROLE_KEY || !/^[a-f0-9]{64}$/.test(signature) ||
      !req.headers.get('content-type')?.startsWith('application/json') || Number(req.headers.get('content-length')) > 20000) return deny();
  const raw = await req.text();
  if (raw.length > 20000 || !timingSafeEqual(Buffer.from(signature,'hex'),createHmac('sha256',key).update('tree-secretary-v1\n' + raw).digest())) return deny();
  try {
    const cmd = JSON.parse(raw) as Command;
    if (!Number.isFinite(cmd.at) || Math.abs(Date.now()-cmd.at)>60000 || !cmd.owner ||
        !/^br_[\w-]{1,64}$/.test(cmd.branch) || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(cmd.requestId) ||
        typeof cmd.input?.op !== 'string' || (cmd.confirmed != null && cmd.confirmed !== true) ||
        !await isAdminAuthenticated() || await getAdminBranchId() !== cmd.branch) return deny();
    const result = await runSecretary(createSupabaseServiceClient(),cmd);
    if ('verified' in result && result.verified) {
      revalidatePath('/admin','layout');
      revalidatePath('/shop');
      revalidatePath('/me','layout');
      revalidatePath('/');
    }
    return answer(result);
  } catch (err) {
    if (err instanceof ReviewError) return answer({reply:err.message},409);
    return answer({reply:'몬스터마을 결과를 확인하지 못했어요. 같은 요청으로 다시 확인해 주세요.'},503);
  }
}
