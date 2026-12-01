import http from 'http'
import https from 'https'
import { HttpsProxyAgent } from 'https-proxy-agent'
import { SocksProxyAgent } from 'socks-proxy-agent'
import type { ProxyConfig } from '../../shared/types'

interface ResolvedTransport {
  transport: typeof http | typeof https
  hostname: string
  port: number | string
  path: string
  hostHeader?: string
  agent?: http.Agent
}

export function resolveRequestTransport(targetUrl: URL, proxy?: ProxyConfig): ResolvedTransport {
  const isTargetHttps = targetUrl.protocol === 'https:'
  const defaultPort = targetUrl.port || (isTargetHttps ? 443 : 80)

  if (!proxy?.enabled || !proxy.url.trim()) {
    return {
      transport: isTargetHttps ? https : http,
      hostname: targetUrl.hostname,
      port: defaultPort,
      path: targetUrl.pathname + targetUrl.search
    }
  }

  const rawProxy = proxy.url.trim()
  if (/^socks/i.test(rawProxy)) {
    return {
      transport: isTargetHttps ? https : http,
      hostname: targetUrl.hostname,
      port: defaultPort,
      path: targetUrl.pathname + targetUrl.search,
      agent: new SocksProxyAgent(rawProxy)
    }
  }

  const normalizedProxy = /^https?:\/\//i.test(rawProxy) ? rawProxy : `http://${rawProxy}`
  if (isTargetHttps) {
    return {
      transport: https,
      hostname: targetUrl.hostname,
      port: defaultPort,
      path: targetUrl.pathname + targetUrl.search,
      agent: new HttpsProxyAgent(normalizedProxy)
    }
  }

  // 目标是明文 HTTP 且走 HTTP 代理时，使用标准 RFC 7230 absolute-form 转发
  const proxyUrl = new URL(normalizedProxy)
  const isProxyHttps = proxyUrl.protocol === 'https:'
  return {
    transport: isProxyHttps ? https : http,
    hostname: proxyUrl.hostname,
    port: proxyUrl.port || (isProxyHttps ? 443 : 80),
    path: targetUrl.toString(),
    hostHeader: targetUrl.host
  }
}

export interface HttpRequestOptions {
  url: string
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  body?: string
  proxy?: ProxyConfig
  signal?: AbortSignal
  timeoutMs?: number
}

export interface HttpJsonResponse<T = any> {
  status: number
  data: T
  rawText: string
}

/**
 * 支持 HTTP/HTTPS/SOCKS5 本地代理开关的 JSON HTTP 请求
 */
export function requestJson<T = any>(options: HttpRequestOptions): Promise<HttpJsonResponse<T>> {
  return new Promise((resolve, reject) => {
    let parsed: URL
    try {
      parsed = new URL(options.url)
    } catch {
      reject(new Error(`无效的接口地址: ${options.url}`))
      return
    }

    const rt = resolveRequestTransport(parsed, options.proxy)

    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(rt.hostHeader ? { Host: rt.hostHeader } : {}),
      ...(options.headers || {})
    }
    if (options.body !== undefined) {
      headers['Content-Length'] = String(Buffer.byteLength(options.body, 'utf8'))
    }

    const req = rt.transport.request(
      {
        hostname: rt.hostname,
        port: rt.port,
        path: rt.path,
        method: options.method || 'GET',
        headers,
        agent: rt.agent,
        timeout: options.timeoutMs ?? 60_000
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
        res.on('end', () => {
          const rawText = Buffer.concat(chunks).toString('utf8')
          const status = res.statusCode ?? 0
          let data: any = null
          try {
            data = rawText ? JSON.parse(rawText) : null
          } catch {
            data = rawText
          }
          if (status >= 200 && status < 300) {
            resolve({ status, data, rawText })
          } else {
            const msg =
              (data && typeof data === 'object' && (data.error?.message || data.message)) ||
              rawText.slice(0, 300) ||
              `HTTP ${status}`
            reject(new Error(`HTTP ${status}: ${msg}`))
          }
        })
      }
    )

    const onAbort = () => {
      req.destroy(new Error('请求已取消'))
    }
    if (options.signal) {
      if (options.signal.aborted) {
        onAbort()
        return
      }
      options.signal.addEventListener('abort', onAbort, { once: true })
    }

    req.on('timeout', () => {
      req.destroy(new Error('请求超时，请检查网络或本地代理端口'))
    })
    req.on('error', (err) => {
      options.signal?.removeEventListener('abort', onAbort)
      reject(err)
    })
    req.on('close', () => {
      options.signal?.removeEventListener('abort', onAbort)
    })

    if (options.body !== undefined) {
      req.write(options.body)
    }
    req.end()
  })
}

/**
 * 支持本地代理的 SSE 流式请求（兼容 OpenAI Chat Completions 流式响应）
 */
export function requestSseStream(
  options: HttpRequestOptions,
  onEventData: (payload: string) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    let parsed: URL
    try {
      parsed = new URL(options.url)
    } catch {
      reject(new Error(`无效的接口地址: ${options.url}`))
      return
    }

    const rt = resolveRequestTransport(parsed, options.proxy)

    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
      'Cache-Control': 'no-cache',
      ...(rt.hostHeader ? { Host: rt.hostHeader } : {}),
      ...(options.headers || {})
    }
    if (options.body !== undefined) {
      headers['Content-Length'] = String(Buffer.byteLength(options.body, 'utf8'))
    }

    const req = rt.transport.request(
      {
        hostname: rt.hostname,
        port: rt.port,
        path: rt.path,
        method: options.method || 'POST',
        headers,
        agent: rt.agent,
        timeout: options.timeoutMs ?? 120_000
      },
      (res) => {
        const status = res.statusCode ?? 0
        if (status < 200 || status >= 300) {
          const errChunks: Buffer[] = []
          res.on('data', (c) => errChunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)))
          res.on('end', () => {
            const raw = Buffer.concat(errChunks).toString('utf8')
            let detail = raw.slice(0, 400)
            try {
              const j = JSON.parse(raw)
              detail = j?.error?.message || j?.message || detail
            } catch {
              // ignore
            }
            reject(new Error(`HTTP ${status}: ${detail}`))
          })
          return
        }

        res.setEncoding('utf8')
        let buffer = ''
        res.on('data', (chunk: string) => {
          buffer += chunk
          const lines = buffer.split(/\r?\n/)
          buffer = lines.pop() ?? ''
          for (const line of lines) {
            const trimmed = line.trim()
            if (!trimmed || trimmed.startsWith(':')) continue
            if (trimmed.startsWith('data:')) {
              const payload = trimmed.slice(5).trim()
              if (payload) onEventData(payload)
            }
          }
        })
        res.on('end', () => {
          const tail = buffer.trim()
          if (tail.startsWith('data:')) {
            const payload = tail.slice(5).trim()
            if (payload) onEventData(payload)
          }
          resolve()
        })
        res.on('error', reject)
      }
    )

    const onAbort = () => {
      req.destroy(new Error('已停止生成'))
    }
    if (options.signal) {
      if (options.signal.aborted) {
        onAbort()
        return
      }
      options.signal.addEventListener('abort', onAbort, { once: true })
    }

    req.on('timeout', () => {
      req.destroy(new Error('流式响应超时，请检查 API 或代理设置'))
    })
    req.on('error', (err) => {
      options.signal?.removeEventListener('abort', onAbort)
      reject(err)
    })
    req.on('close', () => {
      options.signal?.removeEventListener('abort', onAbort)
    })

    if (options.body !== undefined) {
      req.write(options.body)
    }
    req.end()
  })
}
