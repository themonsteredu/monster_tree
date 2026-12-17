"use client";

// /shop 학생 UI — 모바일 세로 최적화.
// 신청 폼(링크 + 옵션 + 예상가격 → 필요 포인트 환산) + 내 신청 내역(상태/취소).
// 관리자 테스트 모드(adminMode): 실제 저장 없이 입력 환산만 확인.

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  POINT_TO_WON,
  SHOP_STATUS_LABEL,
  kstShortDateTime,
  wonToPoints,
  type ShopOpenState,
  type ShopRequest,
  type ShopRequestStatus,
} from "@/lib/types";
import { submitShopRequestAction, cancelMyShopRequestAction } from "./actions";
import { GIFT_CARD_BRANDS, giftCardProduct, parseGiftCardProduct, giftCardDeliveryCode, giftCardStatusLabel, type GiftCardBrandId } from "@/lib/shop-gift-cards";

const STATUS_STYLE: Record<ShopRequestStatus, string> = {
  requested: "bg-amber-100 text-amber-800",
  purchased: "bg-blue-100 text-blue-700",
  shipping: "bg-indigo-100 text-indigo-700",
  delivered: "bg-emerald-100 text-emerald-700",
  canceled: "bg-gray-100 text-gray-500",
};

export function ShopClient({
  studentName,
  adminMode,
  balance,
  initialRequests,
  openInfo,
}: {
  studentName: string | null;
  adminMode: boolean;
  balance: number;
  initialRequests: ShopRequest[];
  openInfo: ShopOpenState;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<"product" | "gift">("product");
  const [giftBrand, setGiftBrand] = useState<GiftCardBrandId>("cu");
  const [url, setUrl] = useState("");
  const [options, setOptions] = useState("");
  const [memo, setMemo] = useState("");
  const [priceWon, setPriceWon] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const wonNum = Math.max(0, Math.trunc(Number(priceWon) || 0));
  const needPoints = wonToPoints(wonNum);
  const enough = needPoints > 0 && needPoints <= balance;
  const selectedGift = kind === "gift" ? giftCardProduct(giftBrand, wonNum) : null;
  const brand = GIFT_CARD_BRANDS.find((b) => b.id === giftBrand) ?? GIFT_CARD_BRANDS[0];

  const requests = initialRequests;
  const sortedByRecent = useMemo(
    () =>
      [...requests].sort(
        (a, b) =>
          new Date(b.requested_at).getTime() - new Date(a.requested_at).getTime(),
      ),
    [requests],
  );

  function resetForm() {
    setUrl("");
    setOptions("");
    setMemo("");
    setPriceWon("");
  }

  function handleSubmit() {
    setError(null);
    setDone(null);
    // 닫힘 상태 가드 — 테스트 모드는 통과(로컬 확인용), 실제 저장은 서버에서 재검증.
    if (!openInfo.open && !adminMode) {
      setError("지금은 상점이 닫혀 있어서 신청할 수 없어요.");
      return;
    }
    if (kind === "gift" && !selectedGift) {
      setError("상품권 금액을 선택해주세요.");
      return;
    }
    if (kind === "gift" && !adminMode && !enough) {
      setError("포인트가 부족해요. 포인트를 모은 뒤 신청해주세요.");
      return;
    }
    if (kind === "product" && !/^https?:\/\//i.test(url.trim())) {
      setError("사고 싶은 물건의 링크를 http:// 또는 https:// 로 넣어주세요.");
      return;
    }
    if (wonNum <= 0) {
      setError("예상 가격(원)을 입력해주세요.");
      return;
    }

    if (adminMode) {
      setDone(
        `테스트 모드 — 실제 신청은 저장되지 않아요. (예상 ${wonNum.toLocaleString()}원 = ${needPoints}P 차감 예정)`,
      );
      resetForm();
      return;
    }

    startTransition(async () => {
      const res = await submitShopRequestAction({
        productUrl: kind === "product" ? url.trim() : undefined,
        giftCardBrand: kind === "gift" ? giftBrand : undefined,
        options: kind === "product" ? options.trim() || undefined : undefined,
        memo: memo.trim() || undefined,
        estimatedPriceWon: wonNum,
      });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setDone("신청이 접수됐어요! 원장님이 확인 후 결제·전달해 주세요.");
      resetForm();
      router.refresh();
    });
  }

  function handleCancel(id: string) {
    if (adminMode) return;
    setError(null);
    setDone(null);
    startTransition(async () => {
      const res = await cancelMyShopRequestAction({ id });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      router.refresh();
    });
  }

  return (
    <main
      className="min-h-screen w-full"
      style={{
        background: "linear-gradient(180deg, #fff7ed 0%, #fffbeb 55%, #fefce8 100%)",
        fontFamily: "'Jua', 'Pretendard Variable', 'Pretendard', system-ui, sans-serif",
      }}
    >
      <div className="max-w-md mx-auto px-4 pt-6 pb-12">
        {adminMode && (
          <div className="mb-3 flex items-center gap-2 bg-amber-100 border border-amber-200 text-amber-800 rounded-xl px-3 py-2 text-sm">
            <span>🛠</span>
            <span className="font-bold">테스트 모드</span>
            <span className="text-xs ml-auto text-amber-700">신청 저장 안 됨</span>
          </div>
        )}

        {/* 헤더 */}
        <div className="flex items-center justify-between mb-4">
          <h1 className="text-2xl font-extrabold text-gray-900">🏪 상점</h1>
          <div className="bg-white/80 rounded-full px-3 py-1.5 text-sm font-bold flex items-center gap-1.5 border border-amber-200">
            {studentName && <span className="text-gray-700">{studentName}</span>}
            <span className="text-amber-600">🍎 {balance.toLocaleString()}P</span>
          </div>
        </div>

        <p className="text-sm text-gray-600 mb-4 leading-relaxed">
          모은 사과 포인트로 갖고 싶은 물건을 신청해요. 원장님이 대신 결제해서
          상품이나 상품권을 전달해 줘요. <b className="text-amber-700">1P = {POINT_TO_WON}원</b>
        </p>

        {/* 오픈 기간 안내 — 닫힘 배너 / 마감 임박 칩 */}
        {!openInfo.open ? (
          <div className="mb-5 bg-white rounded-2xl border-2 border-dashed border-gray-300 p-5 text-center">
            <div className="text-3xl mb-1.5">🔒</div>
            <p className="text-sm font-bold text-gray-700 mb-1">
              지금은 상점이 닫혀 있어요
            </p>
            <p className="text-xs text-gray-500 leading-relaxed">
              {openInfo.reason === "before" && openInfo.from
                ? `${kstShortDateTime(openInfo.from)}에 열려요!${openInfo.until ? ` (${kstShortDateTime(openInfo.until)}까지)` : ""}`
                : "다음 오픈 소식을 기다려주세요!"}
            </p>
          </div>
        ) : (
          openInfo.reason === "window" &&
          openInfo.until && (
            <div className="mb-4 flex items-center gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-3 py-2 text-sm">
              <span>⏰</span>
              <span className="font-bold">
                {kstShortDateTime(openInfo.until)}까지 신청할 수 있어요!
              </span>
            </div>
          )
        )}

        {/* 신청 폼 — 닫힘 상태에서는 숨김 (테스트 모드는 로컬 확인용으로 유지) */}
        {(openInfo.open || adminMode) && (
        <div className="bg-white rounded-2xl border border-amber-100 shadow-sm p-4 mb-5">
          <div className="grid grid-cols-2 gap-2 mb-4" role="group" aria-label="신청 종류">
            {([{id: "product", label: "일반 상품"}, {id: "gift", label: "상품권 · 기프트카드"}] as const).map((tab) => (
              <button key={tab.id} type="button" aria-pressed={kind === tab.id} disabled={pending} onClick={() => { setKind(tab.id); resetForm(); setError(null); setDone(null); }} className={`rounded-xl py-2.5 px-2 text-sm font-bold border ${kind === tab.id ? "bg-amber-500 border-amber-500 text-white" : "bg-white border-gray-200 text-gray-600"}`}>{tab.label}</button>
            ))}
          </div>
          {kind === "gift" ? (
            <div className="mb-3">
              <p className="text-xs font-bold text-gray-500 mb-2">상품권 종류</p>
              <div className="grid grid-cols-2 gap-2 mb-4">
                {GIFT_CARD_BRANDS.map((b) => (
                  <button key={b.id} type="button" aria-pressed={giftBrand === b.id} disabled={pending} onClick={() => { setGiftBrand(b.id); setPriceWon(""); setError(null); }} className={`text-left rounded-xl border-2 p-3 transition ${giftBrand === b.id ? "border-amber-500 bg-amber-50" : "border-gray-200 bg-white"}`}>
                    <div className="flex items-center justify-between mb-2"><span className="rounded-md px-2 py-1 text-white font-bold text-sm" style={{ background: b.color }}>{b.label}</span>{giftBrand === b.id && <span aria-hidden="true" className="text-amber-600 font-bold">✓</span>}</div>
                    <span className="text-xs text-gray-600">{b.category === "편의점" ? "편의점 상품권" : "기프트카드"}</span>
                  </button>
                ))}
              </div>
              <p className="text-xs font-bold text-gray-500 mb-2">교환 금액</p>
              <div className={`grid gap-2 ${brand.amounts.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
                {brand.amounts.map((amount) => (
                  <button key={amount} type="button" aria-pressed={wonNum === amount} disabled={pending} onClick={() => { setPriceWon(String(amount)); setError(null); }} className={`rounded-xl border-2 px-1 py-3 text-center ${wonNum === amount ? "border-amber-500 bg-amber-50" : "border-gray-200"}`}>
                    <span className="block text-sm min-[360px]:text-base font-bold text-gray-900">{amount.toLocaleString("ko-KR")}원</span>
                    <span className="text-sm text-amber-700 font-bold">{wonToPoints(amount)}P</span>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-gray-500">원장님이 구매 가능한 상품권을 확인한 뒤 지급해요.</p>
            </div>
          ) : (<>
          <label className="block text-xs font-bold text-gray-500 mb-1">
            사고 싶은 물건 링크
          </label>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://..."
            className="w-full mb-3 px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:border-amber-400"
          />

          <label className="block text-xs font-bold text-gray-500 mb-1">
            옵션 (색상·사이즈 등, 선택)
          </label>
          <input
            value={options}
            onChange={(e) => setOptions(e.target.value)}
            placeholder="예: 파란색 / M 사이즈"
            className="w-full mb-3 px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:border-amber-400"
          />

          <label className="block text-xs font-bold text-gray-500 mb-1">
            예상 가격 (원, 배송비 포함)
          </label>
          <input
            value={priceWon}
            onChange={(e) => setPriceWon(e.target.value.replace(/[^0-9]/g, ""))}
            inputMode="numeric"
            placeholder="예: 12000"
            className="w-full mb-2 px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:border-amber-400"
          />
          </>)}
          {wonNum > 0 && (
            <p
              className={`text-sm mb-3 font-semibold ${enough ? "text-amber-700" : "text-rose-600"}`}
            >
              필요 포인트: {needPoints}P{" "}
              {enough ? (
                <span className="text-gray-400 font-normal">
                  (잔액 {balance}P)
                </span>
              ) : (
                <span>· 포인트가 부족해요 (잔액 {balance}P)</span>
              )}
            </p>
          )}

          <label className="block text-xs font-bold text-gray-500 mb-1">
            메모 (선택)
          </label>
          <textarea
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            rows={2}
            placeholder="원장님께 남길 말"
            className="w-full mb-3 px-3 py-2 rounded-lg border border-gray-200 text-sm resize-none focus:outline-none focus:border-amber-400"
          />

          {error && (
            <p className="text-sm text-rose-600 mb-2 font-semibold">{error}</p>
          )}
          {done && (
            <p className="text-sm text-emerald-700 mb-2 font-semibold">{done}</p>
          )}

          <button
            type="button"
            onClick={handleSubmit}
            disabled={pending || (kind === "gift" && (!selectedGift || (!adminMode && !enough)))}
            className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-600 active:scale-[0.99] text-white font-extrabold text-base transition disabled:opacity-60"
          >
            {pending ? "신청 중…" : "신청하기"}
          </button>
          <p className="text-[11px] text-gray-400 mt-2 leading-relaxed">
            신청해도 바로 차감되지 않아요. 원장님이 승인할 때 포인트가 빠져요.
          </p>
        </div>
        )}

        {/* 내 신청 내역 */}
        <h2 className="text-base font-bold text-gray-800 mb-2">내 신청 내역</h2>
        {sortedByRecent.length === 0 ? (
          <div className="bg-white/70 rounded-xl border border-amber-100 p-8 text-center text-sm text-gray-400">
            아직 신청한 물건이 없어요.
          </div>
        ) : (
          <ul className="space-y-2">
            {sortedByRecent.map((r) => (
              <li
                key={r.id}
                className="bg-white rounded-xl border border-gray-100 p-3 shadow-sm"
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-bold ${STATUS_STYLE[r.status]}`}
                  >
                    {parseGiftCardProduct(r.product_url) ? giftCardStatusLabel(r.status) : SHOP_STATUS_LABEL[r.status]}
                  </span>
                  <span className="text-sm font-bold text-amber-700">
                    {r.point_cost}P
                  </span>
                </div>
                {parseGiftCardProduct(r.product_url) ? (
                  <div className="text-sm font-bold text-gray-900">{parseGiftCardProduct(r.product_url)?.label}</div>
                ) : (
                  <a href={r.product_url} target="_blank" rel="noopener noreferrer" className="block text-sm text-blue-600 underline break-all">{r.product_url}</a>
                )}
                {giftCardDeliveryCode(r) && (
                  <div className="mt-2 p-3 rounded-lg border border-emerald-200 bg-emerald-50">
                    <p className="text-xs font-semibold text-emerald-800 mb-1">내 상품권 코드 · 다른 사람과 공유하지 마세요</p>
                    <p className="font-mono text-sm font-bold break-all select-all">{giftCardDeliveryCode(r)}</p>
                  </div>
                )}
                {parseGiftCardProduct(r.product_url) && r.status === "delivered" && !giftCardDeliveryCode(r) && (
                  <p className="mt-1 text-xs font-medium text-emerald-700">원장님이 직접 전달했어요.</p>
                )}
                {r.options && (
                  <p className="text-xs text-gray-500 mt-1">옵션: {r.options}</p>
                )}
                <p className="text-[11px] text-gray-400 mt-1">
                  {new Date(r.requested_at).toLocaleDateString("ko-KR")} 신청 · 예상{" "}
                  {r.estimated_price_won.toLocaleString()}원
                </p>
                {!adminMode && r.status === "requested" && (
                  <button
                    onClick={() => handleCancel(r.id)}
                    disabled={pending}
                    className="mt-2 text-xs text-gray-500 hover:text-rose-600 underline disabled:opacity-50"
                  >
                    신청 취소
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
