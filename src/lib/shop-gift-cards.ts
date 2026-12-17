// 기프트카드 신청 카탈로그. 기존 shop_requests 스키마를 그대로 사용한다.
// product_url의 gift-card: 식별자는 외부 링크가 아니며, 서버 화이트리스트로만 생성한다.
// 금액은 상점 신청 기준이며 실제 판매/재고는 원장이 구매 전 확인한다.
import { wonToPoints, type ShopRequestStatus } from "./types";

export const GIFT_CARD_BRANDS = [
  { id: "cu", label: "CU", category: "편의점", amounts: [3000, 5000], color: "#663399" },
  { id: "gs25", label: "GS25", category: "편의점", amounts: [3000, 5000], color: "#0076bb" },
  { id: "google-play", label: "Google Play", category: "디지털", amounts: [5000, 10000, 20000], color: "#25714d" },
  { id: "roblox", label: "Roblox", category: "디지털", amounts: [5000, 10000, 20000], color: "#333333" },
] as const;

export type GiftCardBrandId = (typeof GIFT_CARD_BRANDS)[number]["id"];

export function giftCardProduct(brandId: unknown, amount: unknown) {
  const brand = GIFT_CARD_BRANDS.find((b) => b.id === brandId);
  if (!brand || typeof amount !== "number" || !(brand.amounts as readonly number[]).includes(amount)) return null;
  return {
    brand,
    amount,
    label: `${brand.label} ${brand.category === "편의점" ? "상품권" : "기프트카드"} ${amount.toLocaleString("ko-KR")}원`,
    marker: `gift-card:${brand.id}:${amount}`,
    pointCost: wonToPoints(amount),
  };
}

export function parseGiftCardProduct(marker: string) {
  const match = /^gift-card:([a-z0-9-]+):(\d+)$/.exec(marker);
  return match ? giftCardProduct(match[1], Number(match[2])) : null;
}

export function giftCardStatusLabel(status: ShopRequestStatus): string {
  return ({ requested: "신청됨", purchased: "승인 완료", shipping: "지급 준비", delivered: "지급 완료", canceled: "취소됨" })[status];
}

// admin_note의 전용 접두사. 학생에게는 지급 완료된 본인 신청의 코드만 제공한다.
// 바코드 이미지형 쿠폰 등은 코드 없이 원장이 직접 전달할 수 있다.
const CODE_PREFIX = "gift-card-code:";
export function giftCardDeliveryNote(code: string): string | null {
  return code ? CODE_PREFIX + code : null;
}
export function giftCardDeliveryCode(row: { product_url: string; status: ShopRequestStatus; admin_note: string | null }): string | null {
  if (row.status !== "delivered" || !parseGiftCardProduct(row.product_url) || !row.admin_note?.startsWith(CODE_PREFIX)) return null;
  return row.admin_note.slice(CODE_PREFIX.length) || null;
}
