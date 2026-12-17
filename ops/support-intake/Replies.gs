const SUPPORT_REPLY_VERSION = 'v1';
const SUPPORT_DAILY_REPLY_LIMIT = 50;

function supportReplyContent(text) {
  const value = String(text).slice(0, 12000).normalize('NFKC');
  const rules = [
    { type: 'account', pattern: /회원\s*탈퇴|계정\s*삭제|개인정보\s*(삭제|열람|정정)/i,
      message: '회원 탈퇴는 가챠맵 앱에 로그인한 뒤 마이페이지의 회원탈퇴에서 진행할 수 있습니다. 개인정보 열람·정정 등 다른 요청은 이 메일에 구체적인 요청 내용을 답장해 주세요. 비밀번호나 인증번호는 보내지 마세요.' },
    { type: 'application_status', pattern: /(?:사업자|소유권|매장\s*등록).*(?:심사|진행|결과|승인\s*언제)/i,
      message: '사업자 신청 진행 상황과 처리 결과는 가챠맵 앱의 마이페이지에서 신청 내역을 열어 확인할 수 있습니다. 확인이 어려우면 신청 일시와 매장 링크 또는 매장명을 답장해 주세요.' },
    { type: 'application', pattern: /사업자|소유권\s*(신청|주장|등록)|사장님/i,
      message: '신규 매장은 가챠맵 앱 마이페이지의 내 샵 등록하기에서 신청할 수 있습니다. 이미 등록된 매장은 해당 매장 상세 화면에서 사업자 신청을 진행해 주세요. 사업자등록증은 앱의 신청 화면에 첨부해 주세요. 이미 신청하셨다면 매장 링크와 신청 일시를 답장해 주세요.' },
    { type: 'shop_report', pattern: /매장|가게|가챠샵|폐업|영업시간|주소\s*(수정|변경)|샵\s*(등록|삭제|수정)/i,
      message: '가챠맵의 해당 매장 링크 또는 매장명과 주소, 요청하시는 변경 내용, 확인 가능한 공식 안내 링크를 답장해 주세요. 새 매장 제보는 매장명·주소·위치를 함께 알려주세요. 앱의 매장 상세 화면에 있는 제보하기에서도 접수할 수 있습니다.' },
    { type: 'bug', pattern: /오류|버그|안\s*(돼|되)|작동|에러|튕|crash|bug|error/i,
      message: '문제 확인을 위해 사용 중인 기종과 운영체제, 가챠맵 앱 버전, 문제가 발생한 화면과 재현 순서를 답장해 주세요. 가능하면 개인정보가 보이지 않도록 가린 화면도 함께 보내 주세요.' },
  ];
  const rule = rules.find(item => item.pattern.test(value)) || {
    type: 'general', message: '도움이 필요한 기능이나 매장과 요청하시는 내용을 구체적으로 답장해 주세요. 관련 화면이나 가챠맵 링크가 있으면 함께 보내 주세요.',
  };
  return { type: rule.type, body: `안녕하세요. 가챠맵 운영팀입니다.\n\n보내주신 문의를 접수했습니다.\n\n${rule.message}\n\n추가 설명은 이 메일에 답장해 주세요.\n감사합니다.\n가챠맵 운영팀 드림` };
}

function supportReplyAddress(value) {
  const address = String(value || '').trim().toLowerCase();
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(address) &&
    address !== SUPPORT_ACCOUNT && !/no.?reply|mailer-daemon|postmaster/.test(address) ? address : null;
}

function supportFormReplyInput(cfg, row) {
  const response = FormApp.openById(cfg.formId).getResponse(row[2]);
  const contacts = new Set();
  const collected = supportReplyAddress(response.getRespondentEmail());
  if (collected) contacts.add(collected);
  const texts = [];
  for (const item of response.getItemResponses()) {
    const title = item.getItem().getTitle().trim();
    const answer = item.getResponse();
    if (/^(연락처|이메일|이메일 주소|email|email address)$/i.test(title)) {
      const contact = supportReplyAddress(answer);
      if (contact) contacts.add(contact);
    }
    if (/문의|내용|question|message/i.test(title)) texts.push(String(answer));
  }
  if (contacts.size !== 1) return null;
  return { to: [...contacts][0], subject: '[가챠맵] 문의 접수 안내', text: texts.join('\n') };
}

function supportEmailReplyInput(cfg, row) {
  const first = GmailApp.getMessageById(row[2]);
  if (!first || !inboundContact(first, cfg.start)) return null;
  const thread = first.getThread();
  const messages = thread.getMessages();
  if (messages.some(message => message.isDraft() || (senderAddress(message) === SUPPORT_ACCOUNT &&
      message.getDate().getTime() >= first.getDate().getTime()))) return null;
  const to = supportReplyAddress(senderAddress(first));
  const replyTo = first.getReplyTo().trim();
  if (!to || (replyTo && replyTo.toLowerCase() !== to && !replyTo.toLowerCase().endsWith(`<${to}>`))) return null;
  return { to, subject: `Re: ${first.getSubject().replace(/^(Re:\s*)+/i, '').replace(/[\r\n]/g, '')}`,
    text: `${first.getSubject()}\n${first.getPlainBody().split(/\n(?:On .*wrote:|.*작성:|>)/)[0]}`,
    threadId: thread.getId(), messageId: first.getHeader('Message-ID'), message: first };
}

function reserveSupportReply(cfg) {
  const day = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
  const key = `SUPPORT_SENT_COUNT_${day}`;
  const count = Number(cfg.props.getProperty(key) || 0);
  if (!Number.isFinite(count) || count >= SUPPORT_DAILY_REPLY_LIMIT) return false;
  cfg.props.setProperty(key, String(count + 1));
  return true;
}

function sendSupportReply(input, body) {
  const subject = Utilities.base64Encode(input.subject, Utilities.Charset.UTF_8);
  const headers = [
    `From: ${SUPPORT_ACCOUNT}`, `To: ${input.to}`, `Subject: =?UTF-8?B?${subject}?=`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64', 'Auto-Submitted: auto-replied',
    'X-Auto-Response-Suppress: All',
  ];
  if (input.messageId && /^<[^\r\n<>\s]+>$/.test(input.messageId)) {
    headers.push(`In-Reply-To: ${input.messageId}`, `References: ${input.messageId}`);
  }
  const encoded = Utilities.base64Encode(body, Utilities.Charset.UTF_8).match(/.{1,76}/g).join('\r\n');
  const raw = Utilities.base64EncodeWebSafe(headers.join('\r\n') + '\r\n\r\n' + encoded, Utilities.Charset.UTF_8);
  const payload = { raw };
  if (input.threadId) payload.threadId = input.threadId;
  const response = UrlFetchApp.fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'post', contentType: 'application/json',
    headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}` },
    payload: JSON.stringify(payload), muteHttpExceptions: true, followRedirects: false,
  });
  if (response.getResponseCode() !== 200) throw new Error(`Reply delivery failed (${response.getResponseCode()})`);
  const result = JSON.parse(response.getContentText());
  if (!result.id) throw new Error('Reply delivery result missing');
  return result.id;
}

function processSupportReply(cfg, row) {
  const mode = cfg.replyMode || (cfg.drafts ? 'draft' : 'off');
  if (mode === 'off') return 'disabled';
  if (Date.parse(row[3]) < (cfg.replyFrom ?? cfg.start)) return 'before_reply_start';
  const input = row[1] === 'form' ? supportFormReplyInput(cfg, row) : supportEmailReplyInput(cfg, row);
  if (!input) return 'no_reply_target';
  const reply = supportReplyContent(input.text);
  if (mode === 'draft') {
    if (input.message) input.message.createDraftReply(reply.body);
    else GmailApp.createDraft(input.to, input.subject, reply.body);
    return `created:${SUPPORT_REPLY_VERSION}:${reply.type}`;
  }
  if (!reserveSupportReply(cfg)) {
    const day = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
    return `reply_retry:${Date.parse(day + 'T00:00:00+09:00') + 24 * 60 * 60 * 1000}`;
  }
  const messageId = sendSupportReply(input, reply.body);
  return `sent:${SUPPORT_REPLY_VERSION}:${reply.type}:${messageId}`;
}
