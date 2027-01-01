import { readdirSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { configDefaults, defineWorkspace } from 'vitest/config'

const root = dirname(fileURLToPath(import.meta.url))

const browserLeaseTests = [
  'src/app/maintenance/records/maintenanceRecordsFailureDisplay.test.ts',
  'src/app/orders/orderDetailsRequestOrdering.test.ts',
  'src/app/properties/propertiesArchivedDisplay.test.ts',
  'src/app/task-center/propertyFollowupAssignmentSections.test.ts',
  'src/app/task-center/propertyFollowupGrouping.test.ts',
  'src/app/task-center/taskCenterCleanerAdjacencyDisplay.test.ts',
  'src/app/task-center/taskCenterCleanerMixedAssigneeDisplay.test.ts',
  'src/app/task-center/taskCenterInspectionConflictDisplay.test.ts',
  'src/app/task-center/taskCenterInspectionUndoConflict.test.ts',
  'src/app/task-center/taskCenterKeysHungGuard.test.ts',
  'src/app/task-center/taskCenterPropertyFollowupCardLayout.test.ts',
  'src/app/task-center/taskCenterRegionInspectorCleanerDisplay.test.ts',
  'src/app/task-center/taskCenterSelfCompleteDisplay.test.ts',
] as const

function collectTestFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name)
    if (entry.isDirectory()) return collectTestFiles(path)
    return entry.isFile() && entry.name.endsWith('.test.ts') ? [path] : []
  })
}

const discoveredBrowserLeaseTests = collectTestFiles(resolve(root, 'src'))
  .filter((path) => readFileSync(path, 'utf8').includes('acquireTaskCenterBrowserLease'))
  .map((path) => relative(root, path).split(sep).join('/'))
  .sort()

const configuredBrowserLeaseTests = [...browserLeaseTests].sort()

if (
  new Set(browserLeaseTests).size !== browserLeaseTests.length
  || JSON.stringify(discoveredBrowserLeaseTests) !== JSON.stringify(configuredBrowserLeaseTests)
) {
  throw new Error(
    `Task Center browser lease test grouping is stale. Configured: ${configuredBrowserLeaseTests.join(', ')}. Discovered: ${discoveredBrowserLeaseTests.join(', ')}`,
  )
}

export default defineWorkspace([
  {
    extends: './vitest.config.ts',
    test: {
      name: 'parallel',
      exclude: [...configDefaults.exclude, ...browserLeaseTests],
    },
  },
  {
    extends: './vitest.config.ts',
    test: {
      name: 'browser-lease-serial',
      include: [...browserLeaseTests],
      fileParallelism: false,
      pool: 'forks',
      poolOptions: {
        forks: {
          singleFork: true,
        },
      },
    },
  },
])
