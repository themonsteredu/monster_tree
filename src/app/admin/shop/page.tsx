// /admin/shop — 상점 신청 관리 (원장 전용).
// 지점의 최근 신청 최대 300건을 SSR 로 가져와 학생 잔액과 함께 표시. 승인/상태변경/취소는 ShopAdminClient.

import Link from "next/link";
import { isAdminAuthenticated } from "../auth";
import { LoginForm } from "../LoginForm";
import { AdminHeader } from "../AdminHeader";
import { getAdminBranchId } from "@/lib/branch";
import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { loadShopSettings } from "@/lib/shop-settings";
import type { ShopRequest } from "@/lib/types";
import { ShopAdminClient, type ShopRequestRow } from "./ShopAdminClient";
import { ShopSettingsCard } from "./ShopSettingsCard";
import styles from "./admin-shop.module.css";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function ShopAdminPage(
  props: {
    searchParams: Promise<{ key?: string; branch?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  if (!(await isAdminAuthenticated(searchParams.key))) {
    return <LoginForm initialKey={searchParams.key ?? ""} />;
  }

  const branchId = (await getAdminBranchId()) ?? searchParams.branch?.trim() ?? null;

  const sb = createSupabaseServiceClient();
  let query = sb
    .from("shop_requests")
    .select(
      "id, student_id, branch_id, student_name_snapshot, product_url, options, memo, estimated_price_won, point_cost, status, point_log_id, admin_note, requested_at, approved_at, updated_at",
    )
    .order("requested_at", { ascending: false })
    .limit(300);
  if (branchId) query = query.eq("branch_id", branchId);

  const { data, error } = await query;
  const requests = (data ?? []) as ShopRequest[];

  // 학생 잔액은 임베드 조인 대신 별도 조회 (to-one 임베드 타입 모호성 회피).
  const studentIds = Array.from(new Set(requests.map((r) => r.student_id)));
  const balanceById = new Map<string, number>();
  if (studentIds.length > 0) {
    const { data: studs } = await sb
      .from("garden_students")
      .select("id, total_points")
      .in("id", studentIds);
    for (const s of (studs ?? []) as Array<{ id: string; total_points: number }>) {
      balanceById.set(s.id, s.total_points ?? 0);
    }
  }

  const rows: ShopRequestRow[] = requests.map((r) => ({
    ...r,
    // 실제 상품권 코드는 학생 본인 지급 내역에만 노출한다.
    admin_note: null,
    student_balance: balanceById.get(r.student_id) ?? null,
  }));

  const shopSettings = await loadShopSettings(branchId);

  return (
    <main className={styles.page}>
      <AdminHeader current="shop" title="상점 신청 관리" />
      <div className={styles.shell}>
        <div className={styles.topline}>
          <ShopSettingsCard key={branchId ?? "all"} initialSettings={shopSettings} />
          <Link className={styles.previewLink} href={branchId ? "/admin/shop-preview?branch=" + encodeURIComponent(branchId) : "/admin/shop-preview"}>
            학생 화면 미리보기
          </Link>
        </div>
        {error ? (
          <p role="alert" className={styles.error}>신청 내역을 불러오지 못했어요. 새로고침해 주세요.</p>
        ) : (
          <ShopAdminClient key={branchId ?? "all"} initialRows={rows} />
        )}
      </div>
    </main>
  );
}
