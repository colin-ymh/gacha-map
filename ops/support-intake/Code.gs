const SUPPORT_ACCOUNT = 'gachamap1120@gmail.com';
const LEDGER_TAB = '접수 자동화';
const AUTO_SUBJECT = /^(?:보안 알림|로그인 알림|인증 코드|new sign-in|verification code|your .{0,40}security code)/i;
const SOURCE_LABELS = { report: '앱 제보', application: '사업자 등록', form: '구글폼 문의', email: '이메일 문의' };
const KINDS = { new_shop: '신규 매장', claim_shop: '소유권 신청', fix_info: '정보 수정', closed: '폐업 신고', other: '기타' };
const COLUMNS = ['key', 'source', 'id', 'received_at', 'kind', 'slack', 'draft', 'processing'];

function installSupportIntake() {
  const cfg = supportConfig();
  withSupportLock(() => openLedger(cfg));
  const triggers = ScriptApp.getProjectTriggers();
  if (!triggers.some(trigger => trigger.getHandlerFunction() === 'runSupportIntake')) {
    ScriptApp.newTrigger('runSupportIntake').timeBased().everyMinutes(5).create();
  }
  if (!triggers.some(trigger => trigger.getHandlerFunction() === 'onSupportFormSubmit')) {
    ScriptApp.newTrigger('onSupportFormSubmit').forForm(cfg.formId).onFormSubmit().create();
  }
}

function supportConfig() {
  if (Session.getEffectiveUser().getEmail().toLowerCase() !== SUPPORT_ACCOUNT) {
    throw new Error('Run as the GachaMap operations account');
  }
  const props = PropertiesService.getScriptProperties();
  const cfg = {
    props,
    serviceFeed: props.getProperty('SUPPORT_SERVICE_FEED_ENABLED') === 'true',
    base: (props.getProperty('APP_BASE_URL') || '').replace(/\/$/, ''),
    feedUrl: props.getProperty('SUPPORT_SERVICE_FEED_URL'),
    secret: props.getProperty('SUPPORT_INTAKE_SECRET'),
    webhook: props.getProperty('SUPPORT_SLACK_WEBHOOK_URL'),
    sheetId: props.getProperty('SUPPORT_LEDGER_SPREADSHEET_ID'),
    formId: props.getProperty('SUPPORT_FORM_ID'),
    start: Date.parse(props.getProperty('SUPPORT_START_AT') || ''),
    drafts: props.getProperty('SUPPORT_CREATE_GMAIL_DRAFTS') === 'true',
    replyMode: props.getProperty('SUPPORT_REPLY_MODE') ||
      (props.getProperty('SUPPORT_CREATE_GMAIL_DRAFTS') === 'true' ? 'draft' : 'off'),
    replyFrom: Date.parse(props.getProperty('SUPPORT_REPLY_FROM') || props.getProperty('SUPPORT_START_AT') || ''),
    reportsFrom: Date.parse(props.getProperty('SUPPORT_INTAKE_REPORTS_FROM') || ''),
    serviceLabel: props.getProperty('SUPPORT_SERVICE_LABEL') || '',
    reportReceiptViaExisting: props.getProperty('SUPPORT_REPORT_RECEIPT_EXISTING') === 'true',
    processingEnabled: props.getProperty('SUPPORT_PROCESS_ENABLED') === 'true',
    processUrl: props.getProperty('SUPPORT_PROCESS_URL'),
    processSecret: props.getProperty('SUPPORT_PROCESS_SECRET'),
    processFrom: Date.parse(props.getProperty('SUPPORT_PROCESS_FROM') || ''),
  };
  if ((cfg.serviceFeed && (!/^https:\/\/[\w.-]+(?::\d+)?$/.test(cfg.base) || !cfg.secret ||
      (cfg.feedUrl && !/^https:\/\/[a-z]+\.supabase\.co\/functions\/v1\/support-intake$/.test(cfg.feedUrl)))) ||
      !/^https:\/\/hooks\.slack\.com\/services\/[\w-]+\/[\w-]+\/[\w-]+$/.test(cfg.webhook || '') ||
      !/^[\w-]+$/.test(cfg.formId || '') ||
      !cfg.sheetId || !Number.isFinite(cfg.start) ||
      !['off', 'draft', 'send'].includes(cfg.replyMode) || !Number.isFinite(cfg.replyFrom) ||
      (cfg.replyMode === 'send' && !props.getProperty('SUPPORT_REPLY_FROM')) ||
      (cfg.processingEnabled && (!/^https:\/\/[a-z]+\.supabase\.co\/functions\/v1\/support-process$/.test(cfg.processUrl || '') ||
        !/^[a-f0-9]{64}$/.test(cfg.processSecret || '') || !Number.isFinite(cfg.processFrom)))) {
    throw new Error('Missing or invalid support intake configuration');
  }
  return cfg;
}

function withSupportLock(work) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return work();
  } finally {
    try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
  }
}

function openLedger(cfg) {
  const book = SpreadsheetApp.openById(cfg.sheetId);
  const sheet = book.getSheetByName(LEDGER_TAB) || book.insertSheet(LEDGER_TAB);
  if (sheet.getLastRow() === 0) sheet.appendRow(COLUMNS);
  let values = sheet.getDataRange().getDisplayValues();
  if (values[0].join('|') === COLUMNS.slice(0, 7).join('|')) {
    sheet.getRange(1, 8).setValue('processing');
    if (values.length > 1) sheet.getRange(2, 8, values.length - 1, 1).setNumberFormat('@')
      .setValues(values.slice(1).map(() => ['pending']));
    SpreadsheetApp.flush();
    values = values.map((row, index) => [...row, index === 0 ? 'processing' : 'pending']);
  }
  if (values[0].join('|') !== COLUMNS.join('|')) throw new Error('Unexpected ledger columns');
  return { sheet, rows: values.slice(1), keys: new Set(values.slice(1).map(row => row[0])) };
}

function queueEvents(ledger, events) {
  const rows = [];
  for (const event of events) {
    if (!/^[\w-]+$/.test(event.id) || !Number.isFinite(Date.parse(event.createdAt))) {
      throw new Error('Invalid support event');
    }
    const key = `${event.source}:${event.id}`;
    if (ledger.keys.has(key)) continue;
    ledger.keys.add(key);
    rows.push([key, event.source, event.id, new Date(event.createdAt).toISOString(),
      Object.prototype.hasOwnProperty.call(KINDS, event.kind) ? event.kind : '',
      'pending', event.draft ? 'pending' : 'skipped', 'pending']);
  }
  if (rows.length === 0) return;
  ledger.sheet.getRange(ledger.rows.length + 2, 1, rows.length, COLUMNS.length)
    .setNumberFormat('@').setValues(rows);
  SpreadsheetApp.flush();
  ledger.rows.push(...rows);
}

function collectService(cfg, ledger, source) {
  const property = `SUPPORT_CURSOR_${source}`;
  const cursor = JSON.parse(cfg.props.getProperty(property) || 'null');
  const since = cursor ? cursor.createdAt : new Date(source === 'report' ? cfg.reportsFrom : cfg.start).toISOString();
  const query = `source=${source}&since=${encodeURIComponent(since)}` +
    (cursor ? `&afterId=${encodeURIComponent(cursor.id)}` : '');
  const endpoint = cfg.feedUrl || `${cfg.base}/api/internal/support-intake`;
  const response = UrlFetchApp.fetch(`${endpoint}?${query}`, {
    headers: { Authorization: `Bearer ${cfg.secret}` }, muteHttpExceptions: true,
    followRedirects: false,
  });
  if (response.getResponseCode() !== 200) throw new Error('Service feed unavailable');
  const { events } = JSON.parse(response.getContentText());
  queueEvents(ledger, events.map(event => ({ ...event, source })));
  if (events.length) {
    const last = events[events.length - 1];
    cfg.props.setProperty(property, JSON.stringify({ id: last.id, createdAt: last.createdAt }));
  }
}

function formEvent(response, cfg) {
  return { source: 'form', id: response.getId(), createdAt: response.getTimestamp().toISOString(),
    draft: Boolean(cfg && (cfg.replyMode || (cfg.drafts ? 'draft' : 'off')) !== 'off' &&
      response.getTimestamp().getTime() >= (cfg.replyFrom ?? cfg.start)) };
}

function collectForms(cfg, ledger) {
  const property = 'SUPPORT_CURSOR_FORM';
  const since = Number(cfg.props.getProperty(property) || cfg.start);
  const events = FormApp.openById(cfg.formId).getResponses(new Date(since - 1)).map(response => formEvent(response, cfg));
  queueEvents(ledger, events);
  cfg.props.setProperty(property, String(events.reduce((latest, e) => Math.max(latest, Date.parse(e.createdAt)), since)));
}

function onSupportFormSubmit(event) {
  const cfg = supportConfig();
  if (event.source.getId() !== cfg.formId) return;
  const row = formEvent(event.response, cfg);
  if (Date.parse(row.createdAt) < cfg.start) return;
  withSupportLock(() => queueEvents(openLedger(cfg), [row]));
}

function senderAddress(message) {
  const sender = message.getFrom().trim().toLowerCase();
  return sender.match(/<([^<>]+)>$/)?.[1] || sender;
}

function inboundContact(message, since) {
  const sender = senderAddress(message);
  const auto = message.getHeader('Auto-Submitted');
  return !message.isDraft() && message.getDate().getTime() >= since &&
    sender !== SUPPORT_ACCOUNT && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender) &&
    !/no.?reply|do.?not.?reply|postmaster|mailer-daemon/i.test(sender) &&
    !message.getHeader('List-Id') && !/bulk|list|junk/i.test(message.getHeader('Precedence')) &&
    (!auto || auto.toLowerCase() === 'no') && !AUTO_SUBJECT.test(message.getSubject());
}

function collectEmail(cfg, ledger) {
  const property = 'SUPPORT_CURSOR_EMAIL';
  const last = Number(cfg.props.getProperty(property) || cfg.start);
  const snapshot = Date.now();
  const since = Math.max(cfg.start, last - 2 * 24 * 60 * 60 * 1000);
  const q = `in:inbox -category:promotions -category:social after:${Math.floor(since / 1000) - 1} before:${Math.ceil(snapshot / 1000) + 1}`;
  for (let offset = 0; ; offset += 50) {
    const threads = GmailApp.search(q, offset, 50);
    const events = [];
    for (const thread of threads) {
      const messages = thread.getMessages();
      for (const message of messages) {
        if (message.getDate().getTime() >= snapshot || !inboundContact(message, since)) continue;
        events.push({ source: 'email', id: message.getId(), createdAt: message.getDate().toISOString(),
          draft: !(cfg.processingEnabled && supportSupplementInput(message)) &&
            (cfg.replyMode || (cfg.drafts ? 'draft' : 'off')) !== 'off' &&
            message.getDate().getTime() >= (cfg.replyFrom ?? cfg.start) });
      }
    }
    queueEvents(ledger, events);
    if (threads.length < 50) break;
  }
  cfg.props.setProperty(property, String(snapshot));
}

function slackPayload(cfg, row) {
  const [key, source, id, receivedAt, kind] = row;
  const links = {
    report: `${cfg.base}/ko/admin/reports`,
    application: `${cfg.base}/ko/admin/shop-applications`,
    form: `https://docs.google.com/forms/d/${cfg.formId}/edit#responses`,
    email: `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(SUPPORT_ACCOUNT)}#all/${id}`,
  };
  const heading = `${cfg.serviceLabel && (source === 'report' || source === 'application') ? `[${cfg.serviceLabel}] ` : ''}${SOURCE_LABELS[source]}${kind ? ` · ${KINDS[kind]}` : ''}`;
  const time = Utilities.formatDate(new Date(receivedAt), 'Asia/Seoul', 'yyyy-MM-dd HH:mm');
  return {
    text: `*${heading}*\n접수 ${time} (KST) · ${key}\n<${links[source]}|원본 확인>`,
    unfurl_links: false,
    unfurl_media: false,
  };
}

function deliverSlack(cfg, row, test = false) {
  if (!test && row[1] === 'report' && cfg.reportReceiptViaExisting) return 'existing';
  const payload = slackPayload(cfg, row);
  if (test) payload.text = `[연결 테스트] 실제 고객 접수가 아닙니다.\n${payload.text}`;
  const response = UrlFetchApp.fetch(cfg.webhook, {
    method: 'post', contentType: 'application/json',
    payload: JSON.stringify(payload), muteHttpExceptions: true, followRedirects: false,
  });
  const status = response.getResponseCode();
  if (status === 429) {
    const headers = response.getAllHeaders();
    const retry = Number(headers['Retry-After'] || headers['retry-after']) || 300;
    return `retry:${Date.now() + Math.max(60, retry) * 1000}`;
  }
  return status === 200 && response.getContentText().trim() === 'ok' ? 'sent' : 'review';
}

function testSupportSlackDelivery() {
  const cfg = supportConfig();
  const now = new Date().toISOString();
  const result = deliverSlack(cfg, ['test:slack-connection', 'form', 'test', now, ''], true);
  if (result !== 'sent') throw new Error('Slack connection test failed');
}

function saveStatus(ledger, index, column, value) {
  ledger.sheet.getRange(index + 2, column + 1).setValue(value);
  SpreadsheetApp.flush();
  ledger.rows[index][column] = value;
}

function deliverEvents(cfg, ledger) {
  let attempted = 0;
  let needsReview = false;
  for (const [index, row] of ledger.rows.entries()) {
    if (attempted >= 20) break;
    if (row[5] === 'pending' || (row[5].startsWith('retry:') && Number(row[5].slice(6)) <= Date.now())) {
      attempted++;
      saveStatus(ledger, index, 5, 'review');
      const status = deliverSlack(cfg, row);
      saveStatus(ledger, index, 5, status);
      if (status === 'review') needsReview = true;
      if (status.startsWith('retry:')) break;
    }
    const replyDue = row[6] === 'pending' ||
      (row[6].startsWith('reply_retry:') && Number(row[6].slice(12)) <= Date.now());
    if (attempted < 20 && row[5] === 'sent' && replyDue) {
      attempted++;
      saveStatus(ledger, index, 6, 'review');
      saveStatus(ledger, index, 6, processSupportReply(cfg, row));
    }
  }
  if (needsReview) throw new Error('Slack delivery needs ledger review');
}

function runSupportIntake() {
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  const cfg = supportConfig();
  withSupportLock(() => {
    const ledger = openLedger(cfg);
    const jobs = [
      ['form', () => collectForms(cfg, ledger)],
      ['email', () => collectEmail(cfg, ledger)],
    ];
    if (cfg.serviceFeed) {
      jobs.unshift(['application', () => collectService(cfg, ledger, 'application')]);
      if (Number.isFinite(cfg.reportsFrom) && Date.now() >= cfg.reportsFrom) {
        jobs.unshift(['report', () => collectService(cfg, ledger, 'report')]);
      }
    }
    jobs.push(['delivery', () => deliverEvents(cfg, ledger)]);
    if (cfg.processingEnabled) {
      jobs.push(['processing', () => processSupportIntake(cfg, ledger)]);
      jobs.push(['results', () => deliverSupportResults(cfg)]);
    }
    const failed = [];
    for (const [name, work] of jobs) {
      try {
        work();
      } catch (error) {
        const reason = String(error.message || error).replace(/https?:\/\/\S+/g, '[URL]');
        failed.push(`${name}: ${reason}`);
      }
    }
    if (failed.length) {
      try { alertSupportFailure(cfg, failed); } catch { /* preserve the original failure */ }
      throw new Error(`Support intake failed: ${failed.join(', ')}`);
    }
  });
}
