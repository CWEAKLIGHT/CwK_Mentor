import fs from 'fs'
import path from 'path'

class MainLogger {
  private logFile: string | null = null
  private maxBytes = 2 * 1024 * 1024 // 2MB 自动轮转

  init(logDir: string): void {
    try {
      fs.mkdirSync(logDir, { recursive: true })
      this.logFile = path.join(logDir, 'main.log')
    } catch {
      this.logFile = null
    }
  }

  private write(level: 'INFO' | 'WARN' | 'ERROR', scope: string, message: string, err?: unknown): void {
    const ts = new Date().toISOString()
    const detail =
      err instanceof Error
        ? ` | ${err.message}${err.stack ? '\n' + err.stack : ''}`
        : err !== undefined
          ? ` | ${String(err)}`
          : ''
    const line = `[${ts}] [${level}] [${scope}] ${message}${detail}\n`

    if (!this.logFile) return
    try {
      if (fs.existsSync(this.logFile) && fs.statSync(this.logFile).size > this.maxBytes) {
        const rotated = this.logFile + '.prev'
        if (fs.existsSync(rotated)) fs.unlinkSync(rotated)
        fs.renameSync(this.logFile, rotated)
      }
      fs.appendFileSync(this.logFile, line, 'utf8')
    } catch {
      // 日志本身不可导致主进程崩溃
    }
  }

  info(scope: string, message: string): void {
    this.write('INFO', scope, message)
  }

  warn(scope: string, message: string, err?: unknown): void {
    this.write('WARN', scope, message, err)
  }

  error(scope: string, message: string, err?: unknown): void {
    this.write('ERROR', scope, message, err)
  }
}

export const logger = new MainLogger()
