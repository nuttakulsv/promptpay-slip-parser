// A SlipStore backed by Redis, for apps that run on more than one instance.
// Works with node-redis v4+ (`npm i redis`).
//
//   import { createClient } from 'redis'
//   import { createSlipGuard } from 'promptpay-slip-parser'
//   import { RedisSlipStore } from './redis-store.js'
//
//   const redis = await createClient({ url: process.env.REDIS_URL }).connect()
//   const guard = createSlipGuard({ store: new RedisSlipStore(redis) })

/** @implements {import('promptpay-slip-parser').SlipStore} */
export class RedisSlipStore {
  /** @param {import('redis').RedisClientType} client */
  constructor(client) {
    this.client = client
  }

  async claim(key, ttlSeconds, owner) {
    // SET NX is atomic: only the first request gets "OK".
    return (
      (await this.client.set(key, JSON.stringify(owner), { NX: true, EX: ttlSeconds })) === 'OK'
    )
  }

  async release(key, claimId) {
    if (claimId === undefined) return (await this.client.del(key)) === 1
    // Compare and delete in one step, or a newer claim could slip in between.
    const script = `
      local owner = redis.call('GET', KEYS[1])
      if owner and cjson.decode(owner).id == ARGV[1] then return redis.call('DEL', KEYS[1]) end
      return 0`
    return (await this.client.eval(script, { keys: [key], arguments: [claimId] })) === 1
  }

  async holder(key) {
    const owner = await this.client.get(key)
    return owner ? JSON.parse(owner) : undefined
  }
}

// ioredis takes the same commands with a different signature, for example
//   redis.set(key, JSON.stringify(owner), 'EX', ttlSeconds, 'NX')
