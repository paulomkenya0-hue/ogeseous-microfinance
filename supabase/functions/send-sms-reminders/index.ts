// Supabase Edge Function: send-sms-reminders
//
// Reads TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_MESSAGE_SERVICE_SID from Supabase Secrets.
// Never import a service-role key or any Twilio secret in src/. The function may be invoked manually
// or by a scheduler in Supabase Dashboard; this repository does not assume pg_cron exists.

import { createClient } from 'npm:@supabase/supabase-js@2.45.0'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !serviceKey) {
    return json({ error: 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured' }, 500)
  }

  const accountSid = Deno.env.get('TWILIO_ACCOUNT_SID')?.trim()
  const authToken = Deno.env.get('TWILIO_AUTH_TOKEN')?.trim()
  const messageServiceSid = Deno.env.get('TWILIO_MESSAGE_SERVICE_SID')?.trim()

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  if (!accountSid || !authToken || !messageServiceSid) {
    // There is deliberately no provider call here. Claimed rows are left QUEUED? We mark the queue
    // as NOT_CONFIGURED and preserve it as an auditable attempt result, rather than quietly dropping
    // the operator's request.
    const { data: claimed, error: claimError } = await supabase.rpc('claim_sms_reminders', { p_limit: 100 })
    if (claimError) return json({ error: claimError.message }, 500)

    for (const row of claimed ?? []) {
      await supabase.rpc('complete_sms_reminder', {
        p_id: row.reminder_id,
        p_status: 'NOT_CONFIGURED',
        p_error: 'Twilio secrets are not configured',
      })
    }

    return json({
      configured: false,
      processed: (claimed ?? []).length,
      message: 'Twilio secrets are not configured; no SMS was sent',
    })
  }

  const { data: enabledSetting, error: settingError } = await supabase
    .from('app_settings')
    .select('value')
    .eq('key', 'sms_enabled')
    .maybeSingle()
  if (settingError) return json({ error: settingError.message }, 500)

  if (enabledSetting?.value !== 'true') {
    const { data: claimed, error: claimError } = await supabase.rpc('claim_sms_reminders', { p_limit: 100 })
    if (claimError) return json({ error: claimError.message }, 500)
    for (const row of claimed ?? []) {
      await supabase.rpc('complete_sms_reminder', {
        p_id: row.reminder_id,
        p_status: 'NOT_CONFIGURED',
        p_error: 'sms_enabled is false',
      })
    }
    return json({ configured: true, enabled: false, processed: (claimed ?? []).length })
  }

  const { data: claimed, error: claimError } = await supabase.rpc('claim_sms_reminders', { p_limit: 100 })
  if (claimError) return json({ error: claimError.message }, 500)

  let sent = 0
  let failed = 0

  for (const row of claimed ?? []) {
    const basic = btoa(`${accountSid}:${authToken}`)
    const body = new URLSearchParams({
      MessagingServiceSid: messageServiceSid,
      To: row.phone,
      Body: row.message,
    })

    try {
      const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      })

      const result = await response.json().catch(() => ({}))
      if (!response.ok) {
        const twilioError = typeof result.message === 'string'
          ? result.message.slice(0, 1000)
          : `Twilio returned HTTP ${response.status}`
        await supabase.rpc('complete_sms_reminder', {
          p_id: row.reminder_id,
          p_status: 'FAILED',
          p_error: twilioError,
        })
        failed += 1
      } else {
        await supabase.rpc('complete_sms_reminder', {
          p_id: row.reminder_id,
          p_status: 'SENT',
          p_provider_message_id: typeof result.sid === 'string' ? result.sid : null,
        })
        sent += 1
      }
    } catch (error) {
      await supabase.rpc('complete_sms_reminder', {
        p_id: row.reminder_id,
        p_status: 'FAILED',
        p_error: error instanceof Error ? error.message.slice(0, 1000) : 'Twilio request failed',
      })
      failed += 1
    }
  }

  return json({ configured: true, enabled: true, processed: (claimed ?? []).length, sent, failed })
})
