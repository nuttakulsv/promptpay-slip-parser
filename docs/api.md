# API

The core has no dependencies and runs anywhere. `/image` and `/check` add zxing-wasm. `/server` is for Node.js.

## `promptpay-slip-parser/check`

`checkSlip(input, { ref, guard?, verifier?, expect? })` takes an image or the QR text. `ref` is your order id.
With a `verifier`, `expect.amount` and a receiver are required.

| `status`     | Meaning                                                           | Is the slip still reserved for this order? |
| ------------ | ----------------------------------------------------------------- | ------------------------------------------ |
| `paid`       | The provider confirmed it, amount and receiver match              | yes                                        |
| `unverified` | Readable and new, but there is no `verifier`                      | yes                                        |
| `pending`    | The provider could not answer. `error` says why. Call again later | yes                                        |
| `duplicate`  | Another order used it. `usedBy` is that order                     | no, it belongs to the other one            |
| `not_found`  | The provider knows no such transfer: fake, or very new            | no                                         |
| `mismatch`   | A real transfer, but not this payment. See `problems`             | no                                         |
| `unreadable` | No usable slip in the picture. See `code`                         | no                                         |

`expect` takes:

| Field               | Meaning                                                                                  |
| ------------------- | ---------------------------------------------------------------------------------------- |
| `amount`            | Exact amount in baht                                                                     |
| `receiverAccount`   | Your bank account number, or a list                                                      |
| `receiverPromptPay` | Your PromptPay id, or a list. Used when the provider returns no account or you gave none |
| `maxAgeMinutes`     | Refuse older transfers                                                                   |

Providers return masked values such as `xxx-x-x5678-x`, so a match covers only the visible digits. Give the account
when you know it, and both when customers can pay either way.

The transfer must also have the reference and sending bank of the slip that was read, or the result is `mismatch`.

`paid` has `repeated: false` exactly once per slip. A retry for the same order says `repeated: true`. Still make the
step that ships run once per order, because your process can stop between the answer and the shipping.

## `promptpay-slip-parser`

| Function                                                       | Returns                                                               |
| -------------------------------------------------------------- | --------------------------------------------------------------------- |
| `parseSlip(text)`                                              | `{ ok: true, slip }` or `{ ok: false, code, message, slip? }`         |
| `slipKey(slip)`                                                | Stable key for one transfer, `bank:004:016275104552BTF04123`          |
| `createSlipGuard({ store?, ttlSeconds?, prefix? })`            | `{ claim(slip, ref?), release(slip, claimId?), confirm(slip, ref?) }` |
| `verifySlip(slip, verifier, expect?)`                          | `{ ok: true, transfer }` or `{ ok: false, reason, problems? }`        |
| `checkTransfer(transfer, expect)`                              | List of problems, empty when the transfer matches                     |
| `matchesAccount(masked, account)`                              | `true` if `xxx-x-x5678-x` fits `123-4-55678-9`                        |
| `parsePromptPay(text)`                                         | `{ ok: true, qr }` with recipient, biller, amount, message            |
| `createPromptPay({ target, amount?, type? })`                  | QR text for a mobile number, 13-digit id or 15-digit e-wallet         |
| `createBillPayment({ billerId, ref1, ref2?, ref3?, amount? })` | QR text for a bill (tag 30)                                           |
| `createTrueMoney({ mobile, amount?, message? })`               | QR text for a TrueMoney Wallet                                        |
| `parseBillBarcode`, `createBillBarcode`                        | The barcode on paper bills (Bank of Thailand standard)                |
| `billBarcodeToPromptPay(text)`                                 | The same bill as a PromptPay QR                                       |
| `getBank(code)`, `banks`                                       | Bank by its 3-digit code. `closed` is set for banks that merged       |
| `decodeTlv`, `encodeTlv`, `crc16`                              | Low-level helpers                                                     |

A `BankSlip` has `kind: 'bank'`, `sendingBank`, `bank?`, `transRef`, `country?`, `crc`, `raw` and `warnings`.
A `TrueMoneySlip` has `kind: 'truemoney'`, `eventType`, `transactionId`, `date` (DDMMYYYY), `crc`, `raw` and
`warnings`.

### Blocking reused slips yourself

```js
const guard = createSlipGuard({ store: await SqliteStore.open('slips.db') })

await guard.claim(slip, 'order-41') // { ok: true, key, claimId }
await guard.claim(slip, 'order-41') // the same with repeated: true
await guard.claim(slip, 'order-42') // { ok: false, reason: 'duplicate', usedBy: 'order-41' }
```

`claim` is atomic: fifty requests with one slip at the same moment get exactly one new claim. Slips are remembered
for 10 years by default. `confirm` marks a slip as paid, which `release` does not undo. The default store is in memory, for one process and until it restarts. Others:

- `SqliteStore` from `/server`: a file on one machine (Node.js 22.13+)
- [`examples/redis-store.js`](../examples/redis-store.js): several machines
- a unique index on `(sending_bank, trans_ref)` in your payments table: best, if you have one

### Error codes

| Code                | Meaning                                                                   |
| ------------------- | ------------------------------------------------------------------------- |
| `NO_QR_FOUND`       | No QR code in the image                                                   |
| `UNSUPPORTED_IMAGE` | Not a picture this runtime can open. The message says what to do          |
| `CRC_MISMATCH`      | Laid out like a slip, but the checksum is wrong. `slip` has what was read |
| `PROMPTPAY_QR`      | A payment QR, not a slip. The customer probably sent the wrong picture    |
| `NOT_A_SLIP`        | Valid TLV, but not the slip layout                                        |
| `MALFORMED`         | Not TLV at all: a URL, plain text, another kind of QR                     |
| `EMPTY`             | Empty text                                                                |

## `promptpay-slip-parser/image`

| Function             | Returns                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------- |
| `readSlip(image)`    | Same result as `parseSlip` plus `codes`: every QR found, its text, position and parse result |
| `readQrCodes(image)` | Every QR code in the image with its position                                                 |
| `setWasmUrl(url)`    | Where browsers load `zxing_reader.wasm` from                                                 |

`image` is a `Uint8Array`, `Buffer`, `ArrayBuffer`, `Blob`, `File` or `ImageData`.

| Format              | Browser                       | Node.js             |
| ------------------- | ----------------------------- | ------------------- |
| PNG, JPEG, GIF, BMP | yes                           | yes                 |
| WebP, AVIF          | yes                           | after `npm i sharp` |
| HEIC                | where the browser can show it | if your `sharp` can |

With `sharp` installed, Node.js also gets a third pass that [rescues dark, noisy photos](robustness.md).

Node.js reads the WebAssembly file from the installed package and never downloads it. Browsers load it from
jsDelivr on first use (930 KB, 400 KB gzipped). To serve it yourself:

```js
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url' // Vite, or copy the file to /public
setWasmUrl(wasmUrl)
```

## `promptpay-slip-parser/verifiers`

`easySlip`, `thunder`, `slipOk`, `checkslip`, `slip2go`, `firstAvailable` and `VerifierError`. See
[providers.md](providers.md).

## `promptpay-slip-parser/server`

| Function                                                                                  | Returns                                 |
| ----------------------------------------------------------------------------------------- | --------------------------------------- |
| `createSlipServer({ store, apiKey?, verify?, maxBytes?, maxPixels?, ttlSeconds?, log? })` | A `node:http` server, not listening yet |
| `SqliteStore.open(path)`                                                                  | Promise of a file-backed store          |

## Command line

```
promptpay-slip-parser <image | payload | -> [--json]
promptpay-slip-parser <folder | image...> [--csv | --json]
promptpay-slip-parser qr <mobile | id> [--amount <baht>] [-o file.png|file.svg]
promptpay-slip-parser serve [--port 8080] [--host 127.0.0.1] [--db slips.db]
```

Exit codes: `0` slip OK, `1` no slip found, `2` usage or file error, `3` CRC mismatch. For several files, `0` means
all readable and all different.
