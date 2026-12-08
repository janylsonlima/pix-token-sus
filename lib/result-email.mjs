const deduplicationWindow = 23 * 60 * 60 * 1000;
const inboxLink = 'https://pix-token-sus.vercel.app/';
const displayDate = new Intl.DateTimeFormat('pt-BR',{
  dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'
});

function emailConfig() {
  const {RESEND_API_KEY:key,SUS_NOTIFICATION_TO:to,SUS_NOTIFICATION_FROM:from} = process.env;
  return key && to ? {key,to,from:from || 'Pix Token SUS <onboarding@resend.dev>'} : null;
}

async function outbox(params, options = {}) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!base || !key) throw new Error('Missing notification database configuration');
  const headers = {apikey:key,'Content-Type':'application/json',...options.headers};
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer '+key;
  const url = new URL('/rest/v1/pix_token_result_emails?'+new URLSearchParams(params),base);
  const response = await fetch(url,{...options,headers,signal:AbortSignal.timeout(2500)});
  if (!response.ok) throw new Error('Notification outbox unavailable');
  if (response.status !== 204) return response.json();
}

async function updateAttempt(id, current, updated) {
  const response = await outbox({
    result_id:'eq.'+id,first_attempt_at:current ? 'eq.'+current : 'is.null',
    sent_at:'is.null',select:'first_attempt_at'
  },{
    method:'PATCH',headers:{Prefer:'return=representation'},
    body:JSON.stringify({first_attempt_at:updated})
  });
  return response[0]?.first_attempt_at;
}

async function sendEmail(row, config) {
  // Use one provider idempotency key throughout the documented retry window.
  // If acceptance is still uncertain afterward, avoid automatically sending a second email.
  const id = row.result_id;
  const attemptAt = row.first_attempt_at || await updateAttempt(id,null,new Date().toISOString());
  if (!attemptAt || Date.now()-Date.parse(attemptAt) >= deduplicationWindow) return;
  const response = await fetch('https://api.resend.com/emails',{
    method:'POST',signal:AbortSignal.timeout(3600),
    headers:{Authorization:'Bearer '+config.key,'Content-Type':'application/json','Idempotency-Key':'pix-token-sus/'+id},
    body:JSON.stringify({
      from:config.from,to:[config.to],subject:'Nova resposta concluída — Pix Token SUS',
      text:'Uma nova resposta da pesquisa Pix Token SUS foi registrada em '+displayDate.format(new Date(row.completed_at))+
        ' (horário de Brasília).\n\nPara consultar os resultados, abra a Área admin em '+inboxLink
    })
  });
  if (!response.ok) {
    // These configuration errors reject the request before sending; allow a later retry.
    if ([401,403,422].includes(response.status)) await updateAttempt(id,attemptAt,null);
    throw new Error('Email provider status '+response.status);
  }
  await outbox({result_id:'eq.'+id,sent_at:'is.null'},{
    method:'PATCH',body:JSON.stringify({sent_at:new Date().toISOString()})
  });
}

export async function notifyCompletedResult(resultId) {
  const config = emailConfig();
  if (!config) return;
  try {
    const [row] = await outbox({
      result_id:'eq.'+resultId,sent_at:'is.null',select:'result_id,completed_at,first_attempt_at'
    });
    if (row) await sendEmail(row,config);
  } catch (error) {
    // Notification failures must not turn an already saved response into an error.
    console.warn('Pix Token SUS email pending:',error.message);
  }
}

export async function retryPendingEmails() {
  const config = emailConfig();
  if (!config) return {configured:false,attempted:0};
  const cutoff = new Date(Date.now()-deduplicationWindow).toISOString();
  const rows = await outbox({
    sent_at:'is.null',or:'(first_attempt_at.is.null,first_attempt_at.gt.'+cutoff+')',
    select:'result_id,completed_at,first_attempt_at',order:'completed_at.asc',limit:'5'
  });
  for (const row of rows) {
    try { await sendEmail(row,config); }
    catch (error) { console.warn('Pix Token SUS email pending:',error.message); }
  }
  return {configured:true,attempted:rows.length};
}
