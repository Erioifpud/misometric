// Pending reads are shared, but do not compete with completed entries for LRU space.
export class ReadCache<K, V> {
  private readonly values = new Map<K, { value: V; weight: number }>()
  private readonly pending = new Map<K, Promise<V>>()
  private readonly lanes: Promise<void>[] = []
  private total = 0

  constructor(
    private readonly capacity: number,
    private readonly concurrency: number,
  ) {}

  get(key: K, weight: number, read: () => Promise<V>): Promise<V> {
    const hit = this.values.get(key)
    if (hit) {
      this.values.delete(key)
      this.values.set(key, hit)
      return Promise.resolve(hit.value)
    }
    const existing = this.pending.get(key)
    if (existing) return existing
    const start = this.lanes.length === this.concurrency ? this.lanes.shift()! : Promise.resolve()
    const result = start.then(async () => {
      const value = await read()
      if (weight <= this.capacity) {
        while (this.total + weight > this.capacity) {
          const [oldest, item] = this.values.entries().next().value!
          this.total -= item.weight
          this.values.delete(oldest)
        }
        this.values.set(key, { value, weight })
        this.total += weight
      }
      return value
    })
    const release = () => {
      this.pending.delete(key)
      const i = this.lanes.indexOf(lane)
      if (i !== -1) this.lanes.splice(i, 1)
    }
    const lane = result.then(release, release)
    this.lanes.push(lane)
    this.pending.set(key, result)
    return result
  }
}
