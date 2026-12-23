import express from 'express'
import multer from 'multer'
import { createSlipGuard } from 'promptpay-slip-parser'
import { checkSlip } from 'promptpay-slip-parser/check'
import { SqliteStore } from 'promptpay-slip-parser/server'
import { easySlip } from 'promptpay-slip-parser/verifiers'

const app = express()
app.disable('x-powered-by')
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } })

// Used slips are kept in a file. With several machines, use a shared store (../redis-store.js).
const guard = createSlipGuard({ store: await SqliteStore.open('slips.db') })

// Without a key the example still runs, but nobody confirms that the money arrived.
const { EASYSLIP_KEY, RECEIVER_ACCOUNT } = process.env
const orders = new Map([['42', { amount: 1250 }]]) // your database

const HTTP_STATUS = { paid: 200, unverified: 202, pending: 202, duplicate: 409 }

app.post('/orders/:id/slip', upload.single('slip'), async (req, res) => {
  const order = orders.get(req.params.id)
  if (!order) return res.status(404).json({ error: 'No such order' })
  if (!req.file) return res.status(400).json({ error: 'Send the slip image in the "slip" field' })

  const result = await checkSlip(req.file.buffer, {
    ref: req.params.id,
    guard,
    ...(EASYSLIP_KEY && {
      verifier: easySlip({ apiKey: EASYSLIP_KEY }),
      expect: { amount: order.amount, receiverAccount: RECEIVER_ACCOUNT, maxAgeMinutes: 60 },
    }),
  })

  if (result.status === 'pending') console.error(result.error) // provider down: check again later
  // Send the customer the outcome, not the provider's data about the sender.
  const { status, code, problems } = result
  res.status(HTTP_STATUS[status] ?? 422).json({ status, code, problems })
})

const port = Number(process.env.PORT ?? 3000)
app.listen(port, () => console.log(`listening on http://localhost:${port}`))
