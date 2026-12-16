import type { ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { promises as fs, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ACQUIRE_TIMEOUT_MS = 75_000
const POLL_INTERVAL_MS = 100
const STOP_TIMEOUT_MS = 10_000
const LOCK_ROOT = path.join(os.tmpdir(), 'mz-task-center-browser-leases')

type TaskCenterBrowserLease = {
  release: () => Promise<void>
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function acquireTaskCenterBrowserLease(workspaceRoot: string): Promise<TaskCenterBrowserLease> {
  const realWorkspaceRoot = realpathSync(workspaceRoot)
  const workspaceKey = createHash('sha256').update(realWorkspaceRoot).digest('hex')
  const lockPath = path.join(LOCK_ROOT, `${workspaceKey}.lock`)
  const ownerPath = path.join(lockPath, 'owner.json')
  const token = randomUUID()
  const startedAt = Date.now()

  await fs.mkdir(LOCK_ROOT, { recursive: true })

  while (true) {
    try {
      await fs.mkdir(lockPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (Date.now() - startedAt >= ACQUIRE_TIMEOUT_MS) {
        throw new Error(`Task Center browser test lease remained locked for ${ACQUIRE_TIMEOUT_MS}ms: ${lockPath}`)
      }
      await wait(POLL_INTERVAL_MS)
      continue
    }

    try {
      await fs.writeFile(ownerPath, JSON.stringify({ token, workspaceRoot: realWorkspaceRoot, pid: process.pid }), {
        encoding: 'utf8',
        flag: 'wx',
      })
    } catch (error) {
      await fs.rmdir(lockPath).catch(() => undefined)
      throw error
    }

    let released = false
    return {
      release: async () => {
        if (released) throw new Error(`Task Center browser test lease was already released: ${lockPath}`)
        const owner = JSON.parse(await fs.readFile(ownerPath, 'utf8')) as { token?: string; workspaceRoot?: string }
        if (owner.token !== token || owner.workspaceRoot !== realWorkspaceRoot) {
          throw new Error(`Task Center browser test lease ownership changed; refusing to release: ${lockPath}`)
        }
        const releasePath = `${lockPath}.release-${token}`
        await fs.rename(lockPath, releasePath)
        await fs.rm(releasePath, { recursive: true })
        released = true
      },
    }
  }
}

export async function stopTaskCenterBrowserServer(child: ChildProcess | null): Promise<void> {
  if (!child?.pid) return
  const processGroupId = child.pid
  const deadline = Date.now() + STOP_TIMEOUT_MS

  try {
    process.kill(-processGroupId, 'SIGTERM')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return
    throw error
  }

  while (true) {
    try {
      process.kill(-processGroupId, 0)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return
      throw error
    }
    if (Date.now() >= deadline) {
      throw new Error(`Task Center Next process group ${processGroupId} still existed ${STOP_TIMEOUT_MS}ms after SIGTERM`)
    }
    await wait(POLL_INTERVAL_MS)
  }
}
