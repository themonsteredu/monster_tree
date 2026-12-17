"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  POINT_TO_WON, SHOP_STATUS_LABEL, kstShortDateTime, wonToPoints,
  type ShopOpenState, type ShopRequest,
} from "@/lib/types";
import {
  GIFT_CARD_BRANDS, giftCardProduct, giftCardDeliveryCode,
  giftCardStatusLabel, parseGiftCardProduct, type GiftCardBrandId,
} from "@/lib/shop-gift-cards";
import { submitShopRequestAction, cancelMyShopRequestAction } from "./actions";
import s from "./shop.module.css";

const format = (n: number) => n.toLocaleString("ko-KR");
const brandNames: Record<GiftCardBrandId, string> = {
  cu: "CU 편의점", gs25: "GS25 편의점", "google-play": "구글 플레이", roblox: "로블록스",
};
const historyDate = new Intl.DateTimeFormat("ko-KR", {
  year: "numeric", month: "numeric", day: "numeric", timeZone: "Asia/Seoul",
});

function productHost(url: string) {
  try {
    const parsed = new URL(url);
    return /^https?:$/.test(parsed.protocol) ? parsed.hostname.replace(/^www\./i, "") : "";
  } catch {
    return "";
  }
}

function GiftCode({ code }: { code: string }) {
  const [visible, setVisible] = useState(false);
  const [copy, setCopy] = useState("");
  if (!visible) {
    return <button className={s.reveal} onClick={() => setVisible(true)}>코드 보기</button>;
  }
  return (
    <div className={s.code}>
      <code>{code}</code>
      <div>
        <button className={s.reveal} onClick={async () => {
          try {
            await navigator.clipboard.writeText(code);
            setCopy("복사했어요.");
          } catch {
            setCopy("코드를 길게 눌러 복사해 주세요.");
          }
        }}>코드 복사</button>
        <button className={s.quiet} onClick={() => { setVisible(false); setCopy(""); }}>숨기기</button>
        <span role="status">{copy}</span>
      </div>
    </div>
  );
}

function History({ rows, pending, cancel, status }: {
  rows: ShopRequest[];
  pending: boolean;
  cancel: (id: string) => void;
  status: string;
}) {
  const [limit, setLimit] = useState(5);
  return (
    <section id="my-requests" className={s.history} tabIndex={-1} aria-labelledby="request-title">
      <h2 id="request-title">내 신청 내역</h2>
      {status && <p className={s.historyNotice} role="status">{status}</p>}
      {!rows.length ? <p className={s.empty}>아직 신청한 상품이 없어요.</p> : (
        <ul>
          {rows.slice(0, limit).map((row) => {
            const gift = parseGiftCardProduct(row.product_url);
            const code = giftCardDeliveryCode(row);
            const host = gift ? "" : productHost(row.product_url);
            return (
              <li key={row.id}>
                <div className={s.summaryLine}>
                  <span data-status={row.status} className={s.badge}>
                    {gift ? giftCardStatusLabel(row.status) : SHOP_STATUS_LABEL[row.status]}
                  </span>
                  <time dateTime={row.requested_at}>{historyDate.format(new Date(row.requested_at))}</time>
                </div>
                <div className={s.orderLine}>
                  {gift ? <strong>{gift.label}</strong> : host ? (
                    <a href={row.product_url} target="_blank" rel="noopener noreferrer">{host} ↗</a>
                  ) : <strong>일반 상품</strong>}
                  <b>{format(row.point_cost)}P</b>
                </div>
                {!gift && <p>예상 금액 {format(row.estimated_price_won)}원{row.options && " · " + row.options}</p>}
                {row.memo && <p>메모 · {row.memo}</p>}
                {row.status === "requested" && (
                  <button className={s.quiet} disabled={pending} onClick={() => {
                    if (confirm((gift?.label || host || "일반 상품") + " 신청을 취소할까요?")) cancel(row.id);
                  }}>신청 취소</button>
                )}
                {code ? <GiftCode code={code} /> : gift && row.status === "delivered" && <p>원장님이 직접 전달했어요.</p>}
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > limit && <button className={s.more} onClick={() => setLimit(limit + 10)}>내역 더 보기</button>}
    </section>
  );
}

type ShopProps = {
  studentName: string | null;
  adminMode: boolean;
  balance: number;
  initialRequests: ShopRequest[];
  openInfo: ShopOpenState;
  adminLink?: string;
};

export function ShopClient({ studentName, adminMode, balance, initialRequests, openInfo, adminLink }: ShopProps) {
  const router = useRouter();
  const [kind, setKind] = useState<"product" | "gift">("gift");
  const [giftBrand, setGiftBrand] = useState<GiftCardBrandId>("cu");
  const [amount, setAmount] = useState(0);
  const [url, setUrl] = useState("");
  const [options, setOptions] = useState("");
  const [memos, setMemos] = useState({ gift: "", product: "" });
  const [price, setPrice] = useState("");
  const [memoOpen, setMemoOpen] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [historyStatus, setHistoryStatus] = useState("");
  const [pending, startTransition] = useTransition();
  const [previewRows, setPreviewRows] = useState<ShopRequest[]>([]);
  const isGift = kind === "gift";
  const points = adminMode ? 250 : balance;
  const won = isGift ? amount : Number(price);
  const cost = wonToPoints(won);
  const shortfall = cost - points;
  const selected = giftCardProduct(giftBrand, amount);
  const brand = GIFT_CARD_BRANDS.find((b) => b.id === giftBrand) ?? GIFT_CARD_BRANDS[0];
  const canShop = openInfo.open || adminMode;
  const memo = memos[kind];
  const rows = adminMode ? previewRows : initialRequests;
  function clearNotice() {
    setError("");
    setDone("");
  }

  function submit() {
    if (pending || !canShop) return;
    clearNotice();
    setHistoryStatus("");
    if (isGift && !selected) return setError("상품권 금액을 선택해 주세요.");
    if (isGift && !adminMode && shortfall > 0) return setError("포인트가 부족해요.");
    if (!isGift && !productHost(url.trim())) return setError("http:// 또는 https://로 시작하는 상품 링크를 입력해 주세요.");
    if (!cost || won > 100_000_000) return setError("예상 가격을 확인해 주세요.");

    const submitted = () => {
      setDone((adminMode ? "연습 신청 완료 · " : "신청 완료 · ") + (isGift ? selected?.label : productHost(url)) + " (" + format(cost) + "P)");
      if (isGift) setAmount(0);
      else { setUrl(""); setOptions(""); setPrice(""); }
      setMemos((old) => ({ ...old, [kind]: "" }));
      setMemoOpen(false);
    };
    if (adminMode) {
      // 미리보기 내역은 이 화면의 메모리에만 보관한다.
      const now = new Date().toISOString();
      const row: ShopRequest = {
        id: now, student_id: "", branch_id: "", student_name_snapshot: "",
        product_url: isGift && selected ? selected.marker : url.trim(),
        memo: memo.trim() || null, options: isGift ? null : options.trim() || null,
        estimated_price_won: won, point_cost: cost, status: "requested",
        point_log_id: null, admin_note: null, requested_at: now, approved_at: null, updated_at: now,
      };
      setPreviewRows((old) => [row, ...old]);
      submitted();
      return;
    }
    startTransition(async () => {
      try {
        const res = await submitShopRequestAction({
          productUrl: isGift ? undefined : url.trim(),
          giftCardBrand: isGift ? giftBrand : undefined,
          options: isGift ? undefined : options.trim() || undefined,
          memo: memo.trim() || undefined,
          estimatedPriceWon: won,
        });
        if (!res.ok) return setError(res.message);
        submitted();
        router.refresh();
      } catch {
        setError("신청 결과를 확인하지 못했어요. 새로고침 후 내역을 확인해 주세요.");
      }
    });
  }

  function cancel(id: string) {
    clearNotice();
    setHistoryStatus("");
    if (adminMode) {
      setPreviewRows((old) => old.map((row) => row.id === id ? { ...row, status: "canceled" } : row));
      return;
    }
    startTransition(async () => {
      try {
        const res = await cancelMyShopRequestAction({ id });
        setHistoryStatus(res.ok ? "신청을 취소했어요." : res.message);
        router.refresh();
      } catch {
        setHistoryStatus("취소 결과를 확인하지 못했어요. 새로고침 후 확인해 주세요.");
      }
    });
  }

  return (
    <main className={s.shop}>
      <div className={s.shell}>
        {adminMode && <div className={s.preview}>
          <span>학생 미리보기 · 실제 저장 안 됨</span>
          <Link href={adminLink || "/admin/shop"}>상점 관리 →</Link>
        </div>}
        <header className={s.header}>
          <Link className={s.back} aria-label="몬스터 마을로 돌아가기" href={adminMode ? "/admin/village-preview" : "/me/village"} />
          <h1>몬스터 상점</h1>
          <a className={s.historyLink} href="#my-requests">내 신청 내역 <span aria-hidden="true">↓</span></a>
        </header>
        <div className={s.layout}>
          <section className={s.wallet} aria-label="보유 포인트">
            <div>
              <p>{adminMode ? "연습용" : studentName ? studentName + "님의" : "내"} 사과 포인트</p>
              <strong>{format(points)}<span>P</span></strong>
            </div>
            <div aria-hidden="true" className={s.orchard}><i /><i /><i /></div>
          </section>
          <section aria-label="상품 신청" className={s.picker}>
            {!openInfo.open && <div className={s.closed}>
              <h2>지금은 상점이 닫혀 있어요</h2>
              {openInfo.reason === "before" && openInfo.from && <p>{kstShortDateTime(openInfo.from)}에 다시 열려요.</p>}
              {!adminMode && <p>신청 내역과 지급받은 코드는 아래에서 확인할 수 있어요.</p>}
            </div>}
            {canShop && <>
              <div className={s.tabs} role="group" aria-label="신청 종류">
                {(["gift", "product"] as const).map((id) => (
                  <button key={id} aria-pressed={kind === id} disabled={pending} onClick={() => {
                    if (kind !== id) { setKind(id); setMemoOpen(Boolean(memos[id])); clearNotice(); }
                  }}>{id === "gift" ? "상품권 · 기프트카드" : "일반 상품"}</button>
                ))}
              </div>
              {openInfo.open && openInfo.reason === "window" && openInfo.until &&
                <p className={s.deadline}>{kstShortDateTime(openInfo.until)}까지 신청할 수 있어요.</p>}
              {isGift ? <>
                <h2>브랜드 선택</h2>
                <div className={s.brands} role="group" aria-label="브랜드 선택">
                  {GIFT_CARD_BRANDS.map((b) => (
                    <button key={b.id} data-brand={b.id} disabled={pending}
                      aria-label={b.category === "편의점" ? brandNames[b.id] + " 상품권" : b.label + " " + brandNames[b.id]}
                      aria-pressed={giftBrand === b.id} onClick={() => {
                        if (b.id === giftBrand) return;
                        setGiftBrand(b.id);
                        setAmount(0);
                        clearNotice();
                      }}>
                      <span className={s.ribbon} aria-hidden="true" />
                      <span className={s.brandText}>{b.id === "gs25" ? <>GS<em>25</em></> : b.label}</span>
                      <span className={s.sub}>{b.category === "편의점" ? "편의점 상품권" : brandNames[b.id]}</span>
                      {giftBrand === b.id && <span className={s.tick} aria-hidden="true" />}
                    </button>
                  ))}
                </div>
                <h2>교환 금액</h2>
                <div className={s.amounts} role="group" aria-label="교환 금액">
                  {brand.amounts.map((value) => (
                    <button key={value} aria-pressed={amount === value} disabled={pending}
                      onClick={() => { setAmount(value); clearNotice(); }}>
                      <strong>{format(value)}원</strong>
                      <span>{format(wonToPoints(value))}P</span>
                    </button>
                  ))}
                </div>
              </> : (
                <div className={s.fields}>
                  <label>상품 링크
                    <input type="url" inputMode="url" placeholder="https://" value={url} maxLength={1000}
                      onChange={(e) => { setUrl(e.target.value); clearNotice(); }} disabled={pending} />
                  </label>
                  <label>예상 가격 <span>배송비 포함</span>
                    <input inputMode="numeric" placeholder="원 단위로 입력" value={price}
                      onChange={(e) => { setPrice(e.target.value.replace(/\D/g, "")); clearNotice(); }} disabled={pending} />
                  </label>
                  <label>옵션 <span>선택</span>
                    <input placeholder="예) 파란색, M 사이즈" maxLength={300} disabled={pending}
                      value={options} onChange={(e) => { setOptions(e.target.value); clearNotice(); }} />
                  </label>
                </div>
              )}
              <details className={s.memo} open={memoOpen} onToggle={(e) => setMemoOpen(e.currentTarget.open)}>
                <summary>원장님께 메모 남기기 <span>{memo.trim() ? "작성됨" : "선택"}</span></summary>
                <textarea aria-label="원장님께 남길 메모" placeholder="요청사항을 적어 주세요." rows={2}
                  maxLength={500} value={memo} disabled={pending}
                  onChange={(e) => { setMemos({ ...memos, [kind]: e.target.value }); clearNotice(); }} />
              </details>
            </>}
          </section>
          {canShop && <section className={s.checkout} aria-label="신청 확인">
            <div className={s.receiptTitle}>신청 정보</div>
            <div className={s.summaryLine}>
              <h2>{isGift ? brand.label : "일반 상품"}</h2>
              <span>{cost > 0 ? format(won) + "원" : "1P = " + format(POINT_TO_WON) + "원"}</span>
            </div>
            <div className={s.calculation}>
              <div className={s.summaryLine}><span>보유 포인트</span><b>{format(points)}P</b></div>
              <div className={s.summaryLine}><span>필요 포인트</span><b>{cost ? format(cost) + "P" : "—"}</b></div>
            </div>
            {cost > 0 && <div className={s.summaryLine} aria-live="polite">
              {shortfall > 0 ? <strong className={s.danger}>{format(shortfall)}P가 부족해요</strong>
                : <><span>승인 후 잔액</span><strong>{format(points - cost)}P</strong></>}
            </div>}
            {error && <p className={s.danger} role="alert">{error}</p>}
            {done && <a href="#my-requests" className={s.success} role="status">{done} ↓</a>}
            <button className={s.submit} disabled={pending || (isGift && (!selected || (!adminMode && shortfall > 0)))}
              onClick={submit}>
              {pending ? "처리 중…" : isGift && !selected ? "금액을 선택해 주세요" :
                isGift && shortfall > 0 && !adminMode ? "포인트 부족" :
                  (cost ? format(cost) + "P로 " : "") + (adminMode ? "신청 연습하기" : "신청하기")}
            </button>
            <p className={s.hint}>{adminMode ? "연습용 포인트는 실제로 차감되지 않아요." :
              "원장님이 승인할 때 포인트가 차감돼요."}</p>
          </section>}
        </div>
        <History rows={rows} pending={pending} cancel={cancel} status={historyStatus} />
      </div>
    </main>
  );
}
