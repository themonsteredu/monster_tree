// /admin/shop-preview — 학생이 보는 상점 화면을 관리자가 그대로 테스트.
// 학생 컴포넌트 ShopClient 를 adminMode 로 재사용 (신청 저장 없음, 잔액과 내역은 로컬 미리보기).
// 상단에 '학생 미리보기' 바 + '관리 페이지 →' 점프 링크.

import { isAdminAuthenticated } from "../auth";
import { LoginForm } from "../LoginForm";
import { getAdminBranchId } from "@/lib/branch";
import { loadShopOpenState } from "@/lib/shop-settings";
import { ShopClient } from "../../shop/ShopClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function AdminShopPreviewPage(
  props: {
    searchParams: Promise<{ key?: string; branch?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  if (!(await isAdminAuthenticated(searchParams.key))) {
    return <LoginForm initialKey={searchParams.key ?? ""} />;
  }

  const branchId = (await getAdminBranchId()) ?? searchParams.branch?.trim() ?? null;
  const openInfo = await loadShopOpenState(branchId);
  const adminLink = branchId
    ? `/admin/shop?branch=${encodeURIComponent(branchId)}`
    : "/admin/shop";

  return (
    <ShopClient
      studentName={null}
      adminMode
      adminLink={adminLink}
      balance={0}
      initialRequests={[]}
      openInfo={openInfo}
    />
  );
}
