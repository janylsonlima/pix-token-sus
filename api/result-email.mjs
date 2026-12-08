import { timingSafeEqual } from 'node:crypto';
import { retryPendingEmails } from '../lib/result-email.mjs';

export default {
  async fetch(request) {
    if (request.method !== 'GET') return new Response(null,{status:405});
    const secret = process.env.CRON_SECRET;
    const expected = Buffer.from('Bearer '+(secret || ''));
    const received = Buffer.from(request.headers.get('Authorization') || '');
    if (!secret || received.length !== expected.length || !timingSafeEqual(received,expected)) {
      return new Response(null,{status:401});
    }
    try { return Response.json(await retryPendingEmails()); }
    catch { return Response.json({error:'Fila temporariamente indisponível.'},{status:503}); }
  }
};
