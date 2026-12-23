<h1 align="center">promptpay-slip-parser</h1>

<p align="center">
ลูกค้าส่งรูปสลิปมา เขาจ่ายเงินจริงหรือเปล่า<br>
อ่าน QR กันสลิปซ้ำ และยืนยันว่าเงินเข้า จบในคำสั่งเดียว
</p>

<p align="center">
<a href="https://github.com/nuttakulsv/promptpay-slip-parser/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/nuttakulsv/promptpay-slip-parser/actions/workflows/ci.yml/badge.svg"></a>
<img alt="Node.js 20.16 ขึ้นไป และเบราว์เซอร์" src="https://img.shields.io/badge/Node.js-20.16%2B%20%7C%20browser-0f6b5c">
<a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-0f6b5c"></a>
</p>

<p align="center">
<b><a href="https://nuttakulsv.github.io/promptpay-slip-parser/">ลองในเบราว์เซอร์</a></b> ·
<a href="docs/api.md">API</a> ·
<a href="docs/providers.md">ผู้ให้บริการตรวจสลิป</a> ·
<a href="docs/server.md">HTTP service</a> ·
<a href="README.md">English</a>
</p>

![ส่งรูปสลิปเข้า checkSlip ระบบจะหา QR ตรวจข้อมูล กันใช้ซ้ำ และถามผู้ให้บริการ แล้วตอบกลับเป็นสถานะเดียว](docs/hero-th.svg)

## เริ่มใช้งาน

```bash
npm i github:nuttakulsv/promptpay-slip-parser   # ยังไม่ได้ขึ้น npm
```

```js
import { createSlipGuard } from 'promptpay-slip-parser'
import { checkSlip } from 'promptpay-slip-parser/check'
import { SqliteStore } from 'promptpay-slip-parser/server'
import { easySlip } from 'promptpay-slip-parser/verifiers'

const guard = createSlipGuard({ store: await SqliteStore.open('slips.db') }) // จำสลิปที่ใช้แล้ว
const verifier = easySlip({ apiKey: process.env.EASYSLIP_KEY }) // หรือ slipOk, thunder, checkslip, slip2go

const result = await checkSlip(imageBytes, {
  ref: 'order-41',
  guard,
  verifier,
  expect: { amount: 1250, receiverAccount: '123-4-56789-0' },
})

if (result.status === 'paid') await markPaid('order-41') // เรียกซ้ำได้โดยไม่ส่งของสองรอบ
```

ยังไม่มีบัญชีกับผู้ให้บริการ ไม่ต้องใส่ `verifier` กับ `expect` ก็ได้ ยังรู้ธนาคาร เลขอ้างอิง และกันสลิปซ้ำได้ฟรี
แต่สถานะจะเป็น `unverified` แทน `paid`

> [!WARNING]
> **อ่านสลิปได้ ไม่ได้แปลว่าเงินเข้า** รูปแบบ QR เป็นข้อมูลสาธารณะ และ CRC ไม่ใช่ลายเซ็น ใครก็สร้าง QR ที่อ่านผ่านได้
> มีแค่ `paid` เท่านั้นที่แปลว่าผู้ให้บริการยืนยันรายการโอนแล้ว และเพราะผู้ให้บริการปิดบังเลขบัญชีบางส่วน จึงเทียบผู้รับได้เฉพาะหลักที่เห็น ปกติ 4 หลัก

## ทำอะไรได้บ้าง

- **อ่านรูปที่ลูกค้าส่งมาจริง ๆ ได้** ทั้งรูปถ่าย ภาพแคปแชต สลิปที่มี QR สองอัน และโหมดมืด ทดสอบกับสลิปจำลองที่ทำให้ภาพเสีย 9 แบบ
  [อ่านได้ 599 จาก 600 รูป และไม่มีรูปไหนอ่านผิด](docs/robustness.md) แต่รูปถ่ายจริงย่อมอ่านยากกว่านี้
- **สลิปหนึ่งใบ ใช้ได้ออเดอร์เดียว** ส่งใบเดียวกันมาพร้อมกัน 50 ครั้งก็ผ่านแค่ครั้งเดียว ส่วนลูกค้าที่กดส่งซ้ำในออเดอร์เดิมไม่โดนหาว่าโกง
- **ระบบล่มไม่ใช่สลิปปลอม** ถ้าผู้ให้บริการล่ม เครดิตหมด หรือรายการยังใหม่เกินไป จะได้ `pending` ไม่ใช่ `not_found`
- **ใช้ผิดได้ยาก** ถ้าใส่ผู้ให้บริการแล้วไม่บอกยอดเงินกับบัญชีของร้าน `checkSlip` จะไม่ยอมทำงาน
- **ข้อมูลไม่รั่ว** อ่านรูปบนเครื่องของคุณ ติดต่อแค่ผู้ให้บริการที่คุณเลือก และส่งไปแค่ข้อความใน QR
- **ทำ QR PromptPay ได้ด้วย** ทั้งสร้างและอ่าน รวมถึงแปลงบาร์โค้ดบนใบแจ้งหนี้เป็น QR PromptPay

## ธนาคารที่รู้จัก

บอกชื่อไทยและอังกฤษของสถาบันที่เปิดอยู่ 35 แห่ง และ TrueMoney Wallet

> **ธนาคารทั่วไป** · กสิกรไทย · ไทยพาณิชย์ · กรุงเทพ · กรุงไทย · กรุงศรี · ทีทีบี · ออมสิน · เกียรตินาคินภัทร · ซีไอเอ็มบี · ยูโอบี · ทิสโก้ · แลนด์ แอนด์ เฮ้าส์ · ไทยเครดิต · ไอซีบีซี · CLICX
>
> **ธนาคารของรัฐ** · ธ.ก.ส. · อาคารสงเคราะห์ · อิสลาม · EXIM · SME D
>
> **ธนาคารต่างประเทศ** · HSBC · Citibank · Standard Chartered · SMBC · Mizuho · Deutsche Bank · BNP Paribas · Bank of China · และอีก 7 แห่ง

รหัสที่ไม่อยู่ใน[รายการ](docs/banks.md)ก็ยังอ่านได้ แค่มีคำเตือน มีธนาคารใหม่เปิดร้านก็ไม่สะดุด

## ใช้ผ่าน command line

```console
$ npx github:nuttakulsv/promptpay-slip-parser slips/
slips/monday-1.png  ok            KBANK  016275104552BTF04123
slips/monday-2.png  ok            KTB    KTB2610021042000123
slips/monday-3.png  duplicate     KBANK  016275104552BTF04123  same slip as slips/monday-1.png
slips/poster.png    promptpay_qr

4 files: 2 ok, 1 duplicate, 1 not readable
```

ใส่ `--csv` เพื่อเปิดใน Excel หรือ `--json` เพื่อใช้ใน script ส่วน `qr 0812345678 --amount 150 -o qr.png` ใช้สร้าง QR PromptPay

## PHP, Python, Go

รันเป็น [HTTP service ตัวเล็ก ๆ](docs/server.md) แล้วส่งรูปเข้ามา

```console
$ curl -H 'Authorization: Bearer change-me' --data-binary @slip.png 'localhost:8080/v1/check?ref=order-41&amount=1250'
{"status":"paid","slip":{...},"transfer":{"amount":1250,...},"repeated":false}
```

## สร้าง QR PromptPay

```js
import { billBarcodeToPromptPay, createPromptPay, createTrueMoney } from 'promptpay-slip-parser'

createPromptPay({ target: '0812223333', amount: 30 })
createTrueMoney({ mobile: '0812223333', amount: 30, message: 'ขอบคุณครับ' })
billBarcodeToPromptPay('|099999999999990\r111222333444\r\r0') // บาร์โค้ดบนใบแจ้งหนี้
```

ทุกตัวคืนข้อความของ QR เอาไปวาดด้วยไลบรารี QR ตัวไหนก็ได้

## ควรใช้ตัวไหน

เทียบจาก README ของแต่ละโปรเจกต์ เดือนธันวาคม 2026

|                                    | ตัวนี้ | [promptparse](https://github.com/maythiwat/promptparse) | [slipverify](https://github.com/maythiwat/slipverify) |
| ---------------------------------- | :----: | :-----------------------------------------------------: | :---------------------------------------------------: |
| อ่านข้อความใน QR สลิป              |   ✓    |                            ✓                            |                           ✓                           |
| สร้าง QR PromptPay และ TrueMoney   |   ✓    |                            ✓                            |                                                       |
| แก้ tag ไหนก็ได้แล้วเข้ารหัสกลับ   |        |                            ✓                            |                                                       |
| มีเวอร์ชัน PHP และ Rust            |        |                            ✓                            |                                                       |
| หา QR ในรูปภาพ                     |   ✓    |                                                         |                                                       |
| บอกชื่อธนาคาร                      |   ✓    |                                                         |                                                       |
| กันสลิปที่เคยใช้แล้ว               |   ✓    |                                                         |                                                       |
| ถามผู้ให้บริการตรวจสลิป            | 5 เจ้า |                                                         |                  4 เจ้า, SCB, KBank                   |
| ตรวจสลิป TrueMoney กับผู้ให้บริการ |        |                                                         |                           ✓                           |
| เทียบยอดเงินและผู้รับให้           |   ✓    |                                                         |                                                       |
| HTTP service และ command line      |   ✓    |                                                         |                                                       |

ถ้าแค่อยากสร้างหรือแก้ข้อความ QR ใช้ promptparse จะเล็กกว่าและมีคนใช้มาหลายปี ตัวนี้เหมาะเมื่อสิ่งที่ได้มาเป็นรูป
และคำตอบมีผลว่าจะส่งของหรือไม่

## ตัวอย่าง

| ไฟล์                                                   | ทำอะไร                                       |
| ------------------------------------------------------ | -------------------------------------------- |
| [`examples/express`](examples/express/server.js)       | endpoint รับสลิปของร้านค้า                   |
| [`examples/line-webhook.js`](examples/line-webhook.js) | บอท LINE ตอบรูปสลิปเป็นภาษาไทย               |
| [`examples/redis-store.js`](examples/redis-store.js)   | เก็บสลิปที่ใช้แล้วใน Redis สำหรับหลายเครื่อง |
| [`examples/verifiers.js`](examples/verifiers.js)       | ถาม SCB หรือ KBank โดยตรง                    |
| [`examples/browser`](examples/browser)                 | หน้าเดโม ใช้แบบ offline ได้                  |

## คำถามที่พบบ่อย

**ยอดเงินอยู่ไหน** ไม่ได้อยู่ใน QR สลิป ในนั้นมีแค่รหัสธนาคารกับเลขอ้างอิง ยอดเงินได้จากผู้ให้บริการ
ส่วนตัวหนังสือบนรูปใช้พิสูจน์อะไรไม่ได้ ไลบรารีนี้จึงไม่อ่าน

**หา QR ไม่เจอ** LINE กับ Facebook ย่อรูป ให้ขอไฟล์ต้นฉบับ ถ้าใช้ Node.js ลง `npm i sharp` เพิ่ม จะอ่าน WebP ได้และช่วยเรื่องรูปมืด
ถ้ารูปนั้นควรอ่านได้ เปิด issue มาได้เลย แต่เบลอข้อมูลส่วนตัวก่อน

**ทดสอบกับสลิปและบัญชีจริงหรือยัง** ยัง รูปใน repo นี้สร้างขึ้นเองและมีคำว่า SAMPLE ส่วนตัวเชื่อมผู้ให้บริการทดสอบกับคำตอบตามเอกสารเท่านั้น
[ลองกับสลิปจริงของคุณหนึ่งใบก่อน](docs/providers.md)

**ใน QR มีอะไรบ้าง** ดูได้ครบทุกช่องที่ [docs/format.md](docs/format.md) พอสำหรับเขียนตัวอ่านเอง

## พัฒนาต่อ

```bash
npm install
npm test          # รวมการอ่านรูปจริง CLI และ HTTP service
npm run bench     # วัดผลกับรูปที่เสียหาย แล้วเขียน docs/robustness.md ใหม่
npm run demo      # เปิดหน้าเดโมในเครื่อง
```

ส่ง pull request มาได้เลย อ่าน [CONTRIBUTING.md](CONTRIBUTING.md) ก่อน และอย่าแนบสลิปจริงที่ยังอ่านข้อมูลส่วนตัวได้

## ขอบคุณ

โครงสร้างข้อมูลตรวจทานเทียบกับ [promptparse](https://github.com/maythiwat/promptparse) และ
[slipverify](https://github.com/maythiwat/slipverify) ของคุณ Maythiwat Chomchuen ชุดเทสต์ใช้ test vector ที่ promptparse
เผยแพร่ไว้ ไม่ได้คัดลอกโค้ด ส่วนการอ่านรูปใช้ [zxing-wasm](https://github.com/Sec-ant/zxing-wasm)

[MIT](LICENSE)
