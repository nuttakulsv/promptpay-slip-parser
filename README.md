<h1 align="center">promptpay-slip-parser</h1>

<p align="center">
A customer sends a picture of a Thai transfer slip. Did they really pay?<br>
Read the QR, block reused slips and confirm the money, in one call.
</p>

<p align="center">
<a href="https://github.com/nuttakulsv/promptpay-slip-parser/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/nuttakulsv/promptpay-slip-parser/actions/workflows/ci.yml/badge.svg"></a>
<img alt="Node.js 20.16+ and browsers" src="https://img.shields.io/badge/Node.js-20.16%2B%20%7C%20browser-0f6b5c">
<a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-0f6b5c"></a>
</p>

<p align="center">
<b><a href="https://nuttakulsv.github.io/promptpay-slip-parser/">Try it in your browser</a></b> ·
<a href="docs/api.md">API</a> ·
<a href="docs/providers.md">Providers</a> ·
<a href="docs/server.md">HTTP service</a> ·
<a href="README.th.md">ภาษาไทย</a>
</p>

![A slip image goes into checkSlip, which finds the QR, checks it, blocks reuse and asks the provider. One status comes out.](docs/hero-en.svg)

## Quick start

```bash
npm i github:nuttakulsv/promptpay-slip-parser   # not on npm yet
```

```js
import { createSlipGuard } from 'promptpay-slip-parser'
import { checkSlip } from 'promptpay-slip-parser/check'
import { SqliteStore } from 'promptpay-slip-parser/server'
import { easySlip } from 'promptpay-slip-parser/verifiers'

const guard = createSlipGuard({ store: await SqliteStore.open('slips.db') }) // remembers used slips
const verifier = easySlip({ apiKey: process.env.EASYSLIP_KEY }) // or slipOk, thunder, checkslip, slip2go

const result = await checkSlip(imageBytes, {
  ref: 'order-41',
  guard,
  verifier,
  expect: { amount: 1250, receiverAccount: '123-4-56789-0' },
})

if (result.status === 'paid') await markPaid('order-41') // safe to run twice
```

No provider account yet? Leave out `verifier` and `expect`. You still get the bank, the reference and the duplicate
check for free, and the status is `unverified` instead of `paid`.

> [!WARNING]
> **A readable slip is not a payment.** The QR format is public and its checksum is not a signature, so anybody can
> make a QR that parses. Only `paid` means that a provider confirmed the transfer. Providers mask account numbers, so
> the receiver is compared on the digits they show, usually four.

## What you get

- **Reads real-world pictures.** Photos, chat screenshots, two QR codes on one slip, dark mode. In the
  [synthetic benchmark](docs/robustness.md), 600 slips damaged in nine ways, 599 were read and none was read wrong. Real photos will be harder.
- **One slip, one order.** Fifty requests with the same slip at the same moment: one wins. A customer who retries
  the same order is not called a cheat.
- **An outage is not a fraud.** If the provider is down, out of credit or too early, the answer is `pending`, never
  `not_found`.
- **Hard to use wrongly.** With a provider, `checkSlip` refuses to run without the amount and your own account.
- **Private.** Pictures are decoded on your machine. Only the provider you choose is contacted, with the QR text.
- **PromptPay QR codes too.** Make and read them, and turn paper-bill barcodes into a PromptPay QR.

## Banks

Slips from 35 active Thai institutions are named, in Thai and English, plus TrueMoney Wallet:

> **Everyday banks** · KBANK · SCB · BBL · KTB · BAY · TTB · GSB · KKP · CIMBT · UOBT · TISCO · LHBANK · TCRB · ICBCT · CLICX
>
> **State banks** · BAAC · GHB · IBANK · EXIM · SME D
>
> **Foreign banks** · HSBC · Citibank · Standard Chartered · SMBC · Mizuho · Deutsche Bank · BNP Paribas · Bank of China · and 7 more

A code that is not on the [list](docs/banks.md) still parses, with a warning. New banks do not break your shop.

## Command line

```console
$ npx github:nuttakulsv/promptpay-slip-parser slips/
slips/monday-1.png  ok            KBANK  016275104552BTF04123
slips/monday-2.png  ok            KTB    KTB2610021042000123
slips/monday-3.png  duplicate     KBANK  016275104552BTF04123  same slip as slips/monday-1.png
slips/poster.png    promptpay_qr

4 files: 2 ok, 1 duplicate, 1 not readable
```

Add `--csv` for a spreadsheet or `--json` for a script. `qr 0812345678 --amount 150 -o qr.png` makes a PromptPay QR.

## PHP, Python, Go

Run it as a [small HTTP service](docs/server.md) and send it the picture:

```console
$ curl -H 'Authorization: Bearer change-me' --data-binary @slip.png 'localhost:8080/v1/check?ref=order-41&amount=1250'
{"status":"paid","slip":{...},"transfer":{"amount":1250,...},"repeated":false}
```

## Make a PromptPay QR

```js
import { billBarcodeToPromptPay, createPromptPay, createTrueMoney } from 'promptpay-slip-parser'

createPromptPay({ target: '0812223333', amount: 30 })
createTrueMoney({ mobile: '0812223333', amount: 30, message: 'Thank you' })
billBarcodeToPromptPay('|099999999999990\r111222333444\r\r0') // the barcode on a paper bill
```

Each returns the QR text. Draw it with any QR library.

## Which library do you need?

From each project's README, December 2026:

|                                         | this library | [promptparse](https://github.com/maythiwat/promptparse) | [slipverify](https://github.com/maythiwat/slipverify) |
| --------------------------------------- | :----------: | :-----------------------------------------------------: | :---------------------------------------------------: |
| Parse the QR text of a slip             |      ✓       |                            ✓                            |                           ✓                           |
| Make PromptPay and TrueMoney QR         |      ✓       |                            ✓                            |                                                       |
| Edit any tag of a QR and encode it back |              |                            ✓                            |                                                       |
| PHP and Rust ports                      |              |                            ✓                            |                                                       |
| Find the QR in a picture                |      ✓       |                                                         |                                                       |
| Name the bank                           |      ✓       |                                                         |                                                       |
| Block a slip that was used before       |      ✓       |                                                         |                                                       |
| Ask a slip checking service             |  5 services  |                                                         |                4 services, SCB, KBank                 |
| Look up TrueMoney slips                 |              |                                                         |                           ✓                           |
| Compare amount and receiver for you     |      ✓       |                                                         |                                                       |
| HTTP service and command line           |      ✓       |                                                         |                                                       |

If you only need to build or edit QR text, promptparse is smaller and has been used for years. Use this one when the
input is a picture and the result decides whether you ship.

## Examples

| File                                                   | What it shows                               |
| ------------------------------------------------------ | ------------------------------------------- |
| [`examples/express`](examples/express/server.js)       | Upload endpoint for a shop                  |
| [`examples/line-webhook.js`](examples/line-webhook.js) | LINE bot that answers slip pictures in Thai |
| [`examples/redis-store.js`](examples/redis-store.js)   | Used slips in Redis, for several servers    |
| [`examples/verifiers.js`](examples/verifiers.js)       | Asking SCB or KBank directly                |
| [`examples/browser`](examples/browser)                 | The demo page, works offline                |

## Questions

**Where is the amount?** Not in the slip QR. It has only the bank code and the reference. The amount comes from the
provider, and the text printed on the picture proves nothing, so this library does not read it.

**The QR is not found.** LINE and Facebook shrink pictures; ask for the original. In Node.js, `npm i sharp` adds
WebP and a pass that helps with dark photos. If a picture should work, open an issue, but blur the personal data.

**Did you test with real slips and accounts?** No. The pictures in this repository are generated and marked SAMPLE,
and the provider adapters were tested against documented responses only. [Try one real slip first](docs/providers.md).

**What is inside the QR?** [docs/format.md](docs/format.md) has every field, enough to write your own parser.

## Development

```bash
npm install
npm test          # includes real image decoding, the CLI and the HTTP service
npm run bench     # score damaged slips and rewrite docs/robustness.md
npm run demo      # the browser demo on localhost
```

Pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). Never attach a real slip with readable personal data.

## Acknowledgements

The payload layouts were checked against [promptparse](https://github.com/maythiwat/promptparse) and
[slipverify](https://github.com/maythiwat/slipverify) by Maythiwat Chomchuen. Published test vectors from promptparse
are used in the test suite; no code was copied. Pictures are decoded by
[zxing-wasm](https://github.com/Sec-ant/zxing-wasm).

[MIT](LICENSE)
