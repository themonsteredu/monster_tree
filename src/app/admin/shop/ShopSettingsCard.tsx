"use client";

// /admin/shop 상단 — 상점 오픈 기간 설정 + 오픈 공지 푸시 카드.
// 모드(항상/기간/닫기) 선택 → 저장, 현재 상태 뱃지, "🔔 오픈 공지 보내기".

import { useEffect, useState, useTransition } from "react";
import styles from "./admin-shop.module.css";
import { useRouter } from "next/navigation";
import {
  kstShortDateTime,
  shopOpenState,
  type ShopOpenMode,
  type ShopSettings,
} from "@/lib/types";
import { saveShopSettingsAction, sendShopOpenPushAction } from "./actions";

// timestamptz ISO → datetime-local 입력값 (KST 기준 "yyyy-MM-ddTHH:mm").
function isoToKstLocal(iso: string | null): string {
  if (!iso) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}`;
}

const MODE_OPTIONS: Array<{ value: ShopOpenMode; label: string }> = [
  { value: "always", label: "항상 열림" },
  { value: "window", label: "기간 설정" },
  { value: "closed", label: "닫기" },
];

export function ShopSettingsCard({
  initialSettings,
}: {
  initialSettings: ShopSettings | null;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<ShopOpenMode>(initialSettings?.mode ?? "always");
  const [from, setFrom] = useState(isoToKstLocal(initialSettings?.open_from ?? null));
  const [until, setUntil] = useState(isoToKstLocal(initialSettings?.open_until ?? null));
  const [saved, setSaved] = useState<ShopSettings | null>(initialSettings);
  const [pushBody, setPushBody] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // 오픈 기간이 지나도 페이지를 새로 열지 않고 현재 상태를 확인할 수 있다.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);
  const state = shopOpenState(saved, now);
  const statusText = state.open
    ? state.reason === "window"
      ? state.until ? "열림 · " + kstShortDateTime(state.until) + "까지" : "열림"
      : "항상 열림"
    : state.reason === "before" && state.from
      ? kstShortDateTime(state.from) + " 오픈 예정" : "닫힘";

  const save = () => {
    setMsg(null);
    startTransition(async () => {
      try {
        const res = await saveShopSettingsAction({
          mode,
          openFrom: from || null,
          openUntil: until || null,
        });
        if (!res.ok) {
          setMsg(res.message);
          return;
        }
        setNow(new Date());
        setSaved({
          branch_id: saved?.branch_id ?? "",
          mode,
          open_from: res.openInfo.from,
          open_until: res.openInfo.until,
          updated_at: new Date().toISOString(),
        });
        setMsg("저장했어요.");
        router.refresh();
      } catch (e) {
        setMsg(e instanceof Error ? e.message : "저장에 실패했어요.");
      }
    });
  };

  const sendPush = () => {
    const body = pushBody.trim() || autoBody;
    if (!confirm("이 지점에서 알림을 켠 학생 모두에게 아래 내용을 보낼까요?\n\n" + body)) return;
    setMsg(null);
    startTransition(async () => {
      try {
        const res = await sendShopOpenPushAction({ body });
        setMsg(res.message);
      } catch (e) {
        setMsg(e instanceof Error ? e.message : "발송에 실패했어요.");
      }
    });
  };

  // 자동 문구 미리보기 (저장된 설정 기준 — 서버 로직과 동일 규칙).
  const autoBody =
    saved?.mode === "window" && saved.open_until
      ? `상점이 열렸어요! ${kstShortDateTime(saved.open_until)}까지 사고 싶은 물건을 신청할 수 있어요 🍎`
      : "상점이 열렸어요! 모은 포인트로 사고 싶은 물건을 신청해보세요 🍎";

  return (
    <details className={styles.settings}>
      <summary>
        <span className={styles.openState} data-open={state.open}>상점 {statusText}</span>
        <span className={styles.settingsLabel}>운영 설정 · 공지</span>
      </summary>
      <div className={styles.settingsBody}>
        <div className={styles.settingGroup}>
          <h2>상점 운영 기간</h2>
          <div role="group" aria-label="운영 기간" className={styles.modeGroup}>
            {MODE_OPTIONS.map((option) => (
              <button key={option.value} type="button" aria-pressed={mode === option.value}
                onClick={() => { setMode(option.value); setMsg(null); }} disabled={pending}>
                {option.label}
              </button>
            ))}
          </div>
          {mode === "window" && (
            <div className={styles.dates}>
              <label>시작 (비우면 즉시)
                <input type="datetime-local" value={from} disabled={pending} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label>종료 (비우면 무기한)
                <input type="datetime-local" value={until} disabled={pending} onChange={(e) => setUntil(e.target.value)} />
              </label>
            </div>
          )}
          <button type="button" className={styles.primary} disabled={pending} onClick={save}>설정 저장</button>
        </div>
        <div className={styles.settingGroup}>
          <label>학생에게 보낼 오픈 공지
            <textarea rows={3} value={pushBody} disabled={pending} maxLength={200}
              onChange={(e) => setPushBody(e.target.value)} placeholder={autoBody} />
          </label>
          <p>비워 두면 저장한 운영 기간에 맞춰 기본 문구를 보내요.</p>
          <button type="button" className={styles.secondary} disabled={pending} onClick={sendPush}>
            오픈 공지 보내기
          </button>
        </div>
        {msg && <p className={styles.settingsMessage} role="status">{msg}</p>}
      </div>
    </details>
  );
}
