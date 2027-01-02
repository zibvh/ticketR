import { accessKeyFor } from './tickets.mjs';
export const mailEscape = value =>
  String(value ?? '').replace(
    /[&<>\"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' })[c]
  );
export async function sendTicketEmail(ticket, accessKey, baseUrl) {
  if (!process.env.RESEND_API_KEY || !process.env.TICKETR_FROM_EMAIL) return false;
  try {
    const url = `${baseUrl}/html/ticket.html?id=${ticket.id}&access=${accessKey}`;
    const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#171412"><h1 style="color:#ff5949">Your ticket is ready.</h1><p>You're going to <strong>${mailEscape(ticket.eventTitle)}</strong>.</p><p><strong>Attendee:</strong> ${mailEscape(ticket.ownerName)}<br><strong>Ticket:</strong> ${mailEscape(ticket.ticketTypeName)}<br><strong>Date:</strong> ${mailEscape(ticket.eventDate)}<br><strong>Venue:</strong> ${mailEscape(ticket.eventVenue || 'See event details')}</p><p><a href="${url}" style="display:inline-block;background:#ff5949;color:#171412;padding:14px 20px;text-decoration:none;font-weight:bold">Open your ticket</a></p><p><strong>Your permanent 12-character entry code:</strong> ${mailEscape(ticket.entryCode || 'Open your ticket to view your entry code')}</p><p>Your QR code and 12-character entry code work once. Do not share them.</p><p>ticketR · A Creovah product</p></div>`;
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.TICKETR_FROM_EMAIL,
        to: [ticket.ownerEmail],
        reply_to: 'useticketr@gmail.com',
        subject: `Your ticket for ${ticket.eventTitle}`,
        html
      })
    });
    if (!r.ok) {
      console.error('Ticket email failed', await r.text());
      return false;
    }
    return true;
  } catch (error) {
    console.error('Ticket email unavailable; ticket remains issued.', error);
    return false;
  }
}
// Sale notices for the organiser and the platform owner. A mail failure never affects the tickets.
export async function sendMail(to, subject, lines) {
  if (!to || !process.env.RESEND_API_KEY || !process.env.TICKETR_FROM_EMAIL) return;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.TICKETR_FROM_EMAIL,
        to: [to],
        reply_to: 'useticketr@gmail.com',
        subject,
        html: `<div style="font-family:Arial,sans-serif;color:#171412">${lines.map(l => `<p>${mailEscape(l)}</p>`).join('')}</div>`
      })
    });
    if (!r.ok) console.error('Sale email failed', await r.text());
  } catch (error) {
    console.error('Sale email unavailable', error);
  }
}
export async function emailSale(database, saved, e, paystackFee) {
  try {
    const organiser = await database.collection('users').findOne({ _id: e.organizerUid });
    const naira = k => `NGN ${(k / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`;
    const fee = saved.platformFee || 0,
      sale = [
        `Event: ${e.title}`,
        `Tickets: ${saved.quantity}`,
        `Buyer paid: ${naira(saved.amount)}`,
        `Reference: ${saved.reference}`
      ];
    await Promise.all([
      sendMail(organiser?.email, `New sale: ${e.title}`, [
        ...sale,
        `Your share: ${naira(saved.amount - fee - paystackFee)}`
      ]),
      sendMail(
        process.env.PLATFORM_EMAIL || 'useticketr@gmail.com',
        `ticketR fee: ${naira(fee)} from ${e.title}`,
        [...sale, `Your fee: ${naira(fee)}`]
      )
    ]);
  } catch (error) {
    console.error('Sale email unavailable', error);
  }
}
export async function emailTickets(rows, baseUrl) {
  const sent = await Promise.all(
    rows.map(t => sendTicketEmail({ ...t, id: String(t._id) }, accessKeyFor(String(t._id)), baseUrl))
  );
  return sent.filter(Boolean).length;
}
