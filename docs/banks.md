# Bank codes

`sendingBank` in a slip QR is the 3-digit code the Bank of Thailand gives to each institution. The table in
[`src/banks.ts`](../src/banks.ts) has 38 of them, checked against (December 2026):

- [2C2P payout bank codes](https://developer.2c2p.com/docs/payout-bank-code), Thailand section
- [Thunder bank codes](https://document.thunder.in.th/en/reference/bank-codes)
- [EasySlip bank codes](https://document.easyslip.com)
- [Deposit Protection Agency](https://www.dpa.or.th/Protected-Financial-Institutions), for which banks still exist

A test reads a generated slip image for every bank in the table. The slip layout is the same for all of them;
no real slips were used, so a bank app that prints something unusual could still surprise us.

| Code | Abbr.  | Bank                                               |
| ---- | ------ | -------------------------------------------------- |
| 002  | BBL    | Bangkok Bank                                       |
| 004  | KBANK  | Kasikornbank                                       |
| 006  | KTB    | Krungthai Bank                                     |
| 011  | TTB    | TMBThanachart Bank                                 |
| 014  | SCB    | Siam Commercial Bank                               |
| 022  | CIMBT  | CIMB Thai Bank                                     |
| 024  | UOBT   | United Overseas Bank (Thai)                        |
| 025  | BAY    | Bank of Ayudhya (Krungsri)                         |
| 030  | GSB    | Government Savings Bank                            |
| 033  | GHB    | Government Housing Bank                            |
| 034  | BAAC   | Bank for Agriculture and Agricultural Cooperatives |
| 035  | EXIM   | Export-Import Bank of Thailand                     |
| 066  | IBANK  | Islamic Bank of Thailand                           |
| 067  | TISCO  | TISCO Bank                                         |
| 069  | KKP    | Kiatnakin Phatra Bank                              |
| 070  | ICBCT  | ICBC (Thai)                                        |
| 071  | TCRB   | Thai Credit Bank                                   |
| 073  | LHBANK | Land and Houses Bank                               |
| 080  | SMTB   | Sumitomo Mitsui Trust Bank (Thai)                  |
| 088  | CLICX  | CLICX Bank (virtual bank, opened June 2026)        |
| 098  | SME D  | SME Development Bank of Thailand                   |

Foreign banks: 008 JPMorgan Chase, 009 OCBC, 017 Citibank, 018 SMBC, 020 Standard Chartered (Thai), 023 RHB,
026 Mega International Commercial Bank, 027 Bank of America, 029 Indian Overseas Bank, 031 HSBC,
032 Deutsche Bank, 039 Mizuho, 045 BNP Paribas, 052 Bank of China (Thai).

Closed, kept so that old slips can be named: 010 MUFG (2015, now 025 BAY), 065 Thanachart (2021, now 011 TTB),
079 ANZ (2022). These slips carry a warning.

An unknown code still parses. You get the raw code in `sendingBank` and a warning instead of `bank`. Virtual banks
other than CLICX are not listed because no source has published their codes yet.

Found a missing or wrong entry? Open an issue with a link to the source.
