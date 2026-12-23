# Slip checking services

A slip QR holds a bank code and a reference. Only a bank, or a service connected to one, can say whether
the money moved. These adapters are in `promptpay-slip-parser/verifiers`:

| Adapter     | Service                                          | You need                                | Time of transfer |
| ----------- | ------------------------------------------------ | --------------------------------------- | ---------------- |
| `easySlip`  | [EasySlip](https://document.easyslip.com) API v2 | API key                                 | yes              |
| `thunder`   | [Thunder](https://document.thunder.in.th) API v2 | API key                                 | yes              |
| `slipOk`    | [SlipOK](https://slipok.com/api-documentation)   | API key and branch id                   | yes              |
| `checkslip` | [Checkslip](https://checkslip.com/en/docs)       | API key                                 | yes              |
| `slip2go`   | [Slip2Go](https://slip2go.com/guide)             | Secret key and the URL in the dashboard | no, see below    |

> [!IMPORTANT]
> The adapters are written from each provider's public documentation (December 2026) and tested against
> responses in that format. They have **not** been run against live accounts. Try one real slip of your own
> before you rely on an adapter, and open an issue if the answer looks different.

This project is not affiliated with any of these companies.

## What an adapter guarantees

- `null` means the provider said there is no such transfer, or that the slip is forged. Nothing else becomes `null`.
- Everything that is not an answer throws a `VerifierError`: no connection, a bank that is down, a slip that is
  too new to be visible, no credit left, a wrong key. `checkSlip` turns that into `pending`, so an outage never
  looks like a fake slip.
- `error.reason` is `unavailable`, `too-early`, `quota`, `auth`, `unsupported` or `unexpected`, and
  `error.providerCode` is the provider's own code.
- A response without a usable amount or reference is an error, never a transfer of 0.

## Two providers

```js
import { easySlip, firstAvailable, slipOk } from 'promptpay-slip-parser/verifiers'

const verifier = firstAvailable(
  easySlip({ apiKey: process.env.EASYSLIP_KEY }),
  slipOk({ apiKey: process.env.SLIPOK_KEY, branchId: process.env.SLIPOK_BRANCH }),
)
```

The second one is asked only when the first cannot answer. "No such transfer" is an answer.

## Slip2Go has no time

Its documentation does not say whether the `Z` in `dateTime` means UTC or Bangkok time. Being seven hours wrong
is worse than not knowing, so the adapter leaves `paidAt` out and `maxAgeMinutes` always reports a problem.

## Your own provider, or a bank

A verifier is one function: `(slip) => Promise<Transfer | null>`. `transRef` is required and must be the bank's own
value, not a copy of `slip.transRef`: it proves that the answer is about this slip.

```js
const verifier = async (slip) => {
  const res = await fetch(`https://bank.example/transfers/${slip.sendingBank}/${slip.transRef}`)
  if (res.status === 404) return null // be sure this can only mean "no such transfer"
  if (!res.ok) throw new Error(`Bank API ${res.status}`)
  const t = await res.json()
  return {
    transRef: t.ref,
    amount: t.amount,
    paidAt: new Date(t.time),
    receiver: { account: t.to },
  }
}
```

[`examples/verifiers.js`](../examples/verifiers.js) maps the SCB and KBank Open APIs. They stay examples: SCB
documents its endpoint for QR 30 payments only, and KBank's specification is behind a login.
