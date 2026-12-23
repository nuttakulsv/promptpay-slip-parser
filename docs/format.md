# What is inside the QR

Both slip and payment QR codes use EMVCo-style TLV: a 2-digit tag id, a 2-digit length, then the value. Templates nest the same way.

## Bank slip (Slip Verify mini-QR)

```
00 41 [00 06 000001] [01 03 014] [02 20 00111222233344ABCD12]   51 02 TH   91 04 17DF
```

| Tag | Sub | Meaning                                                      |
| --- | --- | ------------------------------------------------------------ |
| 00  |     | Root template                                                |
|     | 00  | API id, always `000001`                                      |
|     | 01  | Sending bank code (3 digits, BOT)                            |
|     | 02  | Transaction reference (`transRef`)                           |
| 51  |     | Country code, `TH`                                           |
| 91  |     | CRC-16/CCITT-FALSE of everything before it, including `9104` |

Some bank apps drop leading zeros from the CRC (`9104ABC` instead of `91040ABC`). The parser pads it back and adds a warning.

## TrueMoney Wallet slip

| Tag | Sub | Meaning                                  |
| --- | --- | ---------------------------------------- |
| 00  | 00  | `01`                                     |
|     | 01  | `01`                                     |
|     | 02  | Event type, e.g. `P2P`                   |
|     | 03  | Transaction id                           |
|     | 04  | Date, DDMMYYYY                           |
| 91  |     | CRC, printed in lowercase hex. No tag 51 |

## PromptPay payment QR

| Tag | Meaning                                                                                                                |
| --- | ---------------------------------------------------------------------------------------------------------------------- |
| 00  | Payload format, `01`                                                                                                   |
| 01  | `11` static (payer types the amount), `12` dynamic                                                                     |
| 29  | PromptPay: AID `A000000677010111`, then 01 mobile `0066xxxxxxxxx`, 02 national/tax ID, 03 e-wallet id, 04 bank account |
| 30  | Bill payment: AID `A000000677010112`, 01 biller id, 02 ref1, 03 ref2                                                   |
| 53  | Currency, `764` (THB)                                                                                                  |
| 54  | Amount, e.g. `150.00`                                                                                                  |
| 58  | Country, `TH`                                                                                                          |
| 62  | Additional data (07 is used as ref3 by some banks)                                                                     |
| 81  | TrueMoney personal message, UTF-16BE hex                                                                               |
| 63  | CRC-16/CCITT-FALSE                                                                                                     |

CRC-16/CCITT-FALSE: polynomial `0x1021`, initial value `0xFFFF`, no reflection, no final XOR, over the UTF-8 bytes. Check value for `123456789` is `29B1`.

Bank codes and their sources are in [banks.md](banks.md).
