import { existsSync, readdirSync, statSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { readSlip } from './image.js'
import { sniffImage } from './image-size.js'
import { wasmFromPackage } from './node-only.js'
import { createPromptPay, parsePromptPay, type PromptPayQr } from './promptpay.js'
import { parseSlip, slipKey, type ParseSlipResult, type Slip } from './slip.js'

const EXIT = { ok: 0, notFound: 1, usage: 2, crc: 3 } as const

const HELP = `Usage:
  promptpay-slip-parser <image | payload | -> [--json]
  promptpay-slip-parser <folder | image...> [--csv | --json]
  promptpay-slip-parser qr <mobile | id> [--amount <baht>] [-o file.png|file.svg]
  promptpay-slip-parser serve [--port 8080] [--host 127.0.0.1] [--db slips.db]

Read a slip:
  promptpay-slip-parser slip.jpg
  promptpay-slip-parser 004100060000010103014022000111222233344ABCD125102TH910417DF
  cat slip.png | promptpay-slip-parser -

Read a folder and find slips that were sent twice:
  promptpay-slip-parser slips/ --csv > slips.csv

Make a PromptPay QR to receive money:
  promptpay-slip-parser qr 0812345678 --amount 150 -o qr.png

Run an HTTP service that any language can call:
  SLIP_API_KEY=secret promptpay-slip-parser serve --db slips.db

Options:
  --json         Print the result as JSON (same shape as readSlip / parseSlip)
  --csv          Print one line per file, for a spreadsheet
  -a, --amount   Amount in baht for "qr"
  -o, --out      Write the QR image to a .png or .svg file
  --port, --host Where "serve" listens (default 127.0.0.1:8080)
  --db           File where "serve" remembers used slips (default slips.db)
  -h, --help     Show this help
  -v, --version  Show the version

Settings for "serve" (environment):
  SLIP_API_KEY       Callers must send it as "Authorization: Bearer <key>"
  SLIP_PROVIDER      easyslip, thunder, slipok, checkslip or slip2go; turns on POST /v1/check
  SLIP_PROVIDER_KEY  Your API key at that provider
  SLIP_RECEIVER      Your bank account number. Several: separate with commas
  SLIP_PROMPTPAY     Your PromptPay id, instead of or besides the account number
  SLIP_BRANCH_ID     SlipOK only
  SLIP_PROVIDER_URL  Slip2Go only, from your dashboard

Exit codes: 0 slip OK, 1 no slip found, 2 usage or file error, 3 CRC mismatch
For several files: 0 all readable and different, 1 otherwise`

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      json: { type: 'boolean' },
      csv: { type: 'boolean' },
      amount: { type: 'string', short: 'a' },
      out: { type: 'string', short: 'o' },
      port: { type: 'string' },
      host: { type: 'string' },
      db: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  })

  if (values.version) {
    const pkg = createRequire(import.meta.url)('../package.json') as { version: string }
    console.log(pkg.version)
    return EXIT.ok
  }
  if (values.help) {
    console.log(HELP)
    return EXIT.ok
  }

  if (positionals[0] === 'qr') {
    return makeQr(positionals[1], values.amount, values.out, values.json)
  }

  if (positionals[0] === 'serve') return serve(values.port, values.host, values.db)

  const input = positionals[0] ?? (process.stdin.isTTY ? undefined : '-')
  if (!input) {
    console.log(HELP)
    return EXIT.usage
  }
  if (positionals.length > 1 || values.csv || (existsSync(input) && isDirectory(input))) {
    return readMany(positionals, values.csv ? 'csv' : values.json ? 'json' : 'table')
  }
  return read(input, values.json)
}

async function read(input: string, json = false): Promise<number> {
  let bytes: Uint8Array | undefined
  let text: string | undefined

  if (input === '-') {
    bytes = await readStdin()
  } else if (existsSync(input)) {
    bytes = await readFile(input) // NOSONAR: a CLI opens the path you type
  } else if (/^\d{4}/.test(input)) {
    text = input
  } else {
    console.error(`No such file: ${input}`)
    return EXIT.usage
  }

  if (bytes && !sniffImage(bytes)) {
    text = new TextDecoder().decode(bytes)
  }

  const result: ParseSlipResult & { codes?: unknown[] } =
    text !== undefined ? parseSlip(text) : await readSlip(bytes!)

  if (json) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    printHuman(result, text)
  }

  if (result.ok) return EXIT.ok
  return result.code === 'CRC_MISMATCH' ? EXIT.crc : EXIT.notFound
}

interface Row {
  file: string
  status: string
  bank: string
  ref: string
  note: string
}

async function readMany(inputs: string[], format: 'csv' | 'json' | 'table'): Promise<number> {
  const files: string[] = []
  for (const input of inputs) {
    if (!existsSync(input)) {
      console.error(`No such file: ${input}`)
      return EXIT.usage
    }
    if (!isDirectory(input)) files.push(input)
    else {
      const names = readdirSync(input).filter((f) =>
        /\.(png|jpe?g|webp|gif|bmp|avif|heic)$/i.test(f),
      )
      const paths = names.sort().map((f) => join(input, f))
      files.push(...paths.filter((path) => !isDirectory(path)))
    }
  }

  const rows: Row[] = []
  const seen = new Map<string, string>()
  for (const file of files) {
    const result = await readSlip(await readFile(file))
    const { slip } = result
    const row: Row = {
      file,
      status: result.ok ? 'ok' : result.code.toLowerCase(),
      bank: !slip ? '' : slip.kind === 'bank' ? (slip.bank?.abbr ?? slip.sendingBank) : 'TrueMoney',
      ref: !slip ? '' : slip.kind === 'bank' ? slip.transRef : slip.transactionId,
      note: '',
    }
    if (result.ok) {
      const first = seen.get(slipKey(result.slip))
      if (first) Object.assign(row, { status: 'duplicate', note: `same slip as ${first}` })
      else seen.set(slipKey(result.slip), file)
    }
    rows.push(row)
  }

  if (format === 'json') console.log(JSON.stringify(rows, null, 2))
  else if (format === 'csv') {
    const lines = rows.map((r) => [r.file, r.status, r.bank, r.ref, r.note].map(csvCell).join(','))
    // Excel needs the BOM to read Thai file names.
    console.log('\uFEFF' + ['file,status,bank,trans_ref,note', ...lines].join('\r\n'))
  } else {
    const width = (k: keyof Row) => Math.max(...rows.map((r) => r[k].length), 0) + 2
    const [f, s, b, t] = [width('file'), width('status'), width('bank'), width('ref')]
    for (const r of rows) {
      const line = r.file.padEnd(f) + r.status.padEnd(s) + r.bank.padEnd(b) + r.ref.padEnd(t)
      console.log((line + r.note).trimEnd())
    }
    const ok = rows.filter((r) => r.status === 'ok').length
    const duplicates = rows.filter((r) => r.status === 'duplicate').length
    const rest = rows.length - ok - duplicates
    console.log(`\n${rows.length} files: ${ok} ok, ${duplicates} duplicate, ${rest} not readable`)
  }
  return rows.length && rows.every((r) => r.status === 'ok') ? EXIT.ok : EXIT.notFound
}

/** Quotes, and an apostrophe so that a spreadsheet does not run a file name as a formula. */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

const isDirectory = (path: string) => statSync(path).isDirectory() // NOSONAR: a CLI opens the path you type

function printHuman(result: ParseSlipResult & { codes?: unknown[] }, text?: string) {
  const count = result.codes?.length ?? 0
  if (count > 1) console.log(`${count} QR codes found in the image.`)

  if (result.ok) {
    console.log(describeSlip(result.slip))
    console.log(
      '\nA valid QR only means the payload is well-formed, not that the money arrived.' +
        '\nCheck the reference with your bank or a slip verification service before you ship.',
    )
    return
  }

  console.error(result.message)
  if (result.slip) console.error(describeSlip(result.slip))

  if (result.code === 'PROMPTPAY_QR') {
    const codes = (result.codes ?? []) as { text: string }[]
    const payload = text ?? codes.map((c) => c.text).find((t) => parsePromptPay(t).ok)
    const pp = payload ? parsePromptPay(payload) : undefined
    if (pp?.ok) console.error(describePromptPay(pp.qr))
  }
}

function describeSlip(slip: Slip): string {
  const rows: [string, string][] =
    slip.kind === 'bank'
      ? [
          [
            'Bank',
            slip.bank
              ? `${slip.sendingBank} ${slip.bank.abbr}  ${slip.bank.nameTh} / ${slip.bank.nameEn}`
              : `${slip.sendingBank} (unknown)`,
          ],
          ['Trans ref', slip.transRef],
        ]
      : [
          ['Wallet', 'TrueMoney'],
          ['Event', slip.eventType],
          ['Transaction', slip.transactionId],
          ['Date', slip.date.replace(/^(\d\d)(\d\d)(\d{4})$/, '$1/$2/$3')],
        ]
  rows.push(['CRC', slip.crc.valid ? `OK (${slip.crc.actual})` : `MISMATCH (${slip.crc.actual})`])
  for (const w of slip.warnings) rows.push(['Warning', w])
  const title = slip.kind === 'bank' ? 'Bank transfer slip' : 'TrueMoney Wallet slip'
  return [title, ...rows.map(([k, v]) => `  ${k.padEnd(12)}${v}`)].join('\n')
}

function describePromptPay(qr: PromptPayQr): string {
  const rows: [string, string][] = []
  if (qr.recipient) {
    rows.push(['Pay to', `${qr.recipient.mobile ?? qr.recipient.value} (${qr.recipient.type})`])
  }
  if (qr.biller) rows.push(['Biller', `${qr.biller.billerId} ref1 ${qr.biller.ref1 ?? '-'}`])
  rows.push(['Amount', qr.amount === undefined ? 'payer enters it' : qr.amount.toFixed(2)])
  return ['PromptPay QR', ...rows.map(([k, v]) => `  ${k.padEnd(12)}${v}`)].join('\n')
}

async function makeQr(target?: string, amountText?: string, out?: string, json = false) {
  if (!target) {
    console.error('Usage: promptpay-slip-parser qr <mobile | id> [--amount <baht>] [-o file.png]')
    return EXIT.usage
  }
  const amount = amountText === undefined ? undefined : Number(amountText.replace(/,/g, ''))

  let payload: string
  try {
    payload = createPromptPay({ target, amount })
  } catch (err) {
    console.error((err as Error).message)
    return EXIT.usage
  }

  if (json) {
    console.log(
      JSON.stringify({ payload, ...(parsePromptPay(payload) as { qr: object }).qr }, null, 2),
    )
    return EXIT.ok
  }

  const { prepareZXingModule, writeBarcode } = await import('zxing-wasm/writer')
  const wasmBinary = wasmFromPackage('zxing-wasm/writer/zxing_writer.wasm')
  if (wasmBinary) prepareZXingModule({ overrides: { wasmBinary } })
  if (out) {
    const svg = out.toLowerCase().endsWith('.svg')
    const qr = await writeBarcode(payload, { format: 'QRCode', scale: 10, options: 'ecLevel=M' })
    if (qr.error) throw new Error(qr.error)
    await writeFile(out, svg ? qr.svg : new Uint8Array(await qr.image!.arrayBuffer())) // NOSONAR: same for -o
    console.log(`${payload}\nSaved ${out}`)
  } else {
    const qr = await writeBarcode(payload, { format: 'QRCode', invert: true, options: 'ecLevel=M' })
    console.log(`${qr.utf8}\n${payload}`)
  }
  return EXIT.ok
}

async function serve(portText = '8080', host = '127.0.0.1', db = 'slips.db') {
  const { createSlipServer, SqliteStore } = await import('./server.js')
  const port = Number(portText)
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`Bad port: ${portText}`)
    return EXIT.usage
  }
  const apiKey = process.env.SLIP_API_KEY
  if (!apiKey && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
    console.error(`Set SLIP_API_KEY before listening on ${host}: other machines can reach it.`)
    return EXIT.usage
  }

  const verify = await providerFromEnv()
  if (typeof verify === 'string') {
    console.error(verify)
    return EXIT.usage
  }

  const store = await SqliteStore.open(db)
  const server = createSlipServer({ store, apiKey, verify, log: (line) => console.log(line) })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, resolve)
  })
  const { port: actual } = server.address() as { port: number }
  console.log(JSON.stringify({ msg: 'listening', host, port: actual, db, check: !!verify }))

  await new Promise<void>((resolve) => {
    process.once('SIGTERM', resolve)
    process.once('SIGINT', resolve)
  })
  await new Promise((resolve) => server.close(resolve)) // finishes requests in flight
  store.close()
  return EXIT.ok
}

/** The slip provider from the environment, undefined when none is set, or what is wrong. */
async function providerFromEnv() {
  const { SLIP_PROVIDER, SLIP_PROVIDER_KEY: apiKey, SLIP_RECEIVER, SLIP_PROMPTPAY } = process.env
  if (!SLIP_PROVIDER) return undefined
  const list = (value = '') => value.split(',').filter((a) => /\d/.test(a))
  const receiver = { receiverAccount: list(SLIP_RECEIVER), receiverPromptPay: list(SLIP_PROMPTPAY) }
  if (!apiKey) return 'Set SLIP_PROVIDER_KEY to your API key at the provider.'
  if (!receiver.receiverAccount.length && !receiver.receiverPromptPay.length) {
    return 'Set SLIP_RECEIVER to your account number, or SLIP_PROMPTPAY. Without it, a slip that paid someone else would pass.'
  }
  const { SLIP_BRANCH_ID: branchId, SLIP_PROVIDER_URL: baseUrl } = process.env
  const v = await import('./verifiers.js')
  switch (SLIP_PROVIDER.toLowerCase()) {
    case 'easyslip':
      return { ...receiver, verifier: v.easySlip({ apiKey, baseUrl }) }
    case 'thunder':
      return { ...receiver, verifier: v.thunder({ apiKey, baseUrl }) }
    case 'checkslip':
      return { ...receiver, verifier: v.checkslip({ apiKey, baseUrl }) }
    case 'slipok':
      if (!branchId) return 'Set SLIP_BRANCH_ID for SlipOK.'
      return { ...receiver, verifier: v.slipOk({ apiKey, baseUrl, branchId }) }
    case 'slip2go':
      if (!baseUrl) return 'Set SLIP_PROVIDER_URL for Slip2Go, it is in your dashboard.'
      return { ...receiver, verifier: v.slip2go({ apiKey, baseUrl }) }
    default:
      return `Unknown SLIP_PROVIDER "${SLIP_PROVIDER}". Use easyslip, thunder, slipok, checkslip or slip2go.`
  }
}

async function readStdin(): Promise<Uint8Array> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code
  },
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err)
    process.exitCode = EXIT.usage
  },
)
