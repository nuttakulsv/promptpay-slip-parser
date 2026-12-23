// LINE Official Account bot: the customer sends a slip image in chat, the bot
// reads the QR, blocks reused slips and replies. No dependencies besides this package.
//
//   LINE_CHANNEL_SECRET=... LINE_CHANNEL_ACCESS_TOKEN=... node examples/line-webhook.js
//
// Set the webhook URL in the LINE Developers console to https://your-host/webhook.

import { createHmac, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { checkSlip } from 'promptpay-slip-parser/check'

const secret = process.env.LINE_CHANNEL_SECRET
const token = process.env.LINE_CHANNEL_ACCESS_TOKEN
if (!secret || !token) throw new Error('Set LINE_CHANNEL_SECRET and LINE_CHANNEL_ACCESS_TOKEN')

const REPLY = {
  paid: 'ได้รับยอดโอนเรียบร้อยแล้วครับ',
  unverified: 'ได้รับสลิปแล้ว กำลังตรวจสอบยอดเงินครับ',
  pending: 'ได้รับสลิปแล้ว ระบบธนาคารตอบช้า จะแจ้งผลอีกครั้งครับ',
  duplicate: 'สลิปนี้เคยใช้แจ้งชำระแล้วครับ',
  not_found: 'ยังไม่พบรายการโอนนี้ รบกวนรอสักครู่แล้วส่งใหม่อีกครั้งครับ',
  mismatch: 'ยอดเงินหรือบัญชีผู้รับไม่ตรงกับออเดอร์ รบกวนตรวจสอบอีกครั้งครับ',
  unreadable: 'สลิปนี้อ่านไม่ได้หรือข้อมูลไม่ถูกต้อง รบกวนตรวจสอบอีกครั้งครับ',
  NO_QR_FOUND: 'ไม่พบ QR บนสลิป รบกวนส่งรูปสลิปเต็มใบอีกครั้งครับ',
  PROMPTPAY_QR: 'รูปนี้เป็น QR สำหรับจ่ายเงิน รบกวนส่งรูปสลิปหลังโอนครับ',
}

createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/webhook') return res.writeHead(404).end()

  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const body = Buffer.concat(chunks)

  if (!validSignature(body, req.headers['x-line-signature'])) return res.writeHead(401).end()
  res.writeHead(200).end()

  for (const event of JSON.parse(body.toString()).events ?? []) {
    if (event.type === 'message' && event.message.type === 'image') {
      handleImage(event).catch((err) => console.error(err))
    }
  }
}).listen(Number(process.env.PORT ?? 3000))

async function handleImage(event) {
  const image = await fetch(`https://api-data.line.me/v2/bot/message/${event.message.id}/content`, {
    headers: { authorization: `Bearer ${token}` },
  })
  // The message id stands in for an order id. Add a verifier and what you expect to get "paid":
  // { verifier: slipOk({ apiKey, branchId }), expect: { amount, receiverAccount } }
  const result = await checkSlip(new Uint8Array(await image.arrayBuffer()), {
    ref: event.message.id,
  })
  const text = REPLY[result.code] ?? REPLY[result.status]

  await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ replyToken: event.replyToken, messages: [{ type: 'text', text }] }),
  })
}

function validSignature(body, signature) {
  if (typeof signature !== 'string') return false
  const expected = createHmac('sha256', secret).update(body).digest()
  const given = Buffer.from(signature, 'base64')
  return given.length === expected.length && timingSafeEqual(given, expected)
}
