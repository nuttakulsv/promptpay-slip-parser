import { slipKey, type Slip } from './slip.js'

/** Who holds a slip. `id` is new for every claim, so an old release cannot undo a newer claim. */
export interface ClaimOwner {
  id: string
  ref?: string
}

/**
 * Storage for claimed slips. `claim` must be atomic: when two requests claim the
 * same key at the same time, exactly one gets `true`.
 */
export interface SlipStore {
  claim(key: string, ttlSeconds: number, owner: ClaimOwner): Promise<boolean>
  /**
   * Forget a key. With `claimId`, only if that claim still holds it, checked and deleted in one
   * atomic step. Resolves to `false` when nothing was removed.
   */
  release(key: string, claimId?: string): Promise<boolean | void>
  /** Who holds a key. Needed to recognise a retry for the same order. */
  holder?(key: string): Promise<ClaimOwner | undefined>
}

/** In-process store. Fine for a single instance; use Redis or a database unique index otherwise. */
export class MemoryStore implements SlipStore {
  private readonly entries = new Map<string, { expiresAt: number; owner: ClaimOwner }>()
  private claims = 0

  async claim(key: string, ttlSeconds: number, owner: ClaimOwner): Promise<boolean> {
    const now = Date.now()
    if (++this.claims % 1000 === 0) this.sweep(now)
    const entry = this.entries.get(key)
    if (entry && entry.expiresAt > now) return false
    this.entries.set(key, { expiresAt: now + ttlSeconds * 1000, owner })
    return true
  }

  async release(key: string, claimId?: string): Promise<boolean> {
    if (claimId !== undefined && this.entries.get(key)?.owner.id !== claimId) return false
    return this.entries.delete(key)
  }

  async holder(key: string): Promise<ClaimOwner | undefined> {
    const entry = this.entries.get(key)
    return entry && entry.expiresAt > Date.now() ? entry.owner : undefined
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
  /** How long a used slip stays blocked. Default: 10 years, because an old slip is still a real one. */
  ttlSeconds?: number
  /** Prefix for store keys, handy when several shops share one Redis. */
  prefix?: string
}

export type ClaimResult =
  | {
      ok: true
      key: string
      /** Pass this to `release` */
      claimId: string
      /** The same `ref` claimed this slip before */
      repeated?: true
    }
  | { ok: false; key: string; reason: 'duplicate'; /** The ref that used it */ usedBy?: string }

export interface SlipGuard {
  /**
   * Mark a slip as used. Returns `ok: false` if it was already used. Pass your order id as `ref`
   * and a retry for the same order succeeds with `repeated: true` instead of looking like fraud.
   */
  claim(slip: Slip, ref?: string): Promise<ClaimResult>
  /**
   * Undo a claim, e.g. when the bank check failed for a reason that is not the customer's fault.
   * Pass the `claimId` you got, or a late release can undo a newer claim of the same slip.
   */
  release(slip: Slip, claimId?: string): Promise<void>
  /**
   * Record that the money arrived. `release` does not undo this. Of several requests that confirm
   * one slip, a single one gets `ok: true` without `repeated`.
   */
  confirm(slip: Slip, ref?: string): Promise<ClaimResult>
}

export function createSlipGuard({
  store = new MemoryStore(),
  ttlSeconds = 10 * 365 * 24 * 60 * 60,
  prefix = 'slip:',
}: SlipGuardOptions = {}): SlipGuard {
  // In front, where no transaction reference can imitate it.
  const paidKey = (slip: Slip) => `${prefix}paid:${slipKey(slip)}`

  async function take(key: string, ref?: string): Promise<ClaimResult> {
    const claimId = globalThis.crypto.randomUUID()
    if (await store.claim(key, ttlSeconds, { id: claimId, ref })) return { ok: true, key, claimId }
    const holder = await store.holder?.(key)
    return ref !== undefined && holder?.ref === ref
      ? { ok: true, key, claimId: holder.id, repeated: true }
      : duplicate(key, holder)
  }

  return {
    async claim(slip, ref) {
      const key = prefix + slipKey(slip)
      const paid = await store.holder?.(paidKey(slip))
      if (paid && (ref === undefined || paid.ref !== ref)) return duplicate(key, paid)
      return take(key, ref)
    },
    confirm: (slip, ref) => take(paidKey(slip), ref),
    async release(slip, claimId) {
      await store.release(prefix + slipKey(slip), claimId)
    },
  }
}

function duplicate(key: string, holder?: ClaimOwner): ClaimResult {
  return { ok: false, key, reason: 'duplicate', ...(holder?.ref && { usedBy: holder.ref }) }
}
