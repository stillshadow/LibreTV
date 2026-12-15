import { json } from '@/lib/screen-member';
import { hasPassword, readAccess, verified } from '@/lib/private-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const access = await readAccess();
    return json({
      version: process.env.APP_VERSION || 'dev',
      privateLibrary: true,
      onlineCinema: true,
      passwordRequired: hasPassword(access),
      verified: verified(req, access),
    });
  } catch { return json({error:'暂时无法检查站点访问权限'},503); }
}
