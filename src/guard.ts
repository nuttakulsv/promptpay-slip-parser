import { slipKey, type Slip } from './slip.js'

/**
 * Storage for claimed slips. `claim` must be atomic: when two requests claim the
 * same key at the same time, exactly one gets `true`.
 */
export interface SlipStore {
  claim(key: string, ttlSeconds: number, ref?: string): Promise<boolean>
  /** With `ref`, only release the key if that ref holds it. */
  release(key: string, ref?: string): Promise<void>
  /** The `ref` that holds a key. Optional; needed to recognise a retry for the same order. */
  holder?(key: string): Promise<string | undefined>
}

/** In-process store. Fine for a single instance; use Redis or a database unique index otherwise. */
export class MemoryStore implements SlipStore {
  private readonly entries = new Map<string, { expiresAt: number; ref?: string }>()
  private claims = 0

  async claim(key: string, ttlSeconds: number, ref?: string): Promise<boolean> {
    const now = Date.now()
    if (++this.claims % 1000 === 0) this.sweep(now)
    const entry = this.entries.get(key)
    if (entry && entry.expiresAt > now) return false
    this.entries.set(key, { expiresAt: now + ttlSeconds * 1000, ref })
    return true
  }

  async release(key: string, ref?: string): Promise<void> {
    if (ref === undefined || this.entries.get(key)?.ref === ref) this.entries.delete(key)
  }

  async holder(key: string): Promise<string | undefined> {
    const entry = this.entries.get(key)
    return entry && entry.expiresAt > Date.now() ? entry.ref : undefined
  }

  get size(): number {
    return this.entries.size
  }

  private sweep(now: number) {
    for (const [key, { expiresAt }] of this.entries) {
      if (expiresAt <= now) this.entries.delete(key)
    }
  }
}

export interface SlipGuardOptions {
  store?: SlipStore
  /** How long a used slip stays blocked. Default: 30 days. */
  ttlSeconds?: number
  /** Prefix for store keys, handy when several shops share one Redis. */
  prefix?: string
}

export type ClaimResult =
  | { ok: true; key: string; /** The same `ref` claimed this slip before */ repeated?: true }
  | { ok: false; key: string; reason: 'duplicate'; /** The ref that used it */ usedBy?: string }

export interface SlipGuard {
  /**
   * Mark a slip as used. Returns `ok: false` if it was already used. Pass your order id as `ref`
   * and a retry for the same order succeeds with `repeated: true` instead of looking like fraud.
   */
  claim(slip: Slip, ref?: string): Promise<ClaimResult>
  /** Undo a claim, e.g. when the bank check failed for a reason that is not the customer's fault. */
  release(slip: Slip, ref?: string): Promise<void>
}

export function createSlipGuard({
  store = new MemoryStore(),
  ttlSeconds = 30 * 24 * 60 * 60,
  prefix = 'slip:',
}: SlipGuardOptions = {}): SlipGuard {
  return {
    async claim(slip, ref) {
      const key = prefix + slipKey(slip)
      if (await store.claim(key, ttlSeconds, ref)) return { ok: true, key }
      const usedBy = await store.holder?.(key)
      return ref !== undefined && usedBy === ref
        ? { ok: true, key, repeated: true }
        : { ok: false, key, reason: 'duplicate', ...(usedBy !== undefined && { usedBy }) }
    },
    async release(slip, ref) {
      await store.release(prefix + slipKey(slip), ref)
    },
  }
}
