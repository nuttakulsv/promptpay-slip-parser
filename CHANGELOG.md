# Changelog

## 0.2.0 - unreleased

- `promptpay-slip-parser serve`: an HTTP service with `/v1/read`, `/v1/claim` and `/v1/release`, so any language can use the parser and the duplicate check. API key, upload and pixel limits, clean shutdown. Dockerfile included
- `SqliteStore`: used slips in a file that survives restarts and can be shared by several processes (Node.js 22.13+)
- `guard.claim(slip, ref)`: a retry for the same order returns `repeated: true` instead of `duplicate`; duplicates report `usedBy`
- `readSlip` tries a second binarizer when it finds nothing, which rescues dark, noisy photos. Measured in [docs/robustness.md](docs/robustness.md)
- Custom stores keep working. `SlipStore.claim` and `release` receive an optional `ref`, and `holder` is optional

## 0.1.0 - 2026-10-02

First release.

- `parseSlip` for bank Slip Verify mini-QR and TrueMoney Wallet slips, with CRC check and padding of short CRCs
- `readSlip` / `readQrCodes` to find QR codes in PNG, JPEG, WebP, GIF and BMP images (Node and browser)
- `createSlipGuard` with an atomic in-memory store to block reused slips
- `verifySlip`, `checkTransfer` and `matchesAccount` to compare bank API answers with what you expect
- `parsePromptPay`, `createPromptPay` and `createBillPayment` for PromptPay payment QR codes
- Bank table with 37 BOT institution codes
- CLI: read slips from files, arguments or stdin; make PromptPay QR images
- Browser demo that decodes slips without uploading them
