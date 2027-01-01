// Server-only DARSMS worker. Schedule POST every minute using a private worker secret.
import { createClient } from 'npm:@supabase/supabase-js@2.45.0'
const BASE = 'https://dev.darsms.co.tz/api/v1/integrations/sms'
const reply = (body: unknown, status = 200) => Response.json(body, { status })
const env = (k: string) => Deno.env.get(k)?.trim() ?? ''
Deno.serve(async req => {
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405)
  const workerSecret = env('SMS_WORKER_SECRET')
  if (!workerSecret || req.headers.get('x-worker-secret') !== workerSecret) return reply({ error: 'Unauthorized' }, 401)
  const key = env('DARSMS_API_KEY'), senderId = env('DARSMS_SENDER_ID')
  if (!key || !senderId) return reply({ error: 'DARSMS not configured; queue unchanged' }, 503)
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
  const { data: setting, error: se } = await db.from('app_settings').select('value').eq('key','sms_enabled').maybeSingle()
  if (se) return reply({ error: 'Settings unavailable' }, 500)
  if (setting?.value !== 'true') return reply({ enabled: false })
  const headers = { 'X-API-Key': key, 'Content-Type': 'application/json' }
  const now = () => new Date().toISOString()
  // Do not replay interrupted POSTs. A timeout or worker crash can occur after provider acceptance.
  const { error: staleError } = await db.from('loan_sms_outbox').update({ status: 'UNKNOWN', provider_error: 'Interrupted send; reconcile with provider', updated_at: now() }).eq('status','SENDING').lt('updated_at',new Date(Date.now()-15*60_000).toISOString())
  if (staleError) return reply({ error: 'Queue recovery failed' },500)
  const { data: rows, error } = await db.rpc('claim_loan_sms',{ p_limit: 5 })
  if (error) return reply({ error: 'Queue claim failed' },500)
  let accepted = 0, unknown = 0, rejected = 0, writeErrors = 0
  for (const row of rows ?? []) {
    let status = 'UNKNOWN', id: string | null = null, reason: string | null = null
    try {
      const res = await fetch(`${BASE}/send`, { method: 'POST', headers, body: JSON.stringify({ senderId, to: [row.phone], message: row.message }), signal: AbortSignal.timeout(8000) })
      const body = await res.json().catch(() => null)
      const ids = body?.data?.messageIds
      if (res.status === 202 && body?.success === true && Array.isArray(ids) && ids.length === 1 && typeof ids[0] === 'string' && ids[0].trim()) {
        status = 'ACCEPTED'; id = ids[0]; accepted++
      } else if ([400,401,403,422,429].includes(res.status) && body?.success === false) {
        status = 'REJECTED'; reason = `Provider rejected HTTP ${res.status}`; rejected++
      } else { reason = `Ambiguous provider response HTTP ${res.status}`; unknown++ }
    } catch { reason = 'Transport failure; reconcile before retry'; unknown++ }
    const { error: e } = await db.from('loan_sms_outbox').update({status,provider_message_id:id,provider_error:reason,updated_at:now()}).eq('id',row.id).eq('status','SENDING')
    if (e) writeErrors++
  }
  // Poll accepted events, distinguishing carrier delivery from API acceptance.
  const {data: pending,error: pe} = await db.from('loan_sms_outbox').select('id,provider_message_id').eq('status','ACCEPTED').not('provider_message_id','is',null).lt('updated_at',new Date(Date.now()-60_000).toISOString()).order('updated_at').limit(10)
  if (pe) writeErrors++
  for (const row of pending ?? []) {
    let status = 'ACCEPTED'
    try {
      const res = await fetch(`${BASE}/status/${encodeURIComponent(row.provider_message_id)}`,{headers,signal:AbortSignal.timeout(5000)})
      const body = await res.json().catch(()=>null)
      const report = body?.data?.status
      if (res.ok && body?.success === true && ['DELIVERED','FAILED','REJECTED'].includes(report)) status=report
    } catch { /* Poll later; never re-send. */ }
    const {error:e}=await db.from('loan_sms_outbox').update({status,updated_at:now()}).eq('id',row.id).eq('status','ACCEPTED')
    if(e) writeErrors++
  }
  // Existing collections reminders use the same provider and no automatic replay rule.
  const {error:recovery}=await db.from('collection_reminders').update({status:'UNKNOWN',provider_error:'Interrupted send; reconcile before retry'}).eq('provider','DARSMS').eq('status','SENDING').lt('updated_at',new Date(Date.now()-15*60_000).toISOString())
  if(recovery) writeErrors++
  const {data:reminders,error:remError}=await db.rpc('claim_darsms_reminders',{p_limit:2})
  if(remError) writeErrors++
  for(const r of reminders??[]){
    let status='UNKNOWN', provider_message_id:null|string=null
    try{
      const response=await fetch(`${BASE}/send`,{method:'POST',headers,body:JSON.stringify({senderId,to:[r.to_phone],message:r.message}),signal:AbortSignal.timeout(5000)})
      const body=await response.json().catch(()=>null), ids=body?.data?.messageIds
      if(response.status===202 && body?.success===true && Array.isArray(ids) && ids.length===1 && typeof ids[0]==='string' && ids[0].trim()){status='ACCEPTED';provider_message_id=ids[0]}
      else if([400,401,403,422,429].includes(response.status)&&body?.success===false) status='REJECTED'
    }catch{/* Unknown, not safe to retry. */}
    const {error:e}=await db.from('collection_reminders').update({status,provider_message_id,provider_error:status==='UNKNOWN'?'Reconcile with provider':null}).eq('id',r.id).eq('status','SENDING')
    if(e)writeErrors++
  }
  const {data:reports,error:reportsError}=await db.from('collection_reminders').select('id,provider_message_id').eq('provider','DARSMS').eq('status','ACCEPTED').not('provider_message_id','is',null).order('updated_at').limit(3)
  if(reportsError)writeErrors++
  for(const r of reports??[]){
    try{
      const response=await fetch(`${BASE}/status/${encodeURIComponent(r.provider_message_id)}`,{headers,signal:AbortSignal.timeout(4000)})
      const body=await response.json().catch(()=>null), status=body?.data?.status
      const {error:e}=await db.from('collection_reminders').update({status:response.ok&&body?.success===true&&['DELIVERED','FAILED','REJECTED'].includes(status)?status:'ACCEPTED',delivered_at:status==='DELIVERED'?now():null}).eq('id',r.id).eq('status','ACCEPTED')
      if(e)writeErrors++
    }catch{/* Poll later. */}
  }
  return reply({ processed: rows?.length ?? 0,accepted,unknown,rejected,writeErrors }, writeErrors ? 500 : 200)
})
