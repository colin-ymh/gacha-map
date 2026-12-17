function supportProcessFetch(cfg, body) {
  const response = UrlFetchApp.fetch(cfg.processUrl, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(body),
    headers: { Authorization: `Bearer ${cfg.processSecret}` }, muteHttpExceptions: true, followRedirects: false,
  });
  if (response.getResponseCode() !== 200) throw new Error('Support processing unavailable');
  return JSON.parse(response.getContentText());
}

function processSupportIntake(cfg, ledger) {
  if (!cfg.processingEnabled) return;
  let count = 0;
  for (const [index, row] of ledger.rows.entries()) {
    if (row[7] !== 'pending') continue;
    if (Date.parse(row[3]) < cfg.processFrom) { saveStatus(ledger, index, 7, 'before_process_start'); continue; }
    if (row[1] === 'report' || row[1] === 'application') { saveStatus(ledger, index, 7, 'server_queue'); continue; }
    if (row[5] !== 'sent' || count >= 8) continue;
    if (row[1] === 'email') {
      const supplement = supportSupplementInput(GmailApp.getMessageById(row[2]));
      if (supplement) {
        const result = supportProcessFetch(cfg, { op: 'supplement', ...supplement });
        if (result.accepted) { saveStatus(ledger, index, 7, `case:${result.id}`); count++; continue; }
        if (row[6] === 'skipped') saveStatus(ledger, index, 6, 'pending');
      }
    }
    const result = supportProcessFetch(cfg, { op: 'external', source: row[1], id: row[2] });
    saveStatus(ledger, index, 7, `case:${result.id}`);
    count++;
  }
  const result = supportProcessFetch(cfg, { op: 'run' });
  if (result.deferred) throw new Error('Support cases awaiting retry');
}

function supportSupplementInput(message) {
  const text = message.getPlainBody().split(/\n(?:On .*wrote:|.*작성:|>)/)[0];
  const dates = [...text.matchAll(/(?:^|\n)\s*개업(?:일자|연월일)\s*[:：]\s*(\d{4})[-./]?(\d{2})[-./]?(\d{2})\s*(?=\n|$)/g)];
  if (dates.length !== 1) return null;
  const date = `${dates[0][1]}-${dates[0][2]}-${dates[0][3]}`;
  const parsed = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date || parsed.getTime() > Date.now()) return null;
  const references = message.getHeader('In-Reply-To') + ' ' + message.getHeader('References');
  const outbound = message.getThread().getMessages().filter(item => senderAddress(item) === SUPPORT_ACCOUNT &&
    item.getSubject().includes('[가챠맵] 접수 처리 안내') && item.getDate().getTime() <= message.getDate().getTime() &&
    /^<[^\r\n<>\s]+>$/.test(item.getHeader('Message-ID')) && references.split(/\s+/).includes(item.getHeader('Message-ID')));
  if (!outbound.length) return null;
  return { date, from: senderAddress(message), replyId: outbound[outbound.length - 1].getId() };
}

function deliverSupportResults(cfg) {
  if (!cfg.processingEnabled) return;
  const day = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
  const used = Number(cfg.props.getProperty(`SUPPORT_SENT_COUNT_${day}`) || 0);
  const emailBudget = Number.isFinite(used) ? Math.max(0, SUPPORT_DAILY_REPLY_LIMIT - used) : 0;
  const { jobs } = supportProcessFetch(cfg, { op: 'next', emailBudget });
  let failed = false;
  for (const job of jobs) {
    let externalId = null;
    let delay = 0;
    try {
      if (job.channel === 'email') {
        if (!reserveSupportReply(cfg)) { delay = 3600; }
        else externalId = sendSupportReply({ to: job.to, subject: `${cfg.serviceLabel ? `[${cfg.serviceLabel}] ` : ''}${job.subject}` },
          `안녕하세요. 가챠맵 운영팀입니다.\n\n${job.body}\n\n접수번호: ${job.caseId}\n원본번호: ${job.sourceId}\n추가 설명은 이 메일에 답장해 주세요.\n감사합니다.`);
      } else {
        const response = UrlFetchApp.fetch(cfg.webhook, {
          method: 'post', contentType: 'application/json', muteHttpExceptions: true, followRedirects: false,
          payload: JSON.stringify({ text: `*${cfg.serviceLabel ? `[${cfg.serviceLabel}] ` : ''}자동 처리 · ${SOURCE_LABELS[job.source]} · ${job.status}*\n${job.body}\n접수 ${job.source}:${job.sourceId}\n처리 ${job.caseId}`,
            unfurl_links: false, unfurl_media: false }),
        });
        if (response.getResponseCode() === 429) {
          const headers = response.getAllHeaders();
          delay = Math.max(60, Number(headers['Retry-After'] || headers['retry-after']) || 300);
        } else if (response.getResponseCode() === 200 && response.getContentText().trim() === 'ok') externalId = `slack:${Date.now()}`;
      }
    } catch { /* Ambiguous delivery remains review; never automatically repeat it. */ }
    supportProcessFetch(cfg, delay ? { op: 'defer', id: job.id, claim: job.claim, delay } : {
      op: 'ack', id: job.id, claim: job.claim, externalId,
    });
    if (!externalId && !delay) failed = true;
  }
  if (failed) throw new Error('Support result delivery needs review');
}

function alertSupportFailure(cfg, failures) {
  const last = Number(cfg.props.getProperty('SUPPORT_LAST_FAILURE_ALERT') || 0);
  if (Date.now() - last < 60 * 60 * 1000) return;
  cfg.props.setProperty('SUPPORT_LAST_FAILURE_ALERT', String(Date.now()));
  const names = { report: '앱 제보 수집', application: '사업자 신청 수집', form: '구글폼 수집', email: '이메일 수집',
    delivery: '접수 안내 발송', processing: '자동 심사·반영', results: '처리 결과 발송' };
  const stages = [...new Set((failures || []).map(item => String(item).split(':')[0]))].filter(item => names[item]).map(item => names[item]);
  const script = `https://script.google.com/home/projects/${ScriptApp.getScriptId()}/executions`;
  UrlFetchApp.fetch(cfg.webhook, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    followRedirects: false, payload: JSON.stringify({ text: `*[${cfg.serviceLabel || '운영'}] 문의 자동화 확인 필요*\n확인 단계: ${stages.join(', ') || '예약 실행'}\n다른 경로는 계속 처리하며, 실패 항목은 다음 실행에서 재시도합니다. 발송 여부가 불명확한 항목은 중복 발송하지 않고 확인 대기합니다.\n<${script}|실행 기록> · <https://docs.google.com/spreadsheets/d/${cfg.sheetId}/edit|처리 원장>\n장애 알림은 시간당 최대 1회입니다.`,
      unfurl_links: false, unfurl_media: false }) });
}
