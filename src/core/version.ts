// App 版本号：直接取 package.json，避免和 build.gradle 里的 versionName 各自为政（改一处即可）
import pkg from '../../package.json'

export const APP_VERSION: string = (pkg as { version?: string }).version ?? '0.0.0'
