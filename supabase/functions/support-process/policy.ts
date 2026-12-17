export function openingDate(message: unknown): string | null {
  if (typeof message !== "string") return null;
  const matches = [...message.matchAll(/(?:^|\n)\s*개업(?:일자|연월일)\s*[:：]\s*(\d{4})[-./]?(\d{2})[-./]?(\d{2})\s*(?=\n|$)/g)];
  if (matches.length !== 1) return null;
  const [, year, month, day] = matches[0];
  const date = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== `${year}-${month}-${day}` || date.getTime() > Date.now()) return null;
  return year + month + day;
}

export function ownerPatch(report: Record<string, unknown>): Record<string, string | null> | null {
  if (report.report_type !== "fix_info") return null;
  const text = String(report.content ?? "").trim();
  let patch: Record<string, unknown> = {};
  if (text.startsWith("{")) {
    try { patch = JSON.parse(text); } catch { return null; }
    if (!patch || Array.isArray(patch) || typeof patch !== "object") return null;
  } else {
    const labels: Record<string, string> = { "매장명": "name", "가게명": "name", "전화번호": "phone", "영업시간": "opening_hours", "설명": "description" };
    for (const line of text.split("\n")) {
      const match = line.match(/^\s*(매장명|가게명|전화번호|영업시간|설명)\s*[:：]\s*(.+)\s*$/);
      if (!match) continue;
      const key = labels[match[1]];
      if (key in patch) return null;
      patch[key] = match[2].trim();
    }
    if (typeof report.proposed_shop_name === "string" && report.proposed_shop_name.trim()) {
      const name = report.proposed_shop_name.trim();
      if (patch.name && patch.name !== name) return null;
      patch.name = name;
    }
  }
  if (!Object.keys(patch).length) return null;
  for (const [key, value] of Object.entries(patch)) {
    if (!["name", "description", "phone", "opening_hours"].includes(key) ||
        (value !== null && typeof value !== "string") || (typeof value === "string" && value.length > 2000)) return null;
    if (key === "name" && (typeof value !== "string" || !value.trim() || value.trim().length > 100)) return null;
  }
  return patch as Record<string, string | null>;
}

export function resultMessage(source: string, status: string, reason: string): string {
  if (status === "applied") return source === "application" ? "사업자 신청이 승인되었습니다. 앱의 마이페이지에서 매장 관리 기능을 확인해 주세요." : "제보하신 매장 정보 수정이 반영되었습니다. 앱에서 확인해 주세요.";
  if (status === "rejected") return reason === "business_closed" ? "국세청 상태조회에서 폐업 사업자로 확인되어 신청이 반려되었습니다. 조회 결과가 실제와 다르다면 사업자등록 상태를 확인한 뒤 문의해 주세요." : "제출하신 사업자 정보가 국세청 진위확인 결과와 일치하지 않아 신청이 반려되었습니다. 등록번호·대표자명·개업일자를 확인한 뒤 문의해 주세요.";
  if (status === "retry") return "외부 확인 서비스 연결이 지연되어 자동 재시도 중입니다. 신청을 반려한 상태는 아닙니다.";
  if (source === "application") return "사업자 신청을 접수했습니다. 추가 확인을 위해 이 메일에 ‘개업일자: YYYY-MM-DD’, 신청 매장 링크와 신청 일시를 알려주세요. 사업자등록증은 앱에 첨부해 주세요. 첫 매장 관리 권한 확인이 필요하거나 매장·좌표·증빙 정보가 부족하면 보완 확인 후 처리됩니다. 비밀번호나 인증번호는 보내지 마세요.";
  if (source === "report") return "제보를 접수했습니다. 해당 매장 링크·이름·주소, 변경할 내용과 공식 확인 자료를 알려주세요. 기존 매장 관리자는 신청 계정으로 로그인하고 제보에 ‘매장명:’, ‘전화번호:’, ‘영업시간:’처럼 변경할 항목과 값을 명확히 적어 주세요. 주소·좌표·폐업 및 관리 권한이 확인되지 않은 요청은 추가 확인 후 처리됩니다.";
  return "문의 유형에 따른 안내와 추가 자료 요청을 접수 경로로 자동 회신했습니다. 연락처가 없으면 직접 회신할 수 없습니다. 매장 변경·소유권 요청은 인증된 서비스 계정과 확인 자료가 필요합니다.";
}
