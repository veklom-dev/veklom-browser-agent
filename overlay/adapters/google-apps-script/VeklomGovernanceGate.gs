/**
 * VEKLOM Native-State Governance Gate — Google Apps Script Workspace Add-On
 * Uses UrlFetchApp to verify actions against a VEKLOM HTTPS gateway before execution.
 */
function veklomVerifyAction(gatewayUrl, payload) {
  var res = UrlFetchApp.fetch(gatewayUrl.replace(/\/+$/, '') + '/api/autonomy/native-state/verify', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  var body = JSON.parse(res.getContentText() || '{}');
  return { httpStatus: code, allowed: body.allowed === true, decision: body.decision || 'BLOCK', receipt: body.receipt || null };
}

function buildHomepageCard() {
  var card = CardService.newCardBuilder()
    .setHeader(CardService.newCardHeader().setTitle('VEKLOM Governance Gate').setSubtitle('RCPT-1425..1428 · Attack Immunity $0.00'))
    .addSection(CardService.newCardSection().addWidget(
      CardService.newTextParagraph().setText('Sidecar ready. Connect your VEKLOM HTTPS gateway URL in Script Properties (VEKLOM_GATEWAY_URL).')
    ));
  return card.build();
}
