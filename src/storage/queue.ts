// 同一把"锁"下的串行执行队列。
//
// 为什么需要：state.json / decks.json 都是"整份读出 → 改一处 → 整份写回"。
// 复习时连点评分（每点一次都要改同样的文件），两次调用重叠就会出现
// A 读 → B 读 → A 写 → B 写，A 的改动被 B 覆盖 —— 表现就是"点了评分但进度没记上"。
// 手机上每个读写要过 JSBridge，重叠窗口有几十到几百毫秒，很容易撞上。
//
// 用法：await serial('vault|uid|decks', async () => { ...读改写... })

const tails = new Map<string, Promise<unknown>>()

export function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = tails.get(key) ?? Promise.resolve()
  // 前一个任务失败不能卡住队列：成败都继续往下走（异常由它自己的调用方处理）
  const next = prev.then(fn, fn)
  const tail = next.then(() => undefined, () => undefined)
  tails.set(key, tail)
  void tail.then(() => { if (tails.get(key) === tail) tails.delete(key) })
  return next
}

/** 给同一个知识库/用户拼一个稳定的队列键 */
export function queueKey(root: string, userId: string, kind: string): string {
  return `${root}|${userId}|${kind}`
}
