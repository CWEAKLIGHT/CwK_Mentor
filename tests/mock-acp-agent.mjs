import readline from 'readline'
import path from 'path'

const rl = readline.createInterface({ input: process.stdin })
let cwdDir = process.cwd()
let reqCounter = 1000
const pending = new Map()

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}

function callClient(method, params) {
  const id = reqCounter++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    send({ jsonrpc: '2.0', id, method, params })
  })
}

rl.on('line', async (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  const msg = JSON.parse(trimmed)

  if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
    const p = pending.get(msg.id)
    if (p) {
      pending.delete(msg.id)
      if (msg.error) p.reject(new Error(msg.error.message))
      else p.resolve(msg.result)
    }
    return
  }

  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'MockAcpMentor', version: '1.0.0' },
        agentCapabilities: {
          promptCapabilities: { image: true }
        }
      }
    })
    return
  }

  if (msg.method === 'session/new') {
    cwdDir = msg.params?.cwd || process.cwd()
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: { sessionId: 'sess_mock_1' }
    })
    return
  }

  if (msg.method === 'session/prompt') {
    const blocks = msg.params?.prompt || []
    const hasImage = blocks.some((b) => b.type === 'image' && b.data)
    const textBlock = blocks.find((b) => b.type === 'text')?.text || ''
    const recMatch = textBlock.match(/recordId="([^"]+)"/)
    if (recMatch) {
      const targetNote = path.join(cwdDir, 'notes', `${recMatch[1]}.md`)
      try {
        const current = await callClient('fs/read_text_file', { path: targetNote })
        const updated = current.content.replace(
          '（尚未整理）',
          'ACP 导师已核对：受控源置零时不可移除受控源本身。'
        )
        await callClient('fs/write_text_file', { path: targetNote, content: updated })
      } catch {
        // ignore
      }
    }

    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: msg.params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: {
            type: 'text',
            text: `收到${hasImage ? '图像+文本' : '纯文本'}，已通过 ACP 核对并更新笔记。`
          }
        }
      }
    })

    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: { stopReason: 'end_turn' }
    })
  }
})
