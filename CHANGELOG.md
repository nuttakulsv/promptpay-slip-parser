# Changelog

## 0.2.1 - 2026-12-23

- `readSlip` reads photos taken at an angle: one more pass leans the picture back before looking for the QR. Needs a browser, or `sharp` in Node.js
- zxing-wasm 3.1.9, which reads more dark photos on its own, also without `sharp`
- The benchmark now skews pictures to every side. Before, they all leaned the same way

## 0.2.0 - 2026-12-23

Added

- `checkSlip`: read, block reuse, ask the provider and compare amount and receiver in one call
- Adapters for EasySlip, Thunder, SlipOK, Checkslip and Slip2Go, and `firstAvailable` to fall back to a second one. Written from public documentation, not yet run against live accounts
- `serve`: an HTTP service with `/v1/check`, `/v1/read`, `/v1/claim` and `/v1/release`. Dockerfile included
- `SqliteStore`: used slips in a file that survives restarts (Node.js 22.13+)
- The command line reads folders, finds slips that were sent twice and writes CSV
- `parseBillBarcode`, `createBillBarcode`, `billBarcodeToPromptPay` and `createTrueMoney`
- `readSlip` tries up to three passes, which rescues dark and noisy photos. Measured in [docs/robustness.md](docs/robustness.md)
- WebP and AVIF in Node.js when `sharp` is installed

Changed

- `guard.claim(slip, ref)`: a retry for the same order returns `repeated: true` instead of `duplicate`, and duplicates report `usedBy`
- `guard.release(slip, claimId)` undoes only that claim. A late release can no longer free a slip that another order has taken since
- `SlipStore` methods receive the owner of a claim, so custom stores need a small update. See `examples/redis-store.js`
- `expect.receiverPromptPay` for shops that receive on a PromptPay id. Both receiver options take a list
- Used slips are remembered for 10 years by default, not 30 days: an old slip is still a real one
- `verifySlip` refuses an answer about another reference or sending bank
- `parseSlip` refuses payloads that contain the same tag twice
- `matchesAccount` needs at least three visible digits
- 010 MUFG and 079 ANZ are marked as closed, and 065 Thanachart is known again for old slips
- Needs Node.js 20.16

Fixed

- Node.js downloaded the WebAssembly file from a CDN on first use. It is now read from the installed package
- WebP was documented for Node.js but never worked. It now says that `sharp` is needed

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
