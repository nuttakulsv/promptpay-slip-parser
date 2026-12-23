# HTTP service

For PHP, Python, Go or anything else. Used slips are kept in one SQLite file. Needs Node.js 22.13 or newer, or
Docker. From a clone of this repository:

```bash
npm install
SLIP_API_KEY=change-me node dist/cli.js serve --port 8080 --db slips.db
# or
docker build -t slip . && docker run -p 127.0.0.1:8080:8080 -v slips:/data -e SLIP_API_KEY=change-me slip
```

Send the image bytes as the request body, or the QR text as `text/plain`.

| Endpoint                                 | What it does                                                             |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| `POST /v1/check?ref=<order>&amount=1250` | The whole job. Needs a provider, see below                               |
| `POST /v1/read`                          | Read a slip. 200, or 422 with a [code](api.md#error-codes)               |
| `POST /v1/claim?ref=<order>`             | Read it and mark it as used by this order. 200, or 409 if another has it |
| `POST /v1/release?key=&claimId=`         | Undo that claim. 204, or 409 if the slip now belongs to someone else     |
| `GET /health`                            | 200 when the process is up. No API key needed                            |

## Check in one request

```bash
SLIP_API_KEY=change-me SLIP_PROVIDER=easyslip SLIP_PROVIDER_KEY=... SLIP_RECEIVER=123-4-56789-0 \
  node dist/cli.js serve
```

```console
$ curl -H 'Authorization: Bearer change-me' --data-binary @slip.png 'localhost:8080/v1/check?ref=order-41&amount=1250'
{"status":"paid","slip":{...},"transfer":{"amount":1250,...},"repeated":false}
```

| HTTP | `status`                              | What to do                                                     |
| ---- | ------------------------------------- | -------------------------------------------------------------- |
| 200  | `paid`                                | Ship the order                                                 |
| 409  | `duplicate`                           | Another order used this slip                                   |
| 422  | `not_found`, `mismatch`, `unreadable` | Ask the customer                                               |
| 503  | `pending`                             | The provider did not answer. Send the same request again later |

| Variable            | Meaning                                                   |
| ------------------- | --------------------------------------------------------- |
| `SLIP_API_KEY`      | Callers must send it as `Authorization: Bearer <key>`     |
| `SLIP_PROVIDER`     | `easyslip`, `thunder`, `slipok`, `checkslip` or `slip2go` |
| `SLIP_PROVIDER_KEY` | Your API key at that provider                             |
| `SLIP_RECEIVER`     | Your bank account number. Several: separate with commas   |
| `SLIP_PROMPTPAY`    | Your PromptPay id, instead of or besides the account      |
| `SLIP_BRANCH_ID`    | SlipOK only                                               |
| `SLIP_PROVIDER_URL` | Slip2Go only, from the dashboard                          |

The service will not start with a provider but no `SLIP_RECEIVER` or `SLIP_PROMPTPAY`: a real slip that paid somebody else would pass.

## Without a provider

Claim, ask your bank with `sendingBank` and `transRef`, then ship. Release if the bank says no.
**A successful claim does not mean the money arrived.** Use either this or `/v1/check` for an order, not both: a
check that fails gives the slip back, also when it was claimed here.

```console
$ curl -H 'Authorization: Bearer change-me' --data-binary @slip.png 'localhost:8080/v1/claim?ref=order-41'
{"ok":true,"key":"slip:bank:006:KTB2610021042000123","claimId":"...","ref":"order-41","repeated":false,"slip":{...}}
$ curl -H 'Authorization: Bearer change-me' --data-binary @slip.png 'localhost:8080/v1/claim?ref=order-42'
{"ok":false,"code":"DUPLICATE_SLIP","message":"This slip was already used","usedBy":"order-41","slip":{...}}
```

## Running it

- It listens on 127.0.0.1 and refuses any other address without `SLIP_API_KEY`. It speaks plain HTTP: put TLS in
  front if requests leave the machine.
- Uploads are limited to 10 MB and 50 megapixels. The size in the image header is checked before decoding.
- A used slip stays blocked for 10 years. Back the file up with `sqlite3 slips.db ".backup copy.db"`. Copying it
  while the service runs can miss the newest slips, which are still in `slips.db-wal`.
- Logs have the endpoint, status and time, never the transaction reference.
- One process read about 110 slips/s at 720×1280 and 40/s for a full phone screenshot (`/v1/claim`, Apple M2,
  8 parallel clients on the same machine). Pictures without a readable slip take longer, because every pass runs.
  Several processes can share the file. For several machines, use the library with
  [Redis](../examples/redis-store.js) or your own database.
