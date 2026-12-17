"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ShopRequest, ShopRequestStatus } from "@/lib/types";
import { parseGiftCardProduct } from "@/lib/shop-gift-cards";
import {
  approveShopRequestAction,
  advanceShopStatusAction,
  cancelShopRequestAction,
  deliverGiftCardAction,
} from "./actions";
import styles from "./admin-shop.module.css";

export type ShopRequestRow = ShopRequest & { student_balance: number | null };

type Kind = "all" | "gift" | "product";
type Stage = ShopRequestStatus | "payout";
type StatusFilter = Stage | "all";
type Run = (action: () => Promise<{ ok: boolean; message?: string }>, message: string) => void;

const stages: Record<StatusFilter, string> = {
  all: "전체",
  requested: "승인 대기",
  payout: "지급 대기",
  purchased: "구매 완료",
  shipping: "배송 중",
  delivered: "완료",
  canceled: "취소",
};

const filters = Object.keys(stages) as StatusFilter[];
const requestTime = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "2-digit", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function productHost(url: string) {
  try {
    const parsed = new URL(url);
    return ["https:", "http:"].includes(parsed.protocol) ? parsed.host : "";
  } catch {
    return "";
  }
}

function searchable(value: string) {
  return value.toLowerCase().replace(/[\s,]+/g, "");
}

function describeRequest(row: ShopRequestRow) {
  const gift = parseGiftCardProduct(row.product_url);
  const host = gift ? "" : productHost(row.product_url);
  const stage: Stage = gift && row.status === "purchased" ? "payout" : row.status;
  const aliases = gift?.brand.id === "google-play" ? "구글 플레이" :
    gift?.brand.id === "roblox" ? "로블록스 로블럭스" :
    gift?.brand.id === "cu" ? "씨유" : gift?.brand.id === "gs25" ? "지에스25" : "";
  const query = [
    row.student_name_snapshot, gift?.label, aliases, host, row.options, row.memo,
    row.estimated_price_won + "원", row.point_cost + "P",
  ].map((s) => searchable(s ?? "")).join(" ");
  return { row, gift, host, stage, query };
}

function showStage(stage: StatusFilter, kind: Kind) {
  if (kind === "gift") return stage !== "purchased" && stage !== "shipping";
  if (kind === "product") return stage !== "payout";
  return true;
}

export function ShopAdminClient({ initialRows }: { initialRows: ShopRequestRow[] }) {
  const router = useRouter();
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [kind, setKind] = useState<Kind>("all");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const items = useMemo(() => initialRows.map(describeRequest), [initialRows]);
  const { rows, counts } = useMemo(() => {
    const terms = search.trim().split(/\s+/).map(searchable);
    const matches = items.filter(({ gift, query }) =>
      (kind === "all" || (kind === "gift") === Boolean(gift)) &&
      terms.every((term) => query.includes(term)),
    );
    const counts: Record<StatusFilter, number> = {
      all: matches.length, requested: 0, payout: 0, purchased: 0, shipping: 0, delivered: 0, canceled: 0,
    };
    for (const item of matches) counts[item.stage]++;
    // 완료·취소보다 처리할 신청을 먼저, 같은 단계 안에서는 최신순을 유지한다.
    const rows = filter === "all"
      ? matches.sort((a, b) => filters.indexOf(a.stage) - filters.indexOf(b.stage))
      : matches.filter((item) => item.stage === filter);
    return { rows, counts };
  }, [items, search, kind, filter]);

  const run: Run = (action, message) => {
    setNotice(null);
    startTransition(async () => {
      try {
        const result = await action();
        setNotice({ ok: result.ok, text: result.ok ? message : result.message ?? "처리하지 못했어요." });
        router.refresh();
      } catch {
        setNotice({ ok: false, text: "처리 결과를 확인하지 못했어요. 새로고침 후 상태를 확인해 주세요." });
      }
    });
  };

  return (
    <section className={styles.requests} aria-label="신청 내역">
      <div className={styles.heading}>
        <h2>신청 내역</h2>
        <span>최근 신청 최대 300건 기준</span>
      </div>
      <div className={styles.toolbar}>
        <input type="search" value={search} aria-label="신청 검색"
          placeholder="학생 이름, 상품명, 금액 검색" onChange={(e) => setSearch(e.target.value)} />
        <select aria-label="상품 유형" value={kind} onChange={(e) => {
          const next = e.target.value as Kind;
          setKind(next);
          if (!showStage(filter, next)) setFilter("all");
        }}>
          <option value="all">모든 상품</option>
          <option value="gift">상품권</option>
          <option value="product">일반 상품</option>
        </select>
      </div>
      <div className={styles.stages} role="group" aria-label="처리 상태">
        {filters.filter((stage) => showStage(stage, kind)).map((stage) => (
          <button type="button" key={stage} aria-pressed={stage === filter}
            onClick={() => setFilter(stage)}>
            {stages[stage]} <strong>{counts[stage]}</strong>
          </button>
        ))}
      </div>

      {notice && (
        <div className={styles.toast} role={notice.ok ? "status" : "alert"} data-error={!notice.ok}>
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)}>닫기</button>
        </div>
      )}
      {rows.length ? (
        <ul className={styles.list} aria-busy={pending}>
          {rows.map((item) => (
            <RequestCard key={item.row.id + item.row.status} item={item} pending={pending} run={run} />
          ))}
        </ul>
      ) : (
        <div className={styles.empty}>
          <p>{initialRows.length ? "조건에 맞는 신청이 없어요." : "아직 신청 내역이 없어요."}</p>
          {(search || filter !== "all" || kind !== "all") && (
            <button type="button" className={styles.secondary}
              onClick={() => { setSearch(""); setKind("all"); setFilter("all"); }}>
              조건 초기화
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function RequestCard({ item, pending, run }: {
  item: ReturnType<typeof describeRequest>;
  pending: boolean;
  run: Run;
}) {
  const { row, stage, gift, host } = item;
  const [price, setPrice] = useState(String(row.point_cost));
  const [showCode, setShowCode] = useState(false);
  const [code, setCode] = useState("");
  const cost = gift?.pointCost ?? Number(price);
  const name = row.student_name_snapshot || "이름 미등록";
  const title = gift?.label ?? ((host || "일반 상품") + " · " + row.estimated_price_won.toLocaleString("ko-KR") + "원");
  const description = name + " · " + title;
  const validCost = Number.isSafeInteger(cost) && cost > 0;
  const lowBalance = row.student_balance !== null && validCost && cost > row.student_balance;
  const active = stage !== "canceled" && stage !== "delivered";
  const label = stage === "delivered" ? (gift ? "지급 완료" : "전달 완료") : stages[stage];

  function approve() {
    if (!validCost || lowBalance || !confirm(description + "\n" + cost + "P를 차감하고 승인할까요?")) return;
    run(() => approveShopRequestAction({ id: row.id, finalPointCost: cost }),
      name + " 학생의 신청을 승인하고 " + cost + "P를 차감했어요.");
  }

  function deliver(method: "code" | "direct") {
    const value = method === "code" ? code.trim() : undefined;
    if (method === "code" && !value) return;
    const question = value
      ? "입력한 코드를 이 학생의 신청 내역에 지급할까요?"
      : "이 학생에게 상품권을 직접 전달했나요? 전달 완료로 처리할까요?";
    if (!confirm(description + "\n" + question + "\n완료 후에는 포인트를 환불할 수 없어요.")) return;
    run(() => deliverGiftCardAction({ id: row.id, code: value }), description + " 지급을 완료했어요.");
  }

  function cancel() {
    const question = row.point_log_id && row.status !== "requested"
      ? "신청을 취소하고 " + row.point_cost + "P를 돌려줄까요?"
      : "이 신청을 취소할까요?";
    if (!confirm(description + "\n" + question)) return;
    run(() => cancelShopRequestAction({ id: row.id }), name + " 학생의 신청을 취소했어요.");
  }

  return (
    <li className={styles.card}>
      <div className={styles.who}>
        <div className={styles.identity}>
          <span className={styles.status} data-stage={stage}>{label}</span>
          <strong>{name}</strong>
        </div>
        <time dateTime={row.requested_at}>{requestTime.format(new Date(row.requested_at))} 신청</time>
      </div>

      <div className={styles.product}>
        {gift ? <strong>{gift.label}</strong> : host ? (
          <a href={row.product_url} target="_blank" rel="noopener noreferrer" title={row.product_url}>
            <span>{host}</span> 상품 보기 ↗
          </a>
        ) : <strong>상품 링크 확인 필요</strong>}
        {!gift && <p>예상 {row.estimated_price_won.toLocaleString("ko-KR")}원</p>}
        {row.options && <p>옵션 {row.options}</p>}
        {row.memo && <p>메모 {row.memo}</p>}
      </div>

      <div className={styles.points}>
        <strong>{row.point_cost.toLocaleString("ko-KR")}P</strong>
        <span>{row.student_balance === null ? "잔액 확인 불가" : "잔액 " + row.student_balance.toLocaleString("ko-KR") + "P"}</span>
      </div>

      {active && (
        <div className={styles.actions}>
          {stage === "requested" && (
            <>
              {!gift && (
                <label className={styles.cost}>최종
                  <input type="text" inputMode="numeric" value={price} maxLength={7}
                    aria-label={name + " 최종 차감 포인트"} disabled={pending}
                    onChange={(e) => setPrice(e.target.value.replace(/\D/g, ""))} />P
                </label>
              )}
              <button type="button" className={styles.primary} disabled={pending || !validCost || lowBalance}
                onClick={approve}>{lowBalance ? "잔액 부족" : "승인 · 차감"}</button>
            </>
          )}
          {stage === "payout" && (
            <>
              <button type="button" className={styles.primary} disabled={pending}
                aria-expanded={showCode} onClick={() => setShowCode(!showCode)}>
                {showCode ? "입력 닫기" : "코드 지급"}
              </button>
              {!showCode && (
                <button type="button" className={styles.secondary} disabled={pending}
                  onClick={() => deliver("direct")}>직접 전달 완료</button>
              )}
            </>
          )}
          {!gift && stage === "purchased" && (
            <button type="button" className={styles.primary} disabled={pending}
              onClick={() => run(() => advanceShopStatusAction({ id: row.id, status: "shipping" }), name + " 학생의 상품을 배송 중으로 바꿨어요.")}>
              배송 시작
            </button>
          )}
          {!gift && stage === "shipping" && (
            <button type="button" className={styles.primary} disabled={pending} onClick={() => {
              if (!confirm(description + "\n학생에게 상품을 전달했나요? 완료 후에는 포인트를 환불할 수 없어요.")) return;
              run(() => advanceShopStatusAction({ id: row.id, status: "delivered" }), name + " 학생에게 전달을 완료했어요.");
            }}>전달 완료</button>
          )}
          <button type="button" className={styles.cancel} disabled={pending} onClick={cancel}>신청 취소</button>
        </div>
      )}

      {stage === "payout" && showCode && (
        <div className={styles.codeEntry}>
          <label>상품권 코드
            <input type="text" value={code} onChange={(e) => setCode(e.target.value)}
              autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={200}
              disabled={pending} placeholder="구매한 상품권 코드를 입력하세요" />
          </label>
          <button type="button" className={styles.primary} disabled={pending || !code.trim()}
            onClick={() => deliver("code")}>{name} 학생에게 지급</button>
        </div>
      )}
    </li>
  );
}
